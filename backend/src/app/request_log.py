"""One JSON line per request on stdout, and the catch-all 500.

Every log line in the process goes through the one handler installed here, so
whatever collects the container's output has a single format to read.
"""

import json
import logging
import sys
import time
import traceback
import uuid
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy.exc import StatementError
from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

REQUEST_ID_HEADER = "X-Request-ID"
REQUEST_LOGGER_NAME = "app.request"
INTERNAL_ERROR_MESSAGE = "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
DB_MESSAGE_REDACTED = "[db message redacted]"

_DB_DRIVER_MODULES = {"psycopg2", "sqlite3"}
# Extra record attribute carrying the fields only the request line has.
_REQUEST_FIELDS = "request_fields"
_HANDLER_MARK = "_app_request_log"
_CAUSE_PHRASE = "\nThe above exception was the direct cause of the following exception:\n\n"
_CONTEXT_PHRASE = "\nDuring handling of the above exception, another exception occurred:\n\n"

logger = logging.getLogger(REQUEST_LOGGER_NAME)


@dataclass
class RequestContext:
    request_id: str
    church_id: str | None = None


# Holds a mutable object rather than the values themselves: a sync dependency
# runs in a copy of the context, so a set() made there never reaches the
# middleware, while a change to the shared object does.
_context: ContextVar[RequestContext | None] = ContextVar("request_context", default=None)


def current_request_id() -> str | None:
    context = _context.get()
    return context.request_id if context else None


def set_request_church_id(church_id: str) -> None:
    context = _context.get()
    if context is not None:
        context.church_id = church_id


def is_db_exception(exc: BaseException) -> bool:
    return isinstance(exc, StatementError) or type(exc).__module__.split(".")[0] in _DB_DRIVER_MODULES


def _message_of(exc: BaseException) -> str:
    if not is_db_exception(exc):
        return str(exc)
    # The whole message goes, not just DETAIL: PostgreSQL quotes row values in
    # the primary line too, and hide_parameters touches neither.
    driver = getattr(exc, "orig", None) or exc
    pgcode = getattr(driver, "pgcode", None)
    constraint = getattr(getattr(driver, "diag", None), "constraint_name", None)
    return f"{DB_MESSAGE_REDACTED} sqlstate={pgcode} constraint={constraint}"


def format_exception_redacted(exc: BaseException) -> str:
    """The traceback of exc and its chain, with DB error messages removed."""
    # Newest first, each with the phrase that joins it to the older one.
    chain: list[tuple[BaseException, str]] = []
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if current.__cause__ is not None:
            older, phrase = current.__cause__, _CAUSE_PHRASE
        elif not current.__suppress_context__:
            older, phrase = current.__context__, _CONTEXT_PHRASE
        else:
            older, phrase = None, ""
        chain.append((current, phrase))
        current = older

    parts: list[str] = []
    for error, phrase in reversed(chain):
        if parts:
            parts.append(phrase)
        parts.append("Traceback (most recent call last):\n")
        parts.extend(traceback.format_tb(error.__traceback__))
        parts.append(f"{type(error).__module__}.{type(error).__qualname__}: {_message_of(error)}\n")
    return "".join(parts)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        created = datetime.fromtimestamp(record.created, UTC)
        line = {
            "ts": created.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "request_id": getattr(record, "request_id", None),
            **getattr(record, _REQUEST_FIELDS, {}),
        }
        # Not self.formatException: that would print DB messages as they are.
        if record.exc_info and record.exc_info[1] is not None:
            line["exc_info"] = format_exception_redacted(record.exc_info[1])
        return json.dumps(line, ensure_ascii=False)


class RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id"):
            record.request_id = current_request_id()
        return True


class StdoutHandler(logging.StreamHandler):
    """Looks sys.stdout up on every write instead of keeping the one from import."""

    def __init__(self) -> None:
        # StreamHandler.__init__ assigns self.stream, which is read-only here.
        logging.Handler.__init__(self)

    @property
    def stream(self):
        return sys.stdout


def configure_logging() -> None:
    """Installs the JSON handler on the root logger. Safe to call more than once."""
    root = logging.getLogger()
    if not any(getattr(handler, _HANDLER_MARK, False) for handler in root.handlers):
        handler = StdoutHandler()
        setattr(handler, _HANDLER_MARK, True)
        handler.setFormatter(JsonFormatter())
        # On the handler, not a logger: a logger's filters are skipped for
        # records that propagate up from its children.
        handler.addFilter(RequestIdFilter())
        root.addHandler(handler)
    # The root stays at WARNING so libraries stay quiet; only the request line is INFO.
    logger.setLevel(logging.INFO)


class RequestLogMiddleware:
    """Plain ASGI, and it catches unhandled errors itself.

    An exception handler registered for Exception runs outside the user
    middleware, so this would never see the 500 it has to write down.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # An incoming X-Request-ID is ignored: nothing in front of us sets one,
        # so any value there is the caller's own.
        context = RequestContext(request_id=uuid.uuid4().hex)
        token = _context.set(context)
        started = time.perf_counter()
        finished = None
        status = 500
        response_started = False

        async def send_with_request_id(message: Message) -> None:
            nonlocal finished, status, response_started
            if message["type"] == "http.response.start":
                message.setdefault("headers", [])
                MutableHeaders(scope=message)[REQUEST_ID_HEADER] = context.request_id
                status = message["status"]
                response_started = True
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body", False):
                finished = time.perf_counter()

        try:
            await self.app(scope, receive, send_with_request_id)
        except Exception as exc:
            # Never re-raised: the server would print the traceback a second
            # time, as plain text and with the DB messages in it.
            logger.error("unhandled exception", exc_info=exc)
            if not response_started:
                response = JSONResponse(
                    status_code=500,
                    content={"detail": INTERNAL_ERROR_MESSAGE, "request_id": context.request_id},
                )
                await response(scope, receive, send_with_request_id)
        finally:
            latency = (finished or time.perf_counter()) - started
            fields = {
                "method": scope["method"],
                # The path only: query strings carry tokens and addresses.
                "path": scope["path"],
                "status": status,
                "latency_ms": round(latency * 1000, 1),
                "church_id": context.church_id,
            }
            logger.info("request", extra={_REQUEST_FIELDS: fields})
            _context.reset(token)
