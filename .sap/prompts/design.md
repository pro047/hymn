### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M8 8.2b — 닉네임 읽기 API + 마이페이지 닉네임 카드 (2026-12-16, 사람 결정)

배경: 8.2 에서 `PUT /auth/nickname`(쓰기)을 만들었다(`routes/auth.py:276`, 커밋 `6bb4f4b`). **운영 계정 1개의 닉네임이 NULL** 이다(2026-12-16 SSM 읽기 전용 실측: users 1 · nickname NULL 1 · 인도자 1) — 닉네임이 없으면 게시가 409 라 8.6 실제 게시가 막힌다. 그런데 **닉네임을 읽는 API 가 없고 화면에 입구도 없다**. 이번 과제는 그 둘이다. 시안(사람 y 2026-12-16): `docs/screens/style-linear.html` 의 "W17 마이페이지 · 닉네임 — 비어 있음" · "— 중복" 두 섹션.

요구 (번호가 검증 기준이 된다):
1. **`GET /auth/nickname`** (사람 결정 — 경로 고정): 로그인한 계정이면 팀이 없든 여러 개든 **200** `{"nickname": "<값>" | null}`. 인증 의존성은 `PUT /auth/nickname` 과 같은 것(`get_signed_in_user`). 토큰 없음 · 만료는 기존 라우트와 같은 401. 응답에 닉네임 말고 다른 필드(이메일 · 교회 · 팀)는 없다
2. 라우트 분류: `backend/tests/test_leader_only.py` 의 `SIGNED_IN_ONLY_BOARD_ROUTES`(8.2 에서 `PUT /auth/nickname` 이 들어간 곳)와 `test_church_isolation.NON_DATA_ROUTES` 에 같은 방식으로 넣는다
3. **`/auth/me` 는 바꾸지 않는다** — 404(팀 없음) · 409(여러 팀)는 F-1 결정이고 프론트 AC-408(`frontend/src/api/paths.test.js:136` — 테스트 아닌 소스에서 `authMe` 사용 금지)이 받친다. 프론트는 이번에도 `/auth/me` 를 부르지 않는다
4. **마이페이지 닉네임 카드**: `/account`(`frontend/src/pages/account-page.tsx`)의 **맨 위**(팀 목록 슬롯 `teamsSection` 보다 위)에 "닉네임" 카드. 시안대로 — 제목 "닉네임" · 한 줄 입력칸 + [저장] 버튼 · 입력칸 아래 규칙 안내 `NICKNAME_RULE_HINT`(`frontend/src/lib/validation/auth-schema.ts:95`, 가입 화면과 같은 문구). 시안에 없는 설명 문구를 더하지 않는다
5. 페이지가 열리면 `GET /auth/nickname` 으로 지금 값을 채운다(null 이면 빈칸). 읽기 실패는 카드 안에서 처리하고 비밀번호 · 탈퇴 카드를 막지 않는다
6. [저장] → `PUT /auth/nickname`. 클라이언트 검증은 가입과 같은 규칙(`auth-schema.ts` 의 `nicknameField` 를 재사용 — 규칙을 두 벌 두지 않는다). **409(`nickname_taken`) · 422 는 입력칸 아래 오류**로(시안 "— 중복": 입력칸 빨간 테두리 + "이미 사용 중인 닉네임입니다." 자리 — 문구는 서버 `msg` 를 쓴다, `lib/api-error` 의 `readApiError` 관례). 성공하면 입력칸에 서버가 돌려준 값(NFC 정규화된 값)이 남고 저장됨을 알 수 있어야 한다(방식은 설계 — 문구 추가는 최소)
7. API 호출은 `frontend/src/api/` 에 파일로(`password.ts` 관례: `apiFetch` · outcome 타입 · `readApiError`), 경로는 `api/paths.ts` 의 `API_PATHS` 에. 이벤트 핸들러는 `handle` 접두사
8. 커밋된 테스트 — 백엔드: 요구 1~2(닉네임 NULL 계정 200 null · 팀 없는 계정 200 · 여러 팀 계정 200 · 401 · 응답 키가 nickname 하나). 프론트: 빈 닉네임으로 열림 · 기존 값으로 열림 · 저장 성공 · 409 를 입력칸 아래 표시 · 규칙 위반은 요청 전 차단 · `/auth/me` 를 부르지 않음

사실 (2026-12-16 런처 세션 코드 확인):
- 닉네임을 읽는 GET 은 `/auth/me` 뿐(`routes/auth.py:175-410` 라우트 전수). 프론트 비테스트 소스에 `nickname` 은 가입 화면 · 검증 스키마뿐 — 로그인 응답의 `user` 를 저장하는 곳 없음
- Flutter 앱은 `GET /scores` 만 부른다(`hymn_app/lib/data/scores_api.dart:12`) — 이번 변경과 무관
- 마이페이지 구조: `account-page.tsx:95-201` — `teamsSection` 슬롯 → 비밀번호 변경 Card → `WithdrawSection`
- 마이페이지 전체 재구성은 **M10**(`.claude/plan-community.md`)이다 — 이번엔 카드 하나만 끼운다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- `/auth/me` 동작 변경 · AC-408 해제
- 마이페이지 재구성(M10) · 내 글(W18) · 사이드바 표시 이름 변경
- 게시판 화면(8.4) · 목록 API(8.3)
- 스키마 변경 · Flutter 앱

알려진 flaky: `frontend/src/pages/conti-page-edit.test.jsx:703` 근처 "상자가 커지면 배율 표시도 따라가야 한다" — 부하가 높을 때만 실패. 이 과제의 회귀로 판정하지 않는다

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