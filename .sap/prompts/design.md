### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M5 5.8 M-a — 인도자 넘기기 (F4-07) (2026-12-11, 사람 결정 — `.claude/plan-community.md` 8-10 F4-07)

배경: 5.8(삭제 절차)의 사용자 통로를 **[계정 삭제] = 회원 탈퇴 버튼**으로 정했다(사람 결정 2026-12-11). 탈퇴 규칙도 함께 정했다: **팀의 유일한 인도자가 탈퇴할 때 — 혼자인 팀이면 팀도 삭제, 팀원이 있으면 탈퇴를 막고 "인도자를 넘긴 뒤" 로 안내**. 이 규칙은 **탈퇴할 때에 한해** 11-20 결정("인도자 최소 1명 규칙은 강제하지 않는다", plan 8-10)을 대체한다. 그 안내의 출구가 이 과제다. 탈퇴(M-b)는 다음 과제다.
지금은 팀당 인도자가 팀을 만든 1명뿐이고(PRD `docs/prd/f-3-signup.md` §9-0) 역할을 바꾸는 라우트가 없다(`routes/team.py` 라우트 6개 실측).

요구 (번호가 검증 기준이 된다):
1. **넘기기**(사람 결정 — "인도자 추가" 아님): 인도자가 같은 팀의 팀원 한 명을 고르면, 한 트랜잭션에서 **상대 = leader, 나 = member** 가 된다. 넘긴 뒤 그 팀의 인도자는 정확히 1명이다
2. 새 라우트는 팀 접두 경로(`/teams/{team_id}/…`, `team_router`)에 둔다. 인도자 전용(`require_leader`) — 팀원이 부르면 403(기존 `LEADER_ONLY_DETAIL`)
3. 거부: 대상이 그 팀 소속이 아니면(다른 팀 · 없는 계정) 404 · 자기 자신이면 422(또는 설계가 근거를 대는 코드) · 이미 인도자인 대상은 설계가 정한다. 거부되면 DB 의 역할이 하나도 바뀌지 않는다
4. **경합**: 넘기기와 넘기기(또는 다른 역할 변경)가 동시에 들어와도 인도자가 0명이나 2명이 되지 않는다 — 앱의 if 검사가 아니라 **행 잠금**(`SELECT … FOR UPDATE` 등)으로 막는다(plan 8-10 함정). 테스트로 고정한다(기존 동시성 테스트 방식: `backend/tests/test_auth_concurrency.py`)
5. 넘긴 직후 **전 인도자의 다음 요청은 팀원 권한**이다 — 역할은 요청마다 membership 에서 읽으므로(`deps.py:103-126`) 토큰 재발급이 필요 없음을 테스트로 고정한다(전 인도자의 쓰기 라우트 하나 → 403, 새 인도자 → 성공)
6. 횟수 제한을 건다 — 기존 `rate_limit.py` 상수 방식, 값은 인증된 드문 작업의 천장(`ROTATE_JOIN_CODE_LIMIT` 등 `10/minute`)을 따르고 근거 주석
7. 새 라우트를 `backend/tests/test_leader_only.py` 분류에 넣는다(FR-9)
8. **웹 — 팀 관리(W19, `frontend/src/pages/team-manage-page.tsx`)**: 팀원 행마다 [인도자 넘기기]. 확인 대화상자("○○님에게 인도자를 넘기면 나는 팀원이 됩니다" 수준 — 문구는 설계가 정한다)를 거친다. 성공하면 내 팀 목록(역할)을 다시 받아, **로그아웃 없이** 인도자 전용 화면 · 버튼이 사라진다(팀 관리 화면에 머물 수 없으면 그 팀 콘티 또는 메인으로)
9. 커밋된 테스트: 백엔드 요구 1~7 · 프론트(버튼 표시 · 확인 · 성공 뒤 이동 · 실패 문구)
10. **[사람 확인 필요]** dev Playwright 로 두 계정(인도자 A · 팀원 B): A 가 B 에게 넘김 → A 화면에서 인도자 메뉴가 사라짐 · B 가 다시 들어오면 팀 관리 · 곡 올리기가 보임 — 파이프라인 밖에서 한다
11. 색 · 글자는 디자인 토큰만 — 새 코드 `rg "stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]"` 0건

