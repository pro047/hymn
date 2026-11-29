### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### F-2b 팀 주소 웹 화면 + 팀원 목록 API (2026-11-29, 사람 결정)

정본: `docs/screens/f-2b-web.html`(화면 설계서 — 화면 배치 · 상태 · 부르는 API · 8절 API 대조표) · `docs/prd/f-2-multi-team.md` §9(결정).
배경: F-2(`9541781`, develop `9a7096b`)가 백엔드에 `/teams/{team_id}/…` 경로 · `GET /teams` · `POST /teams/join` · `GET/POST /teams/{team_id}/join-code` 를 만들었다.
웹은 아직 팀 없는 옛 경로(`frontend/src/api/paths.ts` 의 `/scores` · `/songs` · `/weeks`)를 불러서, 소속이 2개 이상인 계정은 409 로 멈춘다.
PRD 의 US-1~US-5 중 백엔드 몫은 F-2 가 끝냈다 — 이번 과제는 **웹 화면 전부 + 백엔드 라우트 1개**다.

요구 (번호가 검증 기준이 된다):
1. 백엔드: `GET /teams/{team_id}/members` 추가 — 인도자 전용(무토큰 401 · 팀원 403 "인도자만 할 수 있는 작업입니다." · 소속 아닌 팀 · 없는 팀 404).
   응답은 목록 `[{user_id, name, role, joined_at}]` — **키가 정확히 이 4개**다(이메일 · 전화번호 없음, 테스트로 고정). `joined_at` = `memberships.created_at`.
   정렬: 인도자 먼저, 같은 역할 안에서는 `joined_at` 오름차순. 로직은 `services/team.py`, 라우터는 파싱 · 응답만
2. 새 라우트를 `backend/tests/test_leader_only.py` `LEADER_ONLY` 와 `backend/tests/test_church_isolation.py` 의 팀 경로 격리 케이스에 등록한다.
   **사람 승인(2026-11-29)**: `test_leader_only.py:221` `== 18` → `== 19`, `:222` `== 20` → `== 21` 두 숫자만 바꾼다. 다른 기대값은 바꾸지 않는다
3. `frontend/src/api/paths.ts`: 팀 데이터 경로(scores · songs · weeks · join-code)는 전부 `teamId` 를 받아 `/teams/{teamId}/…` 를 만든다.
   팀 없는 옛 경로 키와 `authChurchJoinCode` 는 지운다. 완료 조건: `frontend/src` 의 테스트 아닌 파일에서 팀 없는 `/scores` · `/songs` · `/weeks` · `/auth/church/join-code` 호출 0건(grep)
4. 라우트(`frontend/src/App.jsx`): `/` = W00 메인 · `/teams/:teamId/conti/:week` = W10 · `/teams/:teamId/library` = W11 · `/teams/:teamId/manage` = W19 · `/account` = W17.
   `/conti/:week` · `/church` 라우트는 **지운다**(팀 주소로 보내지 않는다). `*` 는 지금의 `Navigate to="/"` 대신 **"없는 주소입니다" 화면** —
   로그인 상태면 [메인으로](`/`), 비로그인이면 [로그인](`/login`). 로그인 성공 뒤에는 팀 수와 상관없이 `/`
5. W00 메인: `GET /teams` 의 팀마다 카드 1개(팀 이름 · 역할 배지 · 교회 이름 · 다가오는 주일 날짜 · 그 주 곡 제목을 순서대로). 곡 목록은 인도자 · 팀원 모두
   `GET /teams/{id}/scores` 를 `week_of` 로 거른다(`/weeks/…/conti` 는 인도자 전용이라 쓰지 않는다). 곡이 없으면 "이번 주 콘티가 아직 비었습니다".
   카드를 누르면 `/teams/{id}/conti/{다가오는 주일}`. 팀 0개면 "아직 속한 팀이 없습니다" + 마이페이지 링크
6. 팀 안 화면(W10 · W11 · W19) 헤더: "메인 › 팀 이름 + 역할 배지" 와 메뉴 — 인도자 [콘티][보관함][팀 관리], 팀원 [콘티]. 팀 이름 · 역할은 `GET /teams` 에서 주소의 팀 id 로 찾는다.
   **화면 분기용 역할은 `/auth/me` 의 `role` 이 아니라 그 팀의 `role` 이다.** 팀 전환 드롭다운은 두지 않는다
