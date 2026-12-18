### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M10 10.2 — 게시글 내리기 API (2026-12-18, 사람 결정)

배경: M10 10.1 내 글 목록 `GET /conti-posts/mine` 이 develop 에 있다(`bde2d0c`, 미릴리스). 시안(사람 y 2026-12-18, `c13ec7c`) `docs/screens/style-linear.html` 의 `W17·W18 마이페이지 — 내 글 8개` 섹션에서 내 글 행마다 [내리기] 버튼과 내리기 확인창이 있다. 이번 과제는 그 버튼이 부를 **내리기 API** 하나다. 10.1 설계 게이트 결정(사람 2026-12-18): 신고로 숨겨진 내 글(`hidden_at` NOT NULL)은 내 글 목록에서 빠진다 — 그래서 내리기 대상은 보이는 내 글뿐이다.

요구 (번호가 검증 기준이 된다):
1. **본인 글만**: 로그인한 계정(팀 없음 · 여러 팀 포함)이 작성자(`conti_posts.author_id` = 요청한 계정)인 글만 내릴 수 있다. 인증 의존성 · 401 은 `GET /conti-posts/mine` 과 같다(`get_signed_in_user`). 경로 · 메서드 · 응답 코드는 설계가 정한다(공개 API — 설계 게이트에서 사람이 본다)
2. **남의 글 · 없는 글 · 형식이 틀린 id**: 거절한다. 상태 코드(403 vs 404)는 결정 필요 12
3. **내린 뒤**: 그 글이 `GET /conti-posts`(게시판 목록) · `GET /conti-posts/{post_id}`(상세, 404) · `GET /conti-posts/mine` · 게시판의 절기별 개수 · 글 있는 달 · 신고(`POST /conti-posts/{post_id}/reports`, 404) · 가져오기(`/teams/{team_id}/conti-posts/{post_id}/import-plan/…` · `/import`) 어디에서도 보이지 않고 쓸 수 없다
4. **이미 가져간 콘티는 그대로**: 다른 팀이 이 글을 가져가 만든 곡 · 악보 · 주차는 내리기 영향이 없다(가져오기는 복사 — 아래 사실)
5. **같은 글을 두 번 내리면**: 두 번째 응답을 설계가 정한다(멱등 성공 vs 404) — 근거와 함께
6. **신고로 숨겨진 내 글**: 내리기 대상이 아니다(10.1 결정 — 작성자도 보지 못한다). 응답은 요구 2 의 "없는 글" 과 같게 한다 — 숨김 여부가 응답으로 새지 않는다
7. 라우트 분류: `backend/tests/test_leader_only.py` 의 `SIGNED_IN_ONLY_BOARD_ROUTES`(`:213`)와 `backend/tests/test_church_isolation.py` 의 `NON_DATA_ROUTES`(`:39`)에 기존 게시판 라우트와 같은 방식으로 넣는다
8. 로직은 `services/board.py` 에, 라우터는 파싱 · 응답만(`routes/board.py` 관례 — 서비스가 예외를 던지고 라우터가 상태 코드로 바꾼다, 예: `report_post` `:197`)
9. 커밋된 테스트: 본인 글 내리기 성공 · 내린 뒤 요구 3 의 각 경로 · 남의 글(작성자 탈퇴로 `author_id` NULL 인 글 포함) · 없는 id · 형식이 틀린 id · 숨겨진 내 글 · 두 번 내리기 · 401 · 팀 없는 계정 · 가져간 팀의 곡 · 악보 행 수 불변 · 결정 10 에 따라 `conti_post_songs` · `conti_post_reports` 행이 어떻게 되는지