사실 (2026-12-11 런처 세션 코드 확인):
- `memberships`: `role` Enum(`leader` · `member`) · `uq_memberships_user_team`(`models.py:132-146`)
- 역할은 요청마다 그 팀의 membership 행에서 읽는다(`deps.py:103-126` · `require_leader` `:141-150`). 토큰 클레임의 역할은 쓰지 않는다
- 팀원 목록 `GET /teams/{id}/members` → `TeamMember{user_id, name, role, joined_at}`(`routes/team.py:126-139` · `schemas/team.py:30-37`)
- 프론트: `frontend/src/api/teams.ts` · `api/paths.ts` · `pages/team-manage-page.tsx` · `features/team/components/my-teams-section.tsx`
- 운영: 팀원이 있는 팀 0개(11-29 SSM memberships 1 — 이후 미측정)
- 스키마 변경 없음(추정 — role 칸이 이미 있다). 스키마를 바꿔야 하면 설계에 근거를 적는다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 회원 탈퇴 · 팀 삭제 · S3 정리(M-b, 다음 과제) · 인도자 "추가"(2명 이상) · 팀 나가기 · 팀원 내보내기(F4-06)
- 인도자 최소 1명 규칙을 다른 경로(내보내기 등)에 거는 것 — 탈퇴에 한한 결정이다
- Flutter 앱 · 새 패키지 추가 · 처리방침 문구(M-b 에서)

알려진 flaky: `frontend/src/pages/conti-page-edit.test.jsx:652` — 부하가 높을 때만 실패. 이 과제의 회귀로 판정하지 않는다

> **낡은 과제 서술을 남겨두면 다음 실행이 그걸 읽는다.** 새 과제를 여기 쓰고,
> 요구는 번호를 매겨 검증 가능한 문장으로 적는다 — 그 번호가 설계의 검증 기준이 된다.
> 범위 밖으로 이미 결정된 것도 함께 적어라 — 안 적으면 설계가 그것을 BLOCKED 사유로
> 되돌려 보내 사람 판단을 한 번 더 태운다.
>
> **★ 과제 서술이 전제하는 API·스키마가 실제로 그 브랜치에 있는지 먼저 확인해라.**
> 2026-09-06 에 그것을 안 맞춰 첫 주행이 BLOCKED 로 끝났다 — 만든 코드를 커밋하지 않은
> 채 worktree 를 갈랐고, 설계는 없는 계약 위에 설계할 수 없다고 정확히 멈췄다.

### 입력 문서

- `$ROOT/.claude/handoff.md` — **이 저장소의 결정 이력·지뢰 정본.**
  **이 파일이 없으면 즉시 `STATUS: BLOCKED`.** 근거 없이 설계하지 않는다.
  최소한 읽을 것: 상단 "지금 상태" 블록 · 1-A절(상시 지뢰) · 9절(미뤄둔 것·별건 버그)
- `$ROOT/.claude/research-*.md` — 있으면 읽는다. 최근 리서치의 측정값이 들어 있다

### 이 저장소의 구조

```
backend/src/app/     FastAPI. models.py · schemas/ · routes/ · services/ · deps.py
backend/alembic/     마이그레이션. 스키마를 바꾸면 여기도 반드시 함께 바뀐다
frontend/src/        React + Vite. features/ · pages/ · api/ · lib/
hymn_app/            Flutter. **리포 루트에 중첩된 별도 git 저장소** (모노리포 아님)
```

### ★ 이 저장소에서 밟으면 되돌릴 수 없는 것 — 설계 전에 반드시 확인

