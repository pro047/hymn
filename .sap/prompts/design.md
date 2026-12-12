### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M5 5.8 M-b — 회원 탈퇴 (F4-03) (2026-12-11, 사람 결정)

배경: 5.8(삭제 절차)의 사용자 통로를 **[탈퇴] 버튼 = 회원 탈퇴**로 정했다(사람 결정 2026-12-11 — 버튼 문구는 "계정 삭제"가 아니라 **"탈퇴"**). 탈퇴 규칙(사람 결정): **팀의 유일한 인도자가 탈퇴할 때 — 혼자인 팀이면 팀도 삭제, 팀원이 있으면 탈퇴를 막고 "인도자를 넘긴 뒤" 로 안내**. 이 규칙은 **탈퇴할 때에 한해** 11-20 결정("인도자 최소 1명 규칙은 강제하지 않는다", plan 8-10)을 대체한다. 안내의 출구인 인도자 넘기기(M-a, `POST /teams/{team_id}/leader-handover`)는 `develop` 에 병합됐다(`ba30d29`).

요구 (번호가 검증 기준이 된다):
1. **탈퇴 라우트** 하나를 둔다(경로 · 메서드는 설계가 정한다). **팀이 0개인 계정도 탈퇴할 수 있어야 한다** — 그래서 팀을 고르는 `get_current_caller` 가 아니라 로그인만 확인하는 의존성(`deps.py` `get_signed_in_user`)을 쓴다(팀 0개면 `get_current_caller` 가 401 을 낸다, `deps.py:113-127`)
2. **확인 문구**: 요청 본문에 `{"confirm": "탈퇴"}` 를 요구한다. 다르거나 없으면 422 이고 아무것도 지워지지 않는다(사람 결정 — 비밀번호 재입력 대신 타이핑 확인. 다른 화면 · 스크립트의 실수 호출을 막는 장치이며 보안 장치가 아님)
3. **팀별 규칙** — 내가 속한 팀마다:
   a. 내가 그 팀의 **유일한 구성원**이면 → 팀을 삭제한다(songs · scores · contis · memberships 는 FK CASCADE)
   b. 내가 유일한 인도자이고 **다른 구성원이 있으면** → 탈퇴 전체를 거부(409 또는 설계가 근거를 대는 코드). 응답에 **어느 팀 때문인지**(팀 id · 이름)를 담아 웹이 "○○팀의 인도자를 넘긴 뒤 탈퇴할 수 있습니다" 로 안내할 수 있게 한다
   c. 그 밖(팀원이거나, 다른 인도자가 있음 — 지금은 생기지 않지만 규칙상) → 내 membership 만 지워진다. 내가 올린 곡 · 악보는 팀에 남는다(`uploader_id` SET NULL)
