### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M8 8.2 — 콘티 게시 API + 닉네임 설정 (2026-12-16, 사람 결정 — `.claude/plan-community.md` M8 8.2)

배경: 8.1 에서 `conti_posts` · `conti_post_songs` 가 생겼다(`models.py` `ContiPost` · `ContiPostSong`, revision `e8b4d2f6a1c9`, 커밋 `ba9eef2`). 이번 과제는 **게시(쓰기) · 상세(읽기) API 와 닉네임 설정 API** 다. 목록 · 절기 · 월 필터는 8.3. 화면 시안: `docs/screens/style-linear.html` "W12·W13 게시판" — 상세는 제목 · 절기 · 예배일 · 올린 사람(닉네임) · 곡 수 · 곡 순서.

요구 (번호가 검증 기준이 된다):
1. **게시**: 인도자가 **자기 팀의 한 주차 콘티**를 지정해 게시한다. 서버가 그 콘티의 곡 **제목을 `order_no` 순서대로** `conti_post_songs` 에 복사한다(사람 결정 — 클라이언트가 곡 목록을 보내지 않는다). 요청 본문: 제목 · 예배일 · 절기(선택, 8.1 의 4개 값 또는 없음) · 콘티 주차. 주차는 기존 콘티 라우트처럼 주일로 정규화한다(`services/song.py` `normalize_week_date`). 곡이 0개인 주차면 거부(상태 코드는 설계가 정한다)
2. **게시는 인도자만**: 팀 범위 라우트(`/teams/{team_id}/…`, `main.py:83` `team_scoped_router` 관례)로 두고, 팀원이면 403 `LEADER_ONLY_DETAIL`. `backend/tests/test_leader_only.py` 에 분류한다(분류 안 하면 `test_every_data_route_should_be_leader_only_or_explicitly_open_to_members` 가 깨진다)
3. **같은 주차 콘티를 여러 번 게시해도 된다**(사람 결정) — 중복 막지 않는다
4. **닉네임이 없는 계정은 게시를 거부한다**(사람 결정, 409 · 메시지는 설계). `users.nickname` 은 nullable 이고(`models.py:178`) 필수가 된 건 `c3f5a9e1d7b2` 이후 가입부터다(`schemas/auth.py:159`) — 그 전 계정(운영 인도자 계정 포함, 추정)은 NULL 일 수 있다
5. **닉네임 설정 API**(사람 결정 — 8.2 에 포함): 로그인한 사용자가 자기 닉네임을 정한다(NULL → 값, 값 → 다른 값). 검증은 가입과 같은 `Nickname` 타입(`schemas/auth.py:143`), 대소문자 무시 중복은 가입과 같은 409 형태(`routes/auth.py:199-204` · `services/auth.py` `NICKNAME_UNIQUE_INDEX`). 팀이 없는 계정도 쓸 수 있어야 한다. 경로 · 메서드는 설계가 정한다. 이 라우트도 leader-only 분류 테스트 체계에 맞춘다
6. **상세 조회**: 게시글 id 로 읽는다. 응답 = id · 제목 · 예배일 · 절기 · 올린 사람 닉네임(작성자 탈퇴로 `author_id` NULL 이면 어떻게 보일지 설계가 정한다) · 곡 목록(순서 · 제목) · 생성 시각. 로그인한 사용자면 누구나(다른 교회 · 팀원 · 팀 없는 계정 포함) 읽는다 — 어느 인증 의존성을 쓸지(`deps.py` `get_signed_in_user` 등) 설계가 근거를 적는다. 게시 응답도 같은 모양이다
7. **교회 정보 0**: 게시 · 상세 응답 어디에도 `church_id` · `team_id` · 교회 이름 · 팀 이름 · 악보 파일 키 · 파일 URL 이 없다 — 테스트로 고정한다(응답 JSON 전체를 훑는 단언)
8. **사본**: 게시 뒤 원본 곡을 지우거나 이름을 바꾸거나 콘티 순서를 바꿔도 게시글의 곡 목록은 그대로다 — 테스트
9. 커밋된 테스트: 요구 1~8 · 다른 팀 콘티 주차로는 게시 못 함(`test_church_isolation.py` 체계에 맞춘다) · 없는 게시글 404

사실 (2026-12-16 런처 세션 코드 확인):
- 팀 범위 라우트 = `/teams/{team_id}` prefix(`main.py:82-83`), `get_current_caller` 가 path 의 team_id 로 멤버십을 찾는다(`deps.py:95-130`) · `require_leader`(`deps.py:143`)
- 콘티 곡 = `scores` 의 `conti_id` · `order_no` · `title`(`models.py:294-308`), 콘티 = `contis(team_id, week_of)`
- 닉네임을 바꾸는 라우트는 지금 없다(`routes/auth.py` 라우트 목록 확인)
- 라우트 분류 테스트: `test_leader_only.py` `LEADER_ONLY` · `MEMBER_ALLOWED` · `test_church_isolation.NON_DATA_ROUTES`

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 목록 · 절기 · 월 필터 · "글 있는 달" API — 8.3
- 게시글 수정 · 삭제, 신고 · 숨김(8.5), 좋아요(2단계), 가져오기(M9), 설교 본문 칸
- 게시글에 `team_id` 를 더하는 스키마 변경 — 8.1 에서 사람이 "뺀다" 로 정했다. **이번 과제는 스키마를 바꾸지 않는다**
- 프론트 · Flutter 앱 · `GET /scores` 계약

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