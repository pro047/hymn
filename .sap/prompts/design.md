### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M9 9.2 · 9.3 · 9.4 — 빈 자리 · 가져오기 (2026-12-17, 사람 결정)

**정본 = 기능 PRD `docs/prd/m9-conti-import.md`**(sap 이 자동 주입한다). 요구 · 수용 기준 · 엣지 정책 · "결정 필요" 는 PRD 를 따르고, 여기에는 PRD 에 없는 런처 확인 사실과 범위만 적는다. PRD 의 FR 번호가 검증 기준이 된다.

배경: M8 게시판(8.1~8.5)이 릴리스됐다(`00a0b68`). 9.1 결정(빈 자리 = `file_url` · `file_uri` 둘 다 NULL · 무토큰 `GET /scores` 는 빈 자리 행을 뺀다 · 앱은 안 고친다)은 `.claude/handoff.md` 1절에 있다(gitignore — 요지는 PRD 1절 · 8절). 이번 과제는 **백엔드(마이그레이션 · 가져오기 API · 채우기 · PDF · 무토큰 필터) + 프론트(빈 자리 표시 · 가져오기 대화상자 · 두 입구)**.

사실 (2026-12-17 런처 세션 코드 확인):
- NOT NULL: `backend/src/app/models.py:266`(`songs.file_url`) · `:309`(`scores.file_url`). `file_uri` 는 이미 nullable(`:267` · `:310`). 마이그레이션 head = `f3c8a1d5e7b9`(운영 적용됨)
- 응답 스키마가 악보 값을 필수로 둔다: `schemas/score.py:38` · `schemas/song.py:11` — 그대로면 목록 응답 전체가 실패(태블릿 포함)
- 곡 찾기 `find_song`(`services/song.py:33`, `title_key`) · 같은 주차 중복 판정 `has_usage_in_week`(`routes/song.py:210`) · 배치 `add_usage`(`services/song.py:118`) · 주차 정렬 `PATCH /weeks/{week_of}/conti/order`(`routes/conti.py:103`)
- 곡 악보 교체는 주차 행을 일부러 안 바꾼다(`routes/song.py:110` 주석) — PRD FR-5 는 빈 자리 행에만 예외. 선례 `heal_song_file`(`services/song.py:163`)
- PDF 는 키 없으면 전체 거절(`services/conti.py:167`) · 주차 항목 `list_week_entries`(`:120`)
- 무토큰 목록 `list_scores`(`routes/score.py:137`) · `list_filed_scores`(`services/conti.py:94`) · 응답 빌더 `score_response`(`routes/score.py:114`)
- 게시판 라우트 `routes/board.py:42-106` · 게시글 곡 사본 `ContiPostSong`(`models.py:398`, 원본 FK 없음)
- 라우트 분류 테스트 `backend/tests/test_leader_only.py`(`LEADER_ONLY` `:105`) — 새 라우트 필수 분류
- 프론트: 비활성 [우리 팀 콘티로 가져오기] `features/board/components/post-detail.jsx:74` · 8.4b 대화상자 `post-conti-dialog.jsx` · `post-conti-button.jsx`(입구 두 곳: `pages/board-page.jsx:103` · `pages/team-routes.jsx:33`) — 가져오기 대화상자도 같은 방식. 콘티 라우트 `/teams/:teamId/conti/:week`(`App.jsx:124`)
- 악보 `src` 를 `download_url ?? file_url` 로 그리는 곳 6개: `member-conti-view.jsx:39` · `saved-scores-card.jsx:68` · `saved-score-picker.jsx:70` · `score-viewer-dialog.jsx:71` · `score-edit-dialog.jsx:35` · `library-page.jsx:123`

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- Flutter 앱(`hymn_app/`) 수정 — 인증 금지 유지(사람 결정 2026-12-17). 태블릿은 무토큰 필터로 대신한다
- 악보 파일 교회 간 가져오기 · 원본 게시글 참조 저장 · 같은 교회 다른 팀 가져오기 · 9.5 배포
- 빈 자리 표현 방식 재검토(상태 컬럼 · 가짜 값) — 9.1 에서 결정됨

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