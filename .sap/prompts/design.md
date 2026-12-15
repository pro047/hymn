### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M8 8.1 — 콘티 게시판 스키마 (2026-12-15, 사람 결정 — `.claude/plan-community.md` M8 8.1)

배경: 커뮤니티화 M8(콘티 게시판). 다른 교회 인도자가 자기 팀 콘티의 **곡 제목과 순서만** 공개 게시판에 올리고, 다른 인도자가 그걸 보고 가져간다(가져오기는 M9). 화면 시안은 8.0 에서 승인됨 — `docs/screens/style-linear.html` 의 "W12·W13 게시판" 두 섹션(목록: 연·월 선택 + 절기 칩, 상세: 절기 · 예배일 · 올린 사람 · 곡 순서). 이번 과제는 **스키마(모델 + 마이그레이션 + 왕복 테스트)까지**다. API 는 8.2~8.3.

요구 (번호가 검증 기준이 된다):
1. **게시글** 테이블: 제목(자유 입력, 필수, 길이 상한은 설계가 정한다) · **예배일**(date, 필수 — 목록의 연·월 필터 기준) · 절기(빈칸 허용) · 올린 사람 · 생성 시각
2. **절기 값은 4개뿐**: 부활절 · 맥추감사절 · 추수감사절 · 성탄절 (사람 결정 — 목회자 확인, 그 밖의 주일은 설교 말씀을 따라가므로 절기 없음 = NULL). **저장은 문자열 + CHECK 제약**으로 한다(사람 결정 — Postgres enum 은 값 변경 마이그레이션이 번거롭다). 저장 값(영문 키 등)은 설계가 정하고 고정한다. 제약 밖의 값은 DB 가 거부한다 — 테스트로 고정한다
3. **게시 곡**: 게시글에 딸린 곡 행 — 곡 **제목 사본**과 **순서**. 원본 `songs`·`scores` 로 가는 FK 는 **두지 않는다**(원본을 지우거나 고쳐도 게시글은 그대로). 같은 게시글 안에서 순서는 유일하다(제약으로)
4. **올린 사람과 게시 권한**: 게시는 **인도자만** 한다(사람 결정 — 검사는 8.2 API 에서, `test_leader_only.py` 분류). 스키마에는 그 검사와 이후 M9 가져오기·신고(8.5)가 쓸 수 있도록 올린 사람을 남긴다. user 만 둘지 team(=어느 팀의 인도자로 올렸나)도 둘지, 사용자·팀·교회 삭제 때 게시글이 어떻게 되는지(`ondelete`)는 설계가 정하고 근거를 적는다. 표시 이름은 `users.nickname`(이미 있음)이다
5. **교회 정보를 게시글 테이블에 복사하지 않는다** — 게시판은 교회 이름·악보 파일을 노출하지 않는다(8.2 의 계약). 조회로 교회에 닿는 경로가 생기는 건 괜찮지만, 게시글 행 자체에 교회 이름·악보 파일 키가 들어가면 안 된다
6. 목록 질의를 위한 인덱스: "예배일 연·월 범위 + 절기(선택)로 최신 예배일순" 과 "어느 연·월에 글이 있는가"(시안의 흐린 달). 어떤 인덱스가 필요한지는 설계가 정한다
7. **마이그레이션**: 현재 head `c3f5a9e1d7b2` 위에 새 revision 하나. 새 테이블만 만든다 — **기존 테이블·운영 데이터는 건드리지 않는다**(rowcount 단언은 "기존 행 수 불변" 으로)
8. **커밋된 테스트**: 기존 `backend/tests/test_migration_*.py` 관례대로 전용 DB 에서 up → down → up 왕복 · down 뒤 새 테이블 0개 · 절기 CHECK 거부 · 게시 곡 순서 유일 · 원본 곡 삭제 후에도 게시 곡이 남는다(FK 없음) · 요구 4 의 ondelete 동작

사실 (2026-12-15 런처 세션 코드 확인):
- `users.nickname` 이미 있음: `String(12)`, nullable, `lower(nickname)` 유일 인덱스 (`backend/src/app/models.py:171,177`)
- 인도자 = `memberships.role = 'leader'` (`models.py:145`) · 콘티 = `contis(team_id, week_of)` (`models.py:152-166`)
- 게시판 관련 테이블·라우트 없음 (`backend/src/app/routes/` = auth · church · conti · score · song · team)
- alembic head = `c3f5a9e1d7b2` (`alembic heads` 실측)

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- **좋아요** — 2단계로 미룸(사람 결정). 스키마에 넣지 않는다
- **설교 본문·주제 칸** — 이번엔 넣지 않는다(사람 결정)
- 게시 · 목록 · 필터 API(8.2 · 8.3), 신고·숨김(8.5 — 컬럼도 8.5 에서), 프론트, Flutter 앱, 가져오기(M9)
- `GET /scores` 계약 — 건드리지 않는다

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