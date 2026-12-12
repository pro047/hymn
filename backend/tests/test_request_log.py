"""Pins the structured request log (M6 6.1) and the catch-all 500.

Every log assertion reads what actually reached stdout — through the same
handler and formatter production uses — and parses it line by line. caplog is
not used on purpose: it sees the record before the formatter, so it would pass
while the redaction or the JSON shape was broken.

Secret values are assembled at run time ("JC" + "SECRET99"). A literal on the
raising line would be printed as that frame's source line in the traceback and
show up whatever the redaction does.

app.request_log is imported inside the tests rather than at the top so that,
before it exists, each test fails on its own assertion instead of the whole
file failing to collect.
"""

import importlib
import json
import logging
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DataError
from sqlalchemy.orm import Session

from account_helpers import legacy_signup
from app import rate_limit
from app.db import get_session
from app.deps import SESSION_EXPIRED_MESSAGE
from app.main import app
from app.models import Church
from app.rate_limit import RATE_LIMIT_MESSAGE
from app.utils.email import ConsoleEmailSender, EmailMessage
from song_helpers import file_usage, serve_anonymous_scores
from test_score_list_scope import SCORE_KEYS, THIS_WEEK

BACKEND_DIR = Path(__file__).resolve().parent.parent

REQUEST_LINE_KEYS = {
    "ts",
    "level",
    "logger",
    "message",
    "request_id",
    "method",
    "path",
    "status",
    "latency_ms",
    "church_id",
}
COMMON_KEYS = {"ts", "level", "logger", "message", "request_id"}
REQUEST_ID_RE = re.compile(r"^[0-9a-f]{32}$")
TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")

LEADER_PAYLOAD = {
    "name": "leader",
    "email": "log-leader@example.com",
    "password": "Password1",
    "church": "Request Log Church",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}


# Taken at collection, after conftest imported app.main and before any migration
# ran. Matched by class name so the list is simply empty before app.request_log
# exists, and so pytest's own capture handlers on the root are left out.
_APP_HANDLERS = [h for h in logging.getLogger().handlers if type(h).__name__ == "StdoutHandler"]


@pytest.fixture(autouse=True)
def app_log_handler(engine):
    """Puts back the root handler app.main installed at import.

    The session `engine` fixture runs the alembic migrations in this process, and
    alembic/env.py's fileConfig swaps the root handlers for alembic.ini's plain
    text console one. Production never sees that: migrations run in their own
    container without importing app.main. The handler is the one created at
    import, not a new one, so a main.py that never calls configure_logging()
    still fails these tests.
    """
    root = logging.getLogger()
    added = [h for h in _APP_HANDLERS if h not in root.handlers]
    removed = [h for h in root.handlers if type(h) is logging.StreamHandler]
    for handler in removed:
        root.removeHandler(handler)
    for handler in added:
        root.addHandler(handler)
    yield
    for handler in added:
        root.removeHandler(handler)
    for handler in removed:
        root.addHandler(handler)


def _request_log():
    return importlib.import_module("app.request_log")


def _lines(out: str) -> list[dict]:
    """Every stdout line, each required to be one JSON object."""
    parsed = []
    for line in out.splitlines():
        value = json.loads(line)
        assert isinstance(value, dict), line
        parsed.append(value)
    return parsed


def _request_lines(lines: list[dict]) -> list[dict]:
    return [line for line in lines if line.get("logger") == "app.request" and line.get("message") == "request"]


def _exception_lines(lines: list[dict]) -> list[dict]:
    return [
        line
        for line in lines
        if line.get("logger") == "app.request"
        and line.get("level") == "ERROR"
        and line.get("message") == "unhandled exception"
    ]


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _signup(client, payload: dict) -> dict:
    response = legacy_signup(client, payload)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture()
def swap_session(client):
    """Points get_session somewhere else for one test, then puts back what `client` set."""
    previous = app.dependency_overrides[get_session]

    def swap(dependency) -> None:
        app.dependency_overrides[get_session] = dependency

    yield swap
    app.dependency_overrides[get_session] = previous


@pytest.fixture()
def quiet_client(client):
    """A client that answers a server error with the response instead of raising it."""
    return TestClient(app, client=("127.0.0.1", 51000), raise_server_exceptions=False)


