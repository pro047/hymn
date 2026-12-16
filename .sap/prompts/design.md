### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M8 8.3 — 게시판 목록 · 필터 API (2026-12-16, 사람 결정)

배경: 8.2 에서 게시(`POST /teams/{team_id}/conti-posts`)와 상세(`GET /conti-posts/{post_id}`)를 만들었다(`routes/board.py`, 커밋 `6bb4f4b`). 이번 과제는 8.4 게시판 화면(W12)이 쓸 **목록 API** 다. 화면은 사람이 승인한 시안대로 그린다(사람 y 2026-12-15): `docs/screens/style-linear.html` 의 게시판 목록 섹션(게시글 30개 · 3개 상태) — 한 화면에 한 달, 화살표 + 연월 피커, 절기 칩 5개(전체 · 부활절 · 맥추감사절 · 추수감사절 · 성탄절, 칩마다 개수), 피커에서 글 없는 달은 흐리게(`mc zero`).

요구 (번호가 검증 기준이 된다):
1. **목록 조회**: 로그인한 계정이면(팀 없음 · 여러 팀 포함) **연 · 월(필수)** 로 그 달의 게시글을 돌려준다. 달의 기준은 `worship_date`(예배일)다 — `created_at` 이 아니다. 연 · 월이 없거나 범위 밖(월 1~12 밖 등)이면 422. 인증 의존성 · 401 은 `GET /conti-posts/{post_id}` 와 같다. 경로 · 쿼리 이름 · 응답 형태는 설계가 정한다(공개 API — 설계 게이트에서 사람이 본다)
2. **절기 필터(선택)**: `easter` · `wheat_harvest` · `thanksgiving` · `christmas` 중 하나를 주면 그 달의 그 절기 글만. 없으면 전체. 그 밖의 값은 422. "절기 없음" 만 보는 필터는 없다(시안에 칩 없음)
3. **정렬 (사람 결정 2026-12-16)**: 예배일 내림차순, **같은 예배일 안에서는 최근 올린 순**(`created_at` 내림차순). 순서가 완전히 정해지도록 마지막 기준(예: id)을 둔다
4. **목록 행 필드 (사람 결정 2026-12-16 — 시안대로)**: 행마다 id · 제목 · 예배일 · 절기 · 작성자 닉네임(탈퇴했으면 null) · **곡 수** · **앞 3곡 제목**(순서대로, 3곡 미만이면 있는 만큼) · **내 글 여부**(작성자 = 요청한 계정, 탈퇴 작성자면 false) · 올린 시각. 상세처럼 전 곡 목록을 다 싣지는 않는다
5. **절기별 개수**: 같은 응답(또는 설계가 정한 호출)에서 **그 달의** 전체 개수와 절기 4개 각각의 개수를 준다. 이 개수는 절기 필터와 무관하다(칩 하나를 눌러도 다른 칩 숫자는 그대로 — 시안). 0 인 절기도 0 으로 온다
6. **글 있는 달**: 고른 **연도** 안에서 게시글이 1개 이상 있는 달 목록을 준다(피커의 흐린 달). 이 역시 절기 필터와 무관하다
7. **응답에 교회 · 팀 · 파일이 없다** — `ContiPostResponse` 와 같은 규칙(`schemas/board.py:31` docstring). `church_id` · `team_id` · 교회 이름 · 파일 URL · 작성자 id · 이메일 0개
8. 라우트 분류: `backend/tests/test_leader_only.py` 의 `SIGNED_IN_ONLY_BOARD_ROUTES` 와 `test_church_isolation.NON_DATA_ROUTES` 에 8.2 · 8.2b 와 같은 방식으로 넣는다
9. 로직은 `services/board.py` 에, 라우터는 파싱 · 응답만(`routes/board.py` 관례). 입력 검증은 Pydantic/FastAPI `Query` 로 — 수동 if 검사로 대신하지 않는다
10. 커밋된 테스트: 달 경계(그 달 1일 · 말일 포함, 앞뒤 달 제외 — 12월 → 이듬해 1월 포함) · 절기 필터 · 정렬(같은 예배일 두 글) · 앞 3곡과 곡 수(0곡 · 2곡 · 5곡) · 내 글 여부(내 글 · 남의 글 · 탈퇴 작성자) · 절기별 개수가 필터와 무관 · 글 있는 달 · 422(연 · 월 없음, 월 13, 잘못된 절기) · 401 · 응답 키에 요구 7 의 필드가 없음 · 팀 없는 계정 200

사실 (2026-12-16 런처 세션 코드 확인):
- 테이블: `conti_posts`(`id` · `author_id` SET NULL · `title` · `worship_date` · `season` CHECK 4값 · `created_at`) · `conti_post_songs`(`post_id` CASCADE · `order_no` · `title`, `(post_id, order_no)` 유니크) — `models.py:352-407`
- 인덱스 `ix_conti_posts_worship_date` · `ix_conti_posts_season_worship_date` 가 이미 있다(`models.py:366-367`) — 이번 과제는 **스키마 변경 없음**을 기본으로 한다
- 상세 응답 스키마 `ContiPostResponse` · `ContiPostSongItem`(`schemas/board.py:26-42`) · 서비스 `get_conti_post` · `conti_post_response`(`services/board.py:50-60`)
- 운영 게시글은 0개다(8.6 전, 마이그레이션 `e8b4d2f6a1c9` 도 운영 미적용) — 한 달 글 수 상한 · 페이지네이션 필요 여부는 미측정. 필요하다고 보면 설계가 근거와 함께 적는다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 프론트 게시판 화면(8.4) · 신고 · 숨김(8.5) · 좋아요(2단계) · 가져오기(M9) · 내 글 모아보기(M10 10.1)
- 팀원 · 팀 없는 계정의 게시판 열람 범위 재논의 — 8.2 의 상세와 같이 "로그인만" 으로 간다
- 스키마 변경 · Flutter 앱 · `GET /scores`
- 절기 외 특별 주일 태그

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