4. **우리 교회 보호** (사람 결정): 환경변수 `ANONYMOUS_SCORES_CHURCH_ID`(`routes/score.py:45` · `:108`) 교회에 속한 팀에 대해 3a(팀 삭제)에 해당하면 **탈퇴 전체를 거부**한다. 이유: 무토큰 `GET /scores` 가 그 교회 악보를 교회 태블릿에 보여주며, 팀이 지워지면 운영 악보 230행이 CASCADE 로 사라지고 복구는 RDS 백업뿐이다. 환경변수가 비어 있으면 이 보호는 걸 대상이 없다(그 경우의 동작을 설계가 적는다)
5. **원자성**: 거부(2 · 3b · 4)되면 DB 에서 아무것도 바뀌지 않는다. 성공하면 팀 삭제 · membership 삭제 · users 행 삭제가 **한 트랜잭션**이다. refresh_tokens · password_reset_tokens 는 FK CASCADE(`models.py:203` · `:236`)
6. **경합**: 탈퇴와 동시에 (가) 누군가 내 혼자인 팀에 합류(`POST /teams/join`)하거나 (나) 인도자 넘기기가 들어와도, "팀원이 있는 팀이 삭제" 되거나 "인도자 0명인 팀이 남는" 일이 없다 — 앱의 if 검사가 아니라 **행 잠금**으로 막는다(M-a 의 팀 행 잠금 방식과 맞춘다). 테스트로 고정한다(`backend/tests/test_auth_concurrency.py` · `test_team_leader_handover.py` 방식)
7. 탈퇴 직후 그 계정의 **access token · refresh token 은 401** 이다(users 행이 없으면 `deps.py` 가 401 — 테스트로 고정). 같은 이메일로 다시 가입할 수 있다
8. 횟수 제한 — 기존 `rate_limit.py` 상수 방식, 인증된 드문 작업의 천장(`LEADER_HANDOVER_LIMIT` 등 `10/minute`)을 따르고 근거 주석
9. 새 라우트를 `backend/tests/test_leader_only.py` 분류에 넣는다(FR-9 — 인도자 전용이 아닌 "로그인만" 쪽)
10. **웹 — 마이페이지**(`frontend/src/pages/account-page.tsx`): **[탈퇴]** 버튼. 누르면 확인 단계가 열리고, 무엇이 지워지는지(혼자인 팀은 팀과 악보까지) 안내한 뒤, 입력칸에 **"탈퇴"** 를 정확히 입력해야 확정 버튼이 켜진다(type-to-confirm). 성공하면 세션을 지우고 로그인 화면 또는 메인으로. 3b · 4 로 거부되면 서버가 준 팀 이름으로 안내 문구를 보인다(3b 는 그 팀 관리 화면으로 가는 링크 포함)
11. **처리방침 · 약관 문구**: `privacy-page.tsx` "4. 삭제 요청 창구" 와 `terms-page.tsx` "4. 이용 중단과 계정 삭제" 의 **'미정'** 을 탈퇴 경로로 바꾼다(마이페이지 [탈퇴]). 그리고 **올린 파일(S3)은 이번 탈퇴로 지워지지 않고 별도 정리 전까지 남는다**는 사실을 숨기지 않는다 — 처리방침 "3. 보유 기간" 의 "삭제 요청을 받으면 지체 없이 지우며" 와 어긋나지 않게 문구를 맞춘다(정확한 문구는 설계가 정하고 [결정] 으로 묻는다)
12. 커밋된 테스트: 백엔드 요구 1~9 · 프론트(버튼 표시 · 입력 전 확정 비활성 · 성공 뒤 이동 · 거부 문구)
13. **[사람 확인 필요]** dev Playwright 로 세 경우 — (가) 혼자인 팀의 인도자가 탈퇴 → 팀 사라짐 · 로그인 불가 (나) 팀원이 있는 팀의 유일 인도자 → 거부 문구 (다) 팀원이 탈퇴 → 인도자 화면의 팀원 목록에서 사라짐. 파이프라인 밖에서 한다
14. 색 · 글자는 디자인 토큰만 — 새 코드 `rg "stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]"` 0건

사실 (2026-12-11 런처 세션 코드 확인):
- FK: memberships.user_id · refresh_tokens.user_id · password_reset_tokens.user_id → users CASCADE(`models.py:140` · `:203` · `:236`). songs/scores.uploader_id → users SET NULL(`:259` · `:300`). songs · scores · contis · memberships.team_id → teams CASCADE(`:143` · `:161` · `:257` · `:289`). teams.church_id → churches CASCADE(`:100`) — **교회 행은 이번에 지우지 않는다**
- 악보 · 곡 삭제 라우트도 S3 객체를 지우지 않는다(`routes/score.py:378-386` · `routes/song.py:121-130`)
- 지금 팀당 인도자는 1명(M-a 이후 넘기기만 있고 추가는 없음)
- `password_hash` 는 nullable(`models.py:178`)이지만 이번 과제는 비밀번호를 쓰지 않는다
- 운영: 우리 교회 팀 구성원 1명(11-29 SSM — 이후 미측정)
- 스키마 변경 없음(추정). 바꿔야 하면 설계에 근거를 적는다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- **S3 객체 삭제 · 버킷 lifecycle(noncurrent 버전 만료)** — 별도 과제(사람 결정 2026-12-11). 버저닝이 켜져 있어 객체 삭제만으로는 옛 버전이 남으므로 테라폼 변경과 묶어야 하고, 운영 `stg` 워크스페이스 지뢰가 있다
- 비밀번호 재입력 · 이메일 확인 등 본인 확인 강화(사람 결정 — 타이핑 확인으로 대신, 토큰 탈취는 막지 못함을 안다)
- 교회 행 삭제 · 팀 나가기(탈퇴 없이) · 팀원 내보내기(F4-06) · 인도자 추가 · 유예 기간(soft delete)
- Flutter 앱 · 새 패키지 추가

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