1. **`GET /scores` 는 Flutter 앱이 호출하는 유일한 엔드포인트다**
   (`hymn_app/lib/data/scores_api.dart`). 정렬(`routes/score.py` 의 `created_at.asc()`)도
   응답 스키마도 **앱과의 공유 계약**이다. 앱에는 자체 업데이트 수단이 아직 없어서,
   깨면 교회 태블릿이 그날로 멈추고 복구가 안 된다.
   **이 엔드포인트의 응답 형태를 바꾸는 설계라면 하위호환 경로를 반드시 함께 설계한다.**
2. **`churches` 를 참조하는 `users`·`scores` 가 둘 다 `ondelete="CASCADE"` 다.**
   교회를 지우면 그 안의 계정이 함께 사라진다.
3. **마이그레이션은 새 코드보다 먼저 돈다** (`deploy.yml`). 코드가 참조하는 컬럼은
   그 배포의 마이그레이션에 반드시 포함돼야 한다. 반대로 **컬럼 삭제는 코드가 먼저 나간 뒤**다.
4. **운영에 실제 데이터가 있다** — 교회 1개, 계정 1명, **악보 175행 / 86곡**(2026-09-27 실측).
   스키마를 바꾸면 이 175행을 어떻게 옮길지가 설계의 일부다. 마이그레이션은
   **각 단계마다 rowcount 를 단언**하고, 순서(이동 → 잔여 0 확인 → 삭제)를 안전장치로 쓴다.

### DESIGN.md 에 더 쓸 것

- 공개 인터페이스에 **마이그레이션 revision** 도 포함한다
- **마이그레이션 계획** (스키마를 건드리는 경우) — up/down, 운영 175행 처리, rowcount 단언 지점
- **하위호환** — `GET /scores` 등 앱·웹이 이미 쓰는 계약을 건드리면 여기에 적는다. 안 건드리면 "해당 없음"

### 근거 확인

- **"X가 없다"는 부재 주장은 전수 확인 후에만** — 백엔드·프론트·Flutter 셋을 다 본다
- 운영 현황은 실측할 수 있다: `curl -s https://www.score-hymn.com/api/scores`
  (`GET /scores` 는 아직 무인증 공개다. 읽기 전용이므로 안전)
- **handoff 의 "반증된 것" 목록에 있는 주장을 되살리지 않는다**

### ALLOWED_FILES·TEST_FILES 에서 이 저장소가 빠뜨리기 쉬운 것

- **alembic 마이그레이션 파일을 빠뜨리지 말 것.** 파일명에 revision 해시가 들어가는데
  그건 구현 시점에 정해지므로, `backend/alembic/versions/` 아래 경로를 미리 확정해 적는다
  (예: `backend/alembic/versions/<revision>_split_song_usage.py` 처럼 쓰지 말고,
  revision 을 설계에서 직접 정해 **완전한 파일명**으로 적는다)
- 짝 테스트 파일은 이 저장소 관례대로 `backend/tests/test_foo.py` · `frontend/src/**/foo.test.jsx` 등

### 검증 가능성 — 이 저장소의 예

- **[사람 확인 필요]** 의 전형: 실제 S3·SES, 타이밍, UI 육안 확인, 운영 DB
- 라우트 핸들러 안에 로직을 묻지 말고 순수 함수로 빼면 그만큼 [테스트 가능] 으로 넘어간다

### 게이트에 걸리는 것 — 이 저장소의 파일

- 의존성 추가/제거: `backend/pyproject.toml`·`backend/requirements*.txt`·`frontend/package.json`·`frontend/pnpm-lock.yaml`
- 테스트 러너·린터 설정: `backend/pyproject.toml` 의 `[tool.pytest.ini_options]`·`[tool.ruff]`,
  `frontend/vite.config.js`·`eslint.config.js`·`.prettierrc.json`·`tsconfig*.json`
- `.claude/handoff.md`·`CLAUDE.md` 수정 — **`.claude/handoff.md` 를 수정하지 않는다.** 결정 이력의 정본이고 사람이 관리한다.