7. W10 콘티: 인도자는 지금 `/conti/:week` 화면의 기능(드래그 · 편집기 · PDF · 곡 넣기 …)이 **팀 경로로 그대로** 동작한다.
   팀원은 **읽기 전용** — 그 주의 곡 제목 · 악보 이미지만, `GET /teams/{id}/scores` 를 주차로 거른다(드래그 · 편집 · 삭제 · PDF 없음).
   주소의 팀이 `GET /teams` 에 없거나 API 가 404 면 "이 팀의 화면을 볼 수 없습니다" + [메인으로], 데이터는 하나도 그리지 않는다
8. W11 보관함: 지금 홈의 "보관함" 탭(`SavedScoresCard`)과 "총 곡 수" · [새 악보 올리기]를 이 페이지로 옮긴다(인도자). 팀원이 주소를 치면 "보관함은 인도자만 볼 수 있습니다" + [이 팀 콘티로].
   지금 홈의 이번 주 콘티 카드(`StageCard`)는 W00 카드 → W10 으로 대체되므로 홈과 함께 없어진다
9. W17 마이페이지(`/account`): 비밀번호 변경 위에 "내 팀" 목록(`GET /teams` — 팀 이름 · 역할 · 교회 이름)과 "초대 코드로 합류" 폼(`POST /teams/join`).
   201 이면 목록에 더하고 입력칸을 비우고 성공 문구를 보인다(메인으로 자동 이동 없음). 403 · 409 · 429 는 서버 `detail` 을 그대로 보인다(기존 오류 표시 방식).
   입력은 zod 스키마로 검증한다(빈 값 거부 — 기존 `auth-schema.ts` 의 초대 코드 규칙 재사용)
10. W19 팀 관리: 초대 코드 보기(`GET /teams/{id}/join-code`) · 재발급(`POST`, 기존 확인창 문구 유지 — "교회" 를 "팀" 으로) · 팀원 목록(요구 1의 API, "팀원 N명", 이름 · 역할 · 합류일, 본인에 "(나)").
    지금 `/church` 가 `/auth/me` 의 `churchCode` 를 읽던 것은 쓰지 않는다. 팀원이 주소를 치면 "팀 관리는 인도자만 할 수 있습니다" + [이 팀 콘티로]
11. 기존 웹 테스트 중 **옮겨진 화면의 테스트는 새 화면으로 옮긴다** — 사람 승인(2026-11-29) 범위: `App.test.jsx` · `pages/home-page.test.jsx` · `pages/church-page.test.tsx` ·
    `features/home/sections/stage-card.test.jsx` · `features/score/hooks/use-scores.test.jsx` · `pages/conti-page.test.jsx` · `pages/conti-page-edit.test.jsx`.
    허용되는 수정: 라우트 주소 · API 경로 · import 대상을 새 구조에 맞추는 것, 지워진 화면(홈 · 교회 관리)의 테스트를 그 기능을 넘겨받은 화면의 테스트로 옮기는 것.
    **단언하는 동작(무엇이 보이고 무엇이 요청되는가)은 약하게 만들지 않는다.** 옮기지 못하고 지우는 테스트가 있으면 구현으로 메우지 말고 [결정]으로 올린다.
    이 목록 밖의 기존 테스트가 깨지면 역시 [결정]으로 올린다
12. 두 팀 계정 시나리오를 테스트로 고정: A팀 인도자 · B팀 팀원인 계정에서 (a) W00 에 카드 2개 (b) A팀 W10 은 편집 가능 · B팀 W10 은 읽기 전용
    (c) 어느 화면에서도 팀 없는 옛 경로를 부르지 않는다(요청 URL 단언)

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 백엔드의 팀 없는 옛 라우트(`/scores` · `/songs` · `/weeks` …)는 **지우지 않는다** — 태블릿 앱과 배포 순서 때문. 무토큰 `GET /scores` 계약도 그대로
- `/auth/me` 응답 변경 · 팀 나가기 · 내보내기 · 역할 바꾸기 · 팀 이름 · 삭제 · [인도자 맡기] · 게시판 · 할 일 안내 · 주차 이동(이전 · 다음 주) · 초대 링크 `/join/:코드` · 팀 만들기 · 가입(F-3)
- Flutter 앱 · 새 패키지 · 스키마 변경(마이그레이션 없음)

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
