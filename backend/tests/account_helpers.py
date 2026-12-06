"""What one old-style POST /auth/signup used to do, done the new way.

Signup now creates the account only. Most tests use signup as set-up — they
need "a leader of a fresh church" or "a member who joined with this code" — and
keep their old-shape payloads. legacy_signup turns such a payload into the three
requests it now takes (account, then join or create a team) and answers in the
old response shape, so those tests keep their assertions unchanged.
"""

from __future__ import annotations

import json as jsonlib
from dataclasses import dataclass
from uuid import uuid4

from app.db import get_session
from app.main import app
from app.models import Team

# TEST-NET-1: the helper's /teams and /teams/join calls must not spend the
# calling test's own rate-limit bucket.
LEGACY_HELPER_IP = "192.0.2.250"


@dataclass
class LegacySignupResponse:
    status_code: int
    text: str

    def json(self) -> object:
        return jsonlib.loads(self.text)


def _wrap(response) -> LegacySignupResponse:
    return LegacySignupResponse(status_code=response.status_code, text=response.text)


def legacy_signup(client, payload: dict, headers: dict | None = None) -> LegacySignupResponse:
    """옛 POST /auth/signup 한 번이 하던 일을 새 경로로. 예외를 던지지 않는다 —
    실패한 단계의 응답 상태 코드와 본문을 그대로 돌려준다.
    주의: 합류 · 팀 만들기 단계가 실패해도 1단계에서 만든 계정은 남는다."""
    account = {
        "name": payload.get("name"),
        "email": payload.get("email"),
        "password": payload.get("password"),
        "agreed_terms": payload.get("agreed_terms"),
        "nickname": payload.get("nickname") or "u_" + uuid4().hex[:10],
    }
    signed_up = client.post("/auth/signup", json=account, headers=headers)
    if signed_up.status_code != 201:
        return _wrap(signed_up)
    signup_body = signed_up.json()
    tokens = signup_body["tokens"]
    auth = {"Authorization": f"Bearer {tokens['access_token']}", "X-Real-IP": LEGACY_HELPER_IP}

    if payload.get("join_code"):
        joined = client.post("/teams/join", json={"join_code": payload["join_code"]}, headers=auth)
        if joined.status_code != 201:
            return _wrap(joined)
        team = joined.json()
        role = "member"
        code = None
    else:
        created = client.post(
            "/teams",
            json={
                "church": {"kind": "manual", "address": payload.get("church_address") or "Seoul"},
                "church_name": payload["church"],
                "team_name": "찬양팀",
            },
            headers=auth,
        )
        if created.status_code != 201:
            return _wrap(created)
        team = created.json()
        session = app.dependency_overrides[get_session]()
        row = session.get(Team, team["id"])
        row.is_default = True
        session.commit()
        code_response = client.get(f"/teams/{team['id']}/join-code", headers=auth)
        assert code_response.status_code == 200, code_response.text
        role = "leader"
        code = code_response.json()["code"]

    body = {
        "tokens": tokens,
        "user": {
            "id": signup_body["user"]["id"],
            "church_id": team["church_id"],
            "team_id": team["id"],
            "email": signup_body["user"]["email"],
            "name": signup_body["user"]["name"],
            "role": role,
        },
        "church": {"id": team["church_id"], "name": team["church_name"], "code": code},
    }
    return LegacySignupResponse(status_code=201, text=jsonlib.dumps(body))
