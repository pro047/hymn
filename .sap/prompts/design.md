### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### 스타일 M3-3 팀 관리 · 마이페이지 · 낱개 화면을 디자인 토큰으로 (2026-12-01, 사람 결정)

정본: `docs/screens/style-linear.html`(시안 · 토큰 정리 v3) · `frontend/src/index.css`(토큰 정의 — 라이트 `:root` · 다크 `.dark`).
배경: M1(`7a89a49`)이 색 · 글자 토큰과 `components/ui` 9개를, M2(`dbe601f` · `7d02f3e`)가 사이드바 · 다크 전환을,
M3-1(`af862d1`)이 메인 카드 · 콘티(인도자) 7파일을, M3-2(`54b9de0`)가 보관함 · 팀원 콘티 3파일을 끝냈다.
남은 화면 중 팀 관리 · 마이페이지 4파일과 낱개 2파일이 아직 `stone-*` · `bg-white` · `text-[Npx]` 를 직접 써서 **다크에서 흰 판이 섞인다.** 이번 과제는 그 6개뿐이다(M3 의 세 번째 묶음).

대상 파일 6개 (이 밖의 화면 파일은 바꾸지 않는다):
`frontend/src/pages/team-manage-page.tsx`(팀 관리) ·
`frontend/src/pages/account-page.tsx`(마이페이지 · 비밀번호 변경) ·
`frontend/src/features/team/components/my-teams-section.tsx`(마이페이지 내 팀 · 초대 코드로 합류) ·
`frontend/src/components/join-code-display.tsx`(초대 코드 표시) ·
`frontend/src/pages/not-found-page.jsx`(없는 주소) ·
`frontend/src/components/DatePicker.jsx`(날짜 고르기 — 값이 없을 때의 자리표시 글자 1곳)

요구 (번호가 검증 기준이 된다):
1. 대상 6개 파일에서 `rg "stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]"` 0건. 예외가 필요하면 `bg-[#…]` 처럼 **색 값을 직접 적어** 이 grep 에 안 걸리게 하고 DESIGN.md 에 이유를 적는다
2. 바꾸는 규칙은 M1 · M3-1 · M3-2 의 대응을 따른다 — 판 `bg-white`→`bg-panel`(화면 전체 바탕 `min-h-screen … bg-white` 도 `bg-panel` — `conti-page.jsx:72` 와 같다. `bg-bg` 로 바꾸면 라이트에서 회색이 돼 모양이 바뀐다) ·
   옅은 판 `bg-stone-50/100`→`bg-panel-2` · 마우스 올림 `hover:bg-stone-100`→`hover:bg-hover` ·
   테두리 `border-stone-200`→`border-line` · 진한 테두리 `stone-300/400`→`line-2` ·
   글자 `stone-900/950`→`ink` · `stone-600/700/800`→`ink-2` · `stone-500`→`muted` · `stone-300/400`→`faint`(`DatePicker.jsx:15` 자리표시 포함) ·
   오류 글자 `text-red-500/700`→`text-danger` · 오류 상자 `bg-red-50`→`bg-danger-bg` ·
   글자 크기 `text-[11px]` · `text-[12px]`→`text-meta` · `text-[13px]`→`text-body` · `text-[15px]`→`text-title`.
   표에 없는 경우는 DESIGN.md 에 대응을 적고 그대로 쓴다
3. **초대 코드 `join-code-display.tsx:48` 의 `text-[18px]` 는 대응 토큰이 없다.** 글자 크기 18px 은 유지한다(요구 5). 방법(예: Tailwind 기본 `text-lg` 와 그 줄 높이 영향)은 설계가 정하고 DESIGN.md 에 줄 높이가 바뀌는지와 함께 적는다. 새 토큰은 추가하지 않는다
4. Card 의 `className="border-stone-200"` 덮어쓰기는 `border-line` 으로 바꾼다(지우지 않는다 — 요구 5)
5. 동작 · 구조 · 문구 · 크기(간격 · 둥글기 · 그림자 포함)는 바꾸지 않는다 — 색 · 글자 크기 클래스만 바꾼다. 요소의 추가 · 삭제 · 순서 변경 없음.
   단 `text-[11px]`→`text-meta`(12px) 와 `text-[12px]`→`text-meta`(줄 높이 16px 이 붙는다)의 차이는 M3-2 와 같이 받아들인다
6. 기존 테스트는 **수정 없이** 전부 통과한다(테스트 파일은 클래스 이름을 단언하지 않는다 — `rg "stone-|bg-white|text-\[" frontend/src --glob '*.test.*'` 0건, 2026-12-01 실측).
   새 테스트는 필요 없다 — 이 과제의 검증은 요구 1 의 grep(구현 · 검증 단계가 실행)과 요구 7 의 사람 확인이다
7. **[사람 확인 필요]** 팀 관리(초대 코드 · 팀원 목록) · 마이페이지(비밀번호 변경 · 입력 오류 글자 · 내 팀 · 초대 코드 합류 오류) · 없는 주소 · 날짜 고르기(값 없음)를 라이트 · 다크 캡처로 사람이 본다 — 파이프라인 밖에서 한다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 인증 화면(`login-page.tsx` · `signup-page.tsx` · `forgot-password-page.tsx` · `reset-password-page.tsx`) — M3-4. F-3 가입이 `signup-page` 를 다시 건드릴 수 있어 따로 한다
- M3-1 · M3-2 에서 끝난 파일과 `app-shell.jsx` · `team-layout` 등 이미 `stone-` 0건인 파일
- `text-sm` · `text-xs` 같은 Tailwind 기본 글자 크기의 토큰 이전 · 간격 · 둥글기 조정 · `components/ui` · `index.css` 토큰 값 변경 · 새 토큰 추가
- 백엔드 · Flutter 앱 · 새 패키지 · 스키마 변경 · 테스트 파일 수정

알려진 flaky: `frontend/src/pages/conti-page-edit.test.jsx:652` "상자를 나중에 재도 악보가 상자를 채워야 한다"(`expected 620 to be less than or equal to 600`) — 머신 부하가 높을 때만 실패하고 그 파일만 다시 돌리면 통과한다(2026-11-29 실측 2회). 이 과제의 회귀로 판정하지 않는다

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
