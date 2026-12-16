### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M8 8.4b — 게시 화면 [내 콘티 올리기] (2026-12-16, 사람 결정)

**정본 = 기능 PRD `docs/prd/m8-board-post.md`**(sap 이 자동 주입한다). 요구 · 수용 기준 · 엣지 정책 · "결정 필요" 는 PRD 를 따르고, 여기에는 PRD 에 없는 런처 확인 사실과 범위만 적는다. PRD 의 FR 번호가 검증 기준이 된다.

배경: 8.2 게시 API `POST /teams/{team_id}/conti-posts`(`routes/board.py:36-60`), 8.3 목록 API, 8.4 읽기 화면 `/board`(`4553c3f`) 가 develop 에 있다. 이번 과제는 프론트만 — 두 입구(`/board` [내 콘티 올리기] · W10 [게시판에 올리기]) 와 하나의 게시 대화상자, 그리고 게시판의 다음 달 상한 변경(PRD FR-11).

사실 (2026-12-16 런처 세션 코드 확인):
- 게시 API 입력 `title`(1~100, 앞뒤 공백 제거) · `worship_date` · `season`(선택) · `week_of` · `extra="forbid"`(`backend/src/app/schemas/board.py:16-25`). 409 두 가지 문구(`routes/board.py:24-25`) · 횟수 제한 `10/minute`(`rate_limit.py:119`)
- `/board` 의 비활성 [내 콘티 올리기]: `frontend/src/pages/board-page.jsx:75`. 팀 목록과 역할은 `useMyTeams`(`features/team/hooks/use-my-teams`, `GET /teams` — `/auth/me` 를 부르지 않는다, AC-408)
- W10 라우트 `/teams/:teamId/conti/:week`(`App.jsx:124`) · 역할은 `team-layout.jsx:34` 가 `children({ team, role })` 로 넘기고 `team-routes.jsx:28-33` 이 `role === "member"` 로 화면을 가른다
- 다음 달 막기: `lib/board.ts:37` `canGoNextMonth` · `:41` `isMonthSelectable` · `month-nav.jsx:92` · `:107`. **FR-11 로 이 규칙과 기존 테스트 기대값이 바뀐다 — 사람 결정 2026-12-16(PRD 8절)**. 바꾼 테스트 · 단언 수(전→후)를 보고에 적는다
- 닉네임 읽기 `API_PATHS.authNickname`(`api/paths.ts:49`) · `api/nickname.ts`. 마이페이지 경로 `/account`(`App.jsx:122`)
- 기존 대화상자: `features/score/components/score-viewer-dialog.jsx` 등. 시안에 게시 화면은 없다 — 디자인 토큰 · 기존 대화상자 방식을 따르고 설명성 보조 문구를 넣지 않는다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 백엔드 · 스키마 · 마이그레이션 변경 — API 그대로 쓴다
- 곡 고르기 · 순서 바꾸기(서버가 복사) · 글 수정 · 내리기(M10) · 신고 · 숨김(8.5) · 가져오기(M9) · 정렬 바꾸기 · 좋아요
- 같은 주차 중복 게시 경고 — 허용으로 결정됨
- Flutter 앱 · `GET /scores`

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