결정 필요 (설계가 `[결정]` 으로 올린다 — 런처가 정하지 않았다):
10. **내리기 방식** — 선택지마다 아래를 적는다: 스키마 변경 여부(있으면 마이그레이션 revision · up/down · 운영 행 처리) · `conti_post_reports` 행이 어떻게 되는가(신고 기록이 사라지는가) · 게시판 목록 · 상세 · 신고 · 가져오기 쿼리를 몇 곳 고쳐야 하는가 · 나중에 되살리기가 가능한가
   - (a) 행 삭제 — `conti_post_songs` · `conti_post_reports` 가 FK `ON DELETE CASCADE` 로 함께 지워진다(아래 사실). 신고가 쌓이던 글을 작성자가 지워 신고 기록을 없앨 수 있다
   - (b) `hidden_at` 재사용 — 스키마 변경 없음. 대신 "신고로 숨김" 과 "작성자가 내림" 이 구분되지 않는다(`hidden_at` 은 "신고 임계 도달 시 한 번 설정" 이라는 주석 — `models.py:386`)
   - (c) 새 칸(예: `removed_at`) — 마이그레이션 필요. 두 상태가 구분된다
11. (결정 10 이 a 가 아니면) 내린 글의 **보관 기한** — 영구 보관인가, 정리 작업은 범위 밖인가
12. **남의 글에 대한 상태 코드** — 403(남의 글임을 알려 줌) vs 404(존재 여부를 숨김). 게시판 상세는 누구나 볼 수 있는 글이라 존재 자체는 비밀이 아니다 — 그래도 하나를 고른 근거를 적는다

사실 (2026-12-18 런처 세션 코드 확인):
- `conti_posts`(`models.py:356-396`): `author_id` SET NULL · `hidden_at` nullable(주석 "NULL = shown. Set once, by the report that meets the threshold; never cleared here"). `songs` relationship 은 `cascade="all, delete-orphan"` · `passive_deletes=True`
- `conti_post_songs.post_id` FK `ON DELETE CASCADE`(`models.py:406-408`) · `conti_post_reports.post_id` FK `ON DELETE CASCADE`(`models.py:430-434`) · 신고 행은 `reporter_id` SET NULL · `(post_id, reporter_id)` 유니크
- `ContiPostSong` 은 곡 제목을 **복사**한다 — songs · scores 로 FK 가 없다(`models.py:398-401` docstring). 가져오기 `services/conti_import.py` 도 `ContiPost` 를 읽어 팀 쪽에 새 행을 만든다(`:95` · `:115`) — 가져간 쪽에서 게시글로 가는 FK 는 `models.py` 에 없다(`post_id` 를 가진 테이블은 위 두 개뿐, grep 실측)
- 숨김 판정이 들어간 곳: `get_conti_post`(`services/board.py:97-104`) · `report_conti_post`(`:165`) · `list_conti_posts`(`:246`) · `list_my_conti_posts`(`:283`). 결정 10 이 (c) 면 이 네 곳과 가져오기 경로 모두가 대상이다 — 하나라도 빠지면 내린 글이 새어 나간다
- 라우트: `board_router`(prefix `/conti-posts`) — `GET ""`(`:157`) · `GET /mine`(`:171`, `/{post_id}` 위) · `GET /{post_id}`(`:180`) · `POST /{post_id}/reports`(`:197`, 레이트 제한 `CONTI_POST_REPORT_LIMIT` 10/minute — `rate_limit.py:120`). 삭제 라우트 선례: `DELETE /songs/{song_id}` 204(`routes/song.py:121`) · `DELETE /scores/{score_id}` 204(`routes/score.py:380`)
- 프론트 마이페이지 `/account` — 이번 과제에서는 건드리지 않는다(10.3)

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 프론트 마이페이지 재구성 · [내리기] 버튼 · 확인창(10.3) · 배포(10.4)
- 내린 글 되살리기 UI · 관리자 화면 · 신고로 숨겨진 글을 작성자에게 보여 주기(10.1 결정)
- 댓글(2단계) · 팀 [나가기] · 게시글 수정
- Flutter 앱 · `GET /scores` · 게시판 목록 · 상세의 숨김 규칙 자체 변경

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