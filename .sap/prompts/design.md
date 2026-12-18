### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M10 10.1 — 내 글 목록 API (2026-12-18, 사람 결정)

배경: M8 게시판(목록 · 상세 · 게시 · 신고 숨김)과 M9 가져오기가 릴리스됐다(`bde4fe1` · `3c04af7`). M10 은 마이페이지를 탭 [계정 | 내 글] 로 바꾼다 — 화면은 사람이 승인한 시안대로(사람 y 2026-12-18, `c13ec7c`): `docs/screens/style-linear.html` 의 `W17·W18 마이페이지 — 내 글 8개` · `… — 내 글 0개` 섹션. 탭 이름 옆에 글 수, 제목 줄 "게시한 콘티 N · 예배일 최신순", 행 = 게시판 목록 행(제목 · 앞 곡 제목 · 곡 수 · 예배일) + [내리기] 버튼. 여러 달 · 여러 해의 글이 한 목록에 섞인다(달 필터 없음). 이번 과제는 이 탭이 쓸 **목록 API** 하나다.

요구 (번호가 검증 기준이 된다):
1. **내 글 목록**: 로그인한 계정이면(팀 없음 · 여러 팀 포함) 그 계정이 작성자(`conti_posts.author_id` = 요청한 계정)인 게시글만 돌려준다. 남의 글 · 작성자가 탈퇴한 글(`author_id` NULL)은 0개. 인증 의존성 · 401 은 `GET /conti-posts` 와 같다(`get_signed_in_user`). 경로 · 응답 형태는 설계가 정한다(공개 API — 설계 게이트에서 사람이 본다)
2. **기간 필터 없음**: 연 · 월 · 절기 쿼리를 받지 않는다 — 내 글 전부(시안)
3. **정렬 (시안 "예배일 최신순")**: 예배일 내림차순, 같은 예배일이면 최근 올린 순(`created_at` 내림차순), 마지막으로 id — `GET /conti-posts` 와 같은 규칙
4. **행 필드**: 게시판 목록 행 `ContiPostListItem`(`schemas/board.py:60`)과 같은 필드 · 같은 값 규칙(곡 수 · 앞 3곡 제목 · `is_mine` 은 항상 true). 새 스키마를 만들지 말고 재사용하는 것을 기본으로 한다 — 다르게 가면 설계가 근거를 적는다
5. **글 수**: 탭 옆 숫자를 그릴 수 있게 전체 개수를 준다(목록 길이로 충분하면 그것으로 — 설계가 정한다)
6. **응답에 교회 · 팀 · 파일 · 작성자 id · 이메일이 없다** — `ContiPostListItem` docstring 과 같은 규칙
7. 라우트 분류: `backend/tests/test_leader_only.py` 의 `SIGNED_IN_ONLY_BOARD_ROUTES`(`:213`)와 `backend/tests/test_church_isolation.py` 의 `NON_DATA_ROUTES`(`:39`)에 기존 게시판 라우트와 같은 방식으로 넣는다
8. 로직은 `services/board.py` 에, 라우터는 파싱 · 응답만(`routes/board.py` 관례)
9. 커밋된 테스트: 내 글만(남의 글 · 탈퇴 작성자 글 제외) · 0개(빈 목록 200) · 정렬(서로 다른 예배일 · 같은 예배일 두 글) · 행 필드(곡 수 · 앞 3곡, 0곡 · 5곡) · `is_mine` true · 401 · 응답 키에 요구 6 의 필드가 없음 · 팀 없는 계정 200 · 숨겨진 글 처리(요구 10 결정대로)

결정 필요 (설계가 `[결정]` 으로 올린다 — 런처가 정하지 않았다):
10. **신고로 숨겨진 내 글(`hidden_at` NOT NULL)** 을 내 글 목록에 넣는가, 넣으면 숨김 여부를 응답에 표시하는가. 게시판 목록 · 상세는 숨긴 글을 뺀다(`services/board.py:98` · `:242`). 10.2 내리기(삭제 vs 숨김 표시)와 맞물리므로 선택지마다 10.2 에서 무엇이 바뀌는지 적는다
11. **페이지네이션 유무** — 운영 게시글은 우리 교회 1개로 알려져 있어(2026-12-17 진성 확인 · SSM 미측정) 상한 미측정. 필요하다고 보면 근거와 함께

사실 (2026-12-18 런처 세션 코드 확인):
- 테이블 `conti_posts`(`author_id` SET NULL · `hidden_at` nullable — `models.py:356-389`) · `conti_post_songs`(`models.py:398`). `author_id` 에 인덱스 `ix_conti_posts_author_id` 가 이미 있다(`models.py:380` `index=True` · `alembic/versions/e8b4d2f6a1c9_add_conti_posts.py:61`) — 이번 과제는 **스키마 변경 없음**
- 게시판 라우터 `board_router`(prefix `/conti-posts`, `routes/board.py`) · 목록 `list_posts`(`:156`) → `list_conti_posts`(`services/board.py:229`) · 행 빌더 `conti_post_list_item`(`services/board.py:213`) · 상세 `read_post`(`:169`, 경로 `/{post_id}` — 새 경로가 `/conti-posts/<고정 문자열>` 이면 이 경로와의 매칭 순서를 확인할 것)
- 계정 단위 라우트 선례: `/auth/me` · `/auth/nickname`(`routes/auth.py`) · 내 팀(`routes/team.py:49` 주석)
- 프론트 마이페이지 `/account`(`App.jsx:122` · `pages/account-page`) — 이번 과제에서는 건드리지 않는다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 게시글 내리기(10.2) · 프론트 마이페이지 재구성(10.3) · 배포(10.4)
- 댓글(2단계) · 팀 [나가기] · 교회 주소 · 카카오맵 링크(사람 결정 2026-12-18 — 넣지 않는다)
- Flutter 앱 · `GET /scores` · 게시판 목록 · 상세의 기존 동작 변경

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