# --- AC-1 / AC-2: one request, one JSON line ------------------------------


# AC-1
def test_one_request_should_write_exactly_one_request_line_and_only_json_lines(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    response = client.get("/health")

    # Assert
    assert response.status_code == 200
    lines = _lines(capsys.readouterr().out)
    assert len(_request_lines(lines)) == 1


# AC-2
def test_a_request_line_should_carry_exactly_the_fixed_keys_and_values(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    client.get("/health")

    # Assert
    [line] = _request_lines(_lines(capsys.readouterr().out))
    assert set(line) == REQUEST_LINE_KEYS
    assert line["level"] == "INFO"
    assert line["method"] == "GET"
    assert line["path"] == "/health"
    assert line["status"] == 200
    assert isinstance(line["status"], int)
    assert isinstance(line["latency_ms"], int | float)
    assert not isinstance(line["latency_ms"], bool)
    assert line["latency_ms"] >= 0
    # Boundary: one decimal place, UTC with milliseconds and a Z suffix.
    assert round(line["latency_ms"], 1) == line["latency_ms"]
    assert TS_RE.match(line["ts"]), line["ts"]
    assert REQUEST_ID_RE.match(line["request_id"]), line["request_id"]
    assert line["church_id"] is None


# --- AC-3 / AC-4: which church the request was for -------------------------


# AC-3
def test_an_authenticated_team_request_should_log_that_teams_church_id(client, capsys):
    # Arrange
    leader = _signup(client, LEADER_PAYLOAD)
    member = _signup(
        client,
        {**LEADER_PAYLOAD, "email": "log-member@example.com", "join_code": leader["church"]["code"]},
    )
    assert member["user"]["role"] == "member"
    church_id = leader["user"]["church_id"]
    team_id = leader["user"]["team_id"]
    leader_headers = _bearer(leader["tokens"]["access_token"])
    member_headers = _bearer(member["tokens"]["access_token"])
    capsys.readouterr()

    # Act
    scores = client.get("/scores", headers=leader_headers)
    team_scores = client.get(f"/teams/{team_id}/scores", headers=leader_headers)
    refused = client.get("/songs", headers=member_headers)

    # Assert
    assert scores.status_code == 200, scores.text
    assert team_scores.status_code == 200, team_scores.text
    assert refused.status_code == 403, refused.text
    lines = _request_lines(_lines(capsys.readouterr().out))
    assert [(line["path"], line["status"], line["church_id"]) for line in lines] == [
        ("/scores", 200, church_id),
        (f"/teams/{team_id}/scores", 200, church_id),
        ("/songs", 403, church_id),
    ]


# AC-4
def test_a_request_with_no_settled_church_should_log_a_null_church_id(client, capsys, monkeypatch):
    # Arrange
    leader = _signup(client, LEADER_PAYLOAD)
    serve_anonymous_scores(monkeypatch, client, _bearer(leader["tokens"]["access_token"]))
    valid = _bearer(leader["tokens"]["access_token"])
    capsys.readouterr()

    # Act
    anonymous = client.get("/scores")
    bad_token = client.get("/scores", headers=_bearer("not-a-token"))
    teams = client.get("/teams", headers=valid)
    health = client.get("/health")

    # Assert
    assert anonymous.status_code == 200, anonymous.text
    assert bad_token.status_code == 401, bad_token.text
    assert teams.status_code == 200, teams.text
    assert health.status_code == 200
    lines = _request_lines(_lines(capsys.readouterr().out))
    assert [(line["path"], line["status"], line["church_id"]) for line in lines] == [
        ("/scores", 200, None),
        ("/scores", 401, None),
        ("/teams", 200, None),
        ("/health", 200, None),
    ]


# AC-4 (boundary): the church of one request must not stay behind for the next
def test_a_request_after_an_authenticated_one_should_not_inherit_its_church_id(client, capsys):
    # Arrange
    leader = _signup(client, LEADER_PAYLOAD)
    headers = _bearer(leader["tokens"]["access_token"])
    capsys.readouterr()

    # Act
    client.get("/scores", headers=headers)
    client.get("/health")

    # Assert
    lines = _request_lines(_lines(capsys.readouterr().out))
    assert [line["church_id"] for line in lines] == [leader["user"]["church_id"], None]


# --- AC-5 / AC-6: what never reaches the log -------------------------------


# AC-5
def test_a_query_string_should_reach_neither_the_path_nor_any_line(client, capsys):
    # Arrange
    secret = "QSECRET" + "-123"
    word = "검색" + "어"
    capsys.readouterr()

    # Act
    response = client.get("/health", params={"token": secret, "q": word})

    # Assert
    assert response.status_code == 200
    out = capsys.readouterr().out
    [line] = _request_lines(_lines(out))
    assert line["path"] == "/health"
    assert "?" not in line["path"]
    assert secret not in out
    assert word not in out


# AC-6
def test_passwords_tokens_and_cookies_should_reach_no_line(client, capsys):
    # Arrange
    password = "Pw" + "Secret" + "4567"
    cookie_value = "CKSECRET" + "-456"
    _signup(client, {**LEADER_PAYLOAD, "password": password})
    capsys.readouterr()

    # Act
    login = client.post("/auth/login", json={"email": LEADER_PAYLOAD["email"], "password": password})
    assert login.status_code == 200, login.text
    access = login.json()["tokens"]["access_token"]
    refresh = login.json()["tokens"]["refresh_token"]
    client.get("/auth/me", headers=_bearer(access))
    client.get("/auth/me", headers=_bearer(refresh))
    client.get("/health", headers={"Cookie": f"session={cookie_value}"})

    # Assert
    out = capsys.readouterr().out
    lines = _lines(out)
    assert len(_request_lines(lines)) == 4
    for secret in (password, access, refresh, cookie_value):
        assert secret not in out
    for line in lines:
        assert not {key.lower() for key in line} & {"authorization", "cookie"}, line


# --- AC-7: the request id ----------------------------------------------


# AC-7
def test_every_response_should_carry_a_fresh_request_id_that_matches_its_line(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    first = client.get("/health")
    second = client.get("/health")
    forged = client.get("/health", headers={"X-Request-ID": "attacker-chosen"})

    # Assert
    lines = _request_lines(_lines(capsys.readouterr().out))
    ids = [response.headers.get("X-Request-ID") for response in (first, second, forged)]
    for request_id in ids:
        assert request_id is not None
        assert REQUEST_ID_RE.match(request_id), request_id
    assert [line["request_id"] for line in lines] == ids
    assert ids[0] != ids[1]
    assert "attacker-chosen" not in ids
    assert len(set(ids)) == 3


# AC-7 (boundary): a route that does not exist is still a request
def test_an_unknown_route_should_still_get_a_request_line_and_id(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    response = client.get("/no-such-route")

    # Assert
    assert response.status_code == 404
    [line] = _request_lines(_lines(capsys.readouterr().out))
    assert line["status"] == 404
    assert line["path"] == "/no-such-route"
    assert line["request_id"] == response.headers.get("X-Request-ID")


# --- AC-8: other lines inside a request ---------------------------------


# AC-8
def test_a_line_logged_during_a_request_should_carry_that_requests_id(client, capsys, swap_session):
    # Arrange
    engine = create_engine(
        "postgresql+psycopg2://nobody:nothing@127.0.0.1:1/nowhere",
        connect_args={"connect_timeout": 2},
    )

    def broken_session():
        session = Session(engine)
        try:
            yield session
        finally:
            session.close()

    swap_session(broken_session)
    capsys.readouterr()

    # Act
    try:
        response = client.get("/health/ready")
    finally:
        engine.dispose()

    # Assert
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
    lines = _lines(capsys.readouterr().out)
    errors = [line for line in lines if line.get("logger") == "app.main" and line.get("level") == "ERROR"]
    assert len(errors) == 1, lines
    [error] = errors
    assert error["request_id"] == response.headers.get("X-Request-ID")
    assert error["request_id"] is not None
    assert "OperationalError" in error["exc_info"]
    assert "[db message redacted]" in error["exc_info"]
    assert "nobody" not in error["exc_info"]
    assert "127.0.0.1:1" not in error["exc_info"]
    assert "Connection refused" not in error["exc_info"]
    [request] = _request_lines(lines)
    assert request["status"] == 503


# --- AC-9 / AC-16 / AC-17: unhandled exceptions ---------------------------


# AC-9
def test_an_exception_before_the_response_should_answer_a_bare_500_and_log_it(quiet_client, capsys, swap_session):
    # Arrange
    rl = _request_log()

    def exploding_session():
        raise RuntimeError("boom /srv/secret/path SELECT password FROM users")

    swap_session(exploding_session)
    capsys.readouterr()

    # Act
    response = quiet_client.get("/health/ready")

    # Assert — the caller learns nothing about the failure but its id.
    request_id = response.headers.get("X-Request-ID")
    assert response.status_code == 500
    assert response.headers["content-type"].startswith("application/json")
    assert request_id is not None and REQUEST_ID_RE.match(request_id)
    assert response.json() == {"detail": rl.INTERNAL_ERROR_MESSAGE, "request_id": request_id}
    for leaked in ("RuntimeError", "boom", "/srv/secret/path", "SELECT", "Traceback"):
        assert leaked not in response.text
    # Assert — the log has all of it.
    lines = _lines(capsys.readouterr().out)
    [failure] = _exception_lines(lines)
    assert failure["request_id"] == request_id
    for kept in ("Traceback", "RuntimeError", "boom"):
        assert kept in failure["exc_info"]
    requests = _request_lines(lines)
    assert len(requests) == 1
    assert requests[0]["status"] == 500
    assert requests[0]["request_id"] == request_id
    # The exception line comes first.
    assert lines.index(failure) < lines.index(requests[0])


# AC-16
def test_an_exception_after_the_response_should_keep_what_was_sent(client, capsys, swap_session, db_session):
    # Arrange
    def failing_cleanup():
        yield db_session
        raise RuntimeError("cleanup-failure")

    swap_session(failing_cleanup)
    capsys.readouterr()

    # Act — the default client re-raises server errors; it must have none to raise.
    response = client.get("/health/ready")

    # Assert
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    request_id = response.headers.get("X-Request-ID")
    assert request_id is not None
    lines = _lines(capsys.readouterr().out)
    [failure] = _exception_lines(lines)
    assert "cleanup-failure" in failure["exc_info"]
    assert failure["request_id"] == request_id
    requests = _request_lines(lines)
    assert len(requests) == 1
    assert requests[0]["status"] == 200


# AC-17
def test_a_real_constraint_violation_should_not_put_the_value_in_the_log(
    quiet_client, capsys, swap_session, db_session
):
    # Arrange
    join_code = "JC" + "SECRET99"

    def conflicting_session():
        db_session.add(Church(name="first", join_code=join_code))
        db_session.add(Church(name="second", join_code=join_code))
        db_session.flush()
        return db_session

    swap_session(conflicting_session)
    capsys.readouterr()

    # Act
    response = quiet_client.get("/health/ready")
    db_session.rollback()

    # Assert
    assert response.status_code == 500
    out = capsys.readouterr().out
    assert join_code not in out
    lines = _lines(out)
    [failure] = _exception_lines(lines)
    for kept in (
        "Traceback",
        "IntegrityError",
        "UniqueViolation",
        "[db message redacted]",
        "sqlstate=23505",
        "uq_churches_join_code",
    ):
        assert kept in failure["exc_info"], kept
    requests = _request_lines(lines)
    assert len(requests) == 1
    assert requests[0]["status"] == 500


# AC-18
def test_a_db_error_with_the_value_in_its_first_line_should_be_redacted_too(db_session, capsys):
    # Arrange
    value = "DATA" + "SECRET-2"
    with pytest.raises(DataError) as caught:
        db_session.execute(text("SELECT CAST(:v AS uuid)"), {"v": value})
    exc = caught.value
    db_session.rollback()
    # The design guessed 22P02 (invalid_text_representation); pinned against the real error.
    assert exc.orig.pgcode == "22P02"
    assert value in str(exc)
    rl = _request_log()
    capsys.readouterr()

    # Act
    logging.getLogger("app.probe").error("db failed", exc_info=exc)
    rendered = rl.format_exception_redacted(exc)

    # Assert
    [line] = [line for line in _lines(capsys.readouterr().out) if line["message"] == "db failed"]
    assert value not in line["exc_info"]
    for kept in ("DataError", "[db message redacted]", "sqlstate=22P02"):
        assert kept in line["exc_info"], kept
    assert value not in rendered
    assert "Traceback" in rendered


# --- AC-10 / AC-11 / AC-12: responses that must not change ----------------


# AC-10
def test_a_422_should_be_unchanged_and_logged_as_422(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    response = client.post("/auth/login", json={})

    # Assert
    assert response.status_code == 422
    assert response.json()["detail"]
    for item in response.json()["detail"]:
        assert "input" not in item
    assert response.headers.get("X-Request-ID") is not None
    [line] = _request_lines(_lines(capsys.readouterr().out))
    assert line["status"] == 422


# AC-10
def test_a_429_should_be_unchanged_and_logged_as_429(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act — HEALTH_READY_LIMIT is 30/minute.
    responses = [client.get("/health/ready") for _ in range(31)]

    # Assert
    limited = responses[-1]
    assert limited.status_code == 429
    assert limited.json() == {"detail": RATE_LIMIT_MESSAGE}
    assert limited.headers.get("Retry-After")
    assert limited.headers.get("X-Request-ID") is not None
    lines = _request_lines(_lines(capsys.readouterr().out))
    assert [line["status"] for line in lines] == [200] * 30 + [429]


# AC-10
def test_a_401_should_be_unchanged_and_logged_as_401(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    response = client.get("/songs", headers=_bearer("not-a-token"))

    # Assert
    assert response.status_code == 401
    assert response.json() == {"detail": SESSION_EXPIRED_MESSAGE}
    assert response.headers.get("X-Request-ID") is not None
    [line] = _request_lines(_lines(capsys.readouterr().out))
    assert line["status"] == 401


# AC-11
def test_a_cors_preflight_should_get_one_request_line_and_an_id(client, capsys):
    # Arrange
    capsys.readouterr()

    # Act
    response = client.options(
        "/scores",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )

    # Assert
    assert response.status_code == 200
    request_id = response.headers.get("X-Request-ID")
    assert request_id is not None and REQUEST_ID_RE.match(request_id)
    [line] = _request_lines(_lines(capsys.readouterr().out))
    assert line["method"] == "OPTIONS"
    assert line["status"] == 200
    assert line["request_id"] == request_id
    assert line["church_id"] is None


# AC-12
def test_the_anonymous_score_list_should_only_gain_the_request_id_header(client, monkeypatch):
    # Arrange
    leader = _signup(client, LEADER_PAYLOAD)
    headers = _bearer(leader["tokens"]["access_token"])
    serve_anonymous_scores(monkeypatch, client, headers)
    score_id = file_usage(client, headers, title="Amazing Grace", week=THIS_WEEK).json()["score_id"]
    scoped = client.get("/scores", headers=headers).json()

    # Act
    response = client.get("/scores")

    # Assert
    assert response.status_code == 200
    public = response.json()
    assert [item["id"] for item in public] == [score_id]
    assert set(public[0]) == SCORE_KEYS
    for key in SCORE_KEYS - {"download_url"}:
        assert public[0][key] == scoped[0][key], key
    assert {name.lower() for name in response.headers} == {
        "content-length",
        "content-type",
        "vary",
        "x-request-id",
    }


# --- AC-13 / AC-14: the existing lines and the handler -------------------


# AC-13
def test_an_existing_warning_outside_a_request_should_come_out_as_json(capsys):
    # Arrange
    capsys.readouterr()

    # Act
    ConsoleEmailSender().send(EmailMessage(to="a@example.com", subject="s", body="b"))

    # Assert
    lines = [line for line in _lines(capsys.readouterr().out) if line.get("logger") == "app.utils.email"]
    assert len(lines) == 1
    [line] = lines
    assert line["level"] == "WARNING"
    assert line["request_id"] is None
    assert set(line) == COMMON_KEYS
    assert TS_RE.match(line["ts"]), line["ts"]


# AC-13
def test_an_existing_warning_inside_a_request_should_carry_its_request_id(client, capsys, monkeypatch):
    # Arrange
    monkeypatch.setattr(rate_limit, "_warned_ignored_real_ip", False)
    untrusted = TestClient(app, client=("203.0.113.5", 51000))
    capsys.readouterr()

    # Act
    response = untrusted.get(
        "/auth/check-email",
        params={"email": "a@example.com"},
        headers={"X-Real-IP": "198.51.100.7"},
    )

    # Assert
    assert response.status_code == 200, response.text
    lines = _lines(capsys.readouterr().out)
    warnings = [line for line in lines if line.get("logger") == "app.rate_limit" and line.get("level") == "WARNING"]
    assert len(warnings) == 1, lines
    assert warnings[0]["request_id"] == response.headers.get("X-Request-ID")
    assert warnings[0]["request_id"] is not None


# AC-13
def test_an_info_line_from_an_app_logger_should_stay_out_of_stdout(capsys):
    # Arrange
    capsys.readouterr()

    # Act
    logging.getLogger("app.services.conti").info("probe-info")
    logging.getLogger("app.services.conti").warning("probe-warning")

    # Assert — the warning beside it proves the handler is there, so the absence means something.
    out = capsys.readouterr().out
    assert "probe-info" not in out
    assert [line["message"] for line in _lines(out)] == ["probe-warning"]


# AC-13 (boundary): a multi-line message is still one physical line
def test_a_message_with_newlines_and_korean_should_stay_one_readable_line(capsys):
    # Arrange
    capsys.readouterr()

    # Act
    logging.getLogger("app.probe").warning("첫 줄\n둘째 줄")

    # Assert
    out = capsys.readouterr().out
    assert len(out.splitlines()) == 1
    [line] = _lines(out)
    assert line["message"] == "첫 줄\n둘째 줄"
    # ensure_ascii=False: the Korean is written as is, not as \uXXXX escapes.
    assert "첫 줄" in out


# AC-14
def test_configuring_logging_twice_should_still_write_one_line_per_record(capsys):
    # Arrange
    rl = _request_log()
    rl.configure_logging()
    rl.configure_logging()
    capsys.readouterr()

    # Act
    logging.getLogger("app.probe").warning("idempotent-marker")

    # Assert
    lines = [line for line in _lines(capsys.readouterr().out) if line["message"] == "idempotent-marker"]
    assert len(lines) == 1
    stdout_handlers = [h for h in logging.getLogger().handlers if isinstance(h, rl.StdoutHandler)]
    assert len(stdout_handlers) == 1
    # D7: the root stays where uvicorn leaves it; only app.request is lowered.
    assert logging.getLogger("app.request").level == logging.INFO


# --- AC-15: the uvicorn access log ---------------------------------------


# AC-15
@pytest.mark.parametrize("dockerfile", ["Dockerfile", "Dockerfile.dev"])
def test_the_images_should_run_uvicorn_without_its_access_log(dockerfile):
    # Arrange
    source = (BACKEND_DIR / dockerfile).read_text()

    # Act
    cmd_lines = [line for line in source.splitlines() if line.startswith("CMD")]

    # Assert
    assert len(cmd_lines) == 1, cmd_lines
    assert '"--no-access-log"' in cmd_lines[0]
    assert '"uvicorn"' in cmd_lines[0]


# --- format_exception_redacted / is_db_exception (D14, D15) ----------------


def _raised(exc: BaseException) -> BaseException:
    try:
        raise exc
    except BaseException as caught:
        return caught


# AC-18 (boundary): a synthetic DB error with the value in both the driver message and the parameters
def test_a_db_error_should_lose_its_message_and_parameters_but_keep_its_class():
    # Arrange
    import psycopg2.errors
    from sqlalchemy.exc import IntegrityError

    rl = _request_log()
    value = "SYN" + "SECRET-7"
    try:
        try:
            raise psycopg2.errors.UniqueViolation(f"DETAIL:  Key (join_code)=({value}) already exists.")
        except psycopg2.errors.UniqueViolation as driver:
            raise IntegrityError("INSERT INTO churches", {"join_code": value}, driver) from driver
    except IntegrityError as caught:
        exc = caught

    # Act
    rendered = rl.format_exception_redacted(exc)

    # Assert
    assert value not in rendered
    assert "UniqueViolation" in rendered
    assert rendered.rstrip("\n").endswith(
        "sqlalchemy.exc.IntegrityError: [db message redacted] sqlstate=None constraint=None"
    )
    assert "The above exception was the direct cause of the following exception:" in rendered
    # Oldest first: the driver's error before the SQLAlchemy one that wraps it.
    assert rendered.index("UniqueViolation") < rendered.index("sqlalchemy.exc.IntegrityError")
    assert rendered.count("Traceback (most recent call last):") == 2


# D15 (boundary): a non-DB error keeps its message
def test_a_non_db_error_should_keep_its_message_and_its_cause():
    # Arrange
    rl = _request_log()
    try:
        try:
            raise KeyError("inner-key")
        except KeyError as inner:
            raise ValueError("outer-message") from inner
    except ValueError as caught:
        exc = caught

    # Act
    rendered = rl.format_exception_redacted(exc)

    # Assert
    assert "inner-key" in rendered
    assert "outer-message" in rendered
    assert "[db message redacted]" not in rendered
    assert rendered.index("inner-key") < rendered.index("outer-message")
    assert "The above exception was the direct cause of the following exception:" in rendered


# D14 (boundary): implicit chaining is rendered with its own phrase
def test_an_implicitly_chained_error_should_be_rendered_with_the_handling_phrase():
    # Arrange
    rl = _request_log()
    try:
        try:
            raise KeyError("first-failure")
        except KeyError:
            raise ValueError("second-failure")  # noqa: B904
    except ValueError as caught:
        exc = caught

    # Act
    rendered = rl.format_exception_redacted(exc)

    # Assert
    assert "During handling of the above exception, another exception occurred:" in rendered
    assert rendered.index("first-failure") < rendered.index("second-failure")


# D14 (boundary): `from None` hides the context
def test_a_suppressed_context_should_not_be_rendered():
    # Arrange
    rl = _request_log()
    try:
        try:
            raise KeyError("hidden-context")
        except KeyError:
            raise ValueError("visible-error") from None
    except ValueError as caught:
        exc = caught

    # Act
    rendered = rl.format_exception_redacted(exc)

    # Assert
    assert "visible-error" in rendered
    assert "hidden-context" not in rendered


# D14 (boundary): a cycle in the chain must not hang the formatter
def test_a_cyclic_exception_chain_should_render_each_error_once():
    # Arrange
    rl = _request_log()
    first = _raised(RuntimeError("cycle-a"))
    second = _raised(RuntimeError("cycle-b"))
    first.__context__ = second
    second.__context__ = first

    # Act
    rendered = rl.format_exception_redacted(first)

    # Assert
    assert rendered.count("cycle-a") == 1
    assert rendered.count("cycle-b") == 1


# D14 (boundary): which exceptions count as DB exceptions
def test_is_db_exception_should_recognise_sqlalchemy_and_driver_errors_only():
    # Arrange
    import sqlite3

    import psycopg2.errors
    from sqlalchemy.exc import OperationalError, StatementError

    rl = _request_log()

    # Act / Assert
    assert rl.is_db_exception(StatementError("m", "SELECT 1", {}, None)) is True
    assert rl.is_db_exception(OperationalError("SELECT 1", {}, Exception("x"))) is True
    assert rl.is_db_exception(psycopg2.errors.UniqueViolation("x")) is True
    assert rl.is_db_exception(psycopg2.OperationalError("x")) is True
    assert rl.is_db_exception(sqlite3.IntegrityError("x")) is True
    assert rl.is_db_exception(RuntimeError("x")) is False
    assert rl.is_db_exception(ValueError("psycopg2")) is False


# D5 (boundary): outside a request there is no id and nothing to fill
def test_outside_a_request_there_should_be_no_request_id_and_setting_a_church_does_nothing():
    # Arrange
    rl = _request_log()

    # Act
    rl.set_request_church_id("some-church")

    # Assert
    assert rl.current_request_id() is None


# D14 (boundary): a logged exception that is not a DB one keeps its message in the line
def test_a_logged_non_db_exception_should_keep_its_message_in_the_line(capsys):
    # Arrange
    exc = _raised(RuntimeError("plain-" + "failure"))
    capsys.readouterr()

    # Act
    logging.getLogger("app.probe").error("plain failed", exc_info=exc)

    # Assert
    [line] = [line for line in _lines(capsys.readouterr().out) if line["message"] == "plain failed"]
    assert set(line) == COMMON_KEYS | {"exc_info"}
    assert "plain-failure" in line["exc_info"]
    assert "Traceback (most recent call last):" in line["exc_info"]
    assert line["level"] == "ERROR"
    assert line["logger"] == "app.probe"
