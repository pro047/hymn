### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M10 10.3 — 프론트 마이페이지 재구성 (2026-12-19, 사람 결정)

배경: M10 10.1 내 글 목록 `GET /conti-posts/mine`(`bde2d0c`) · 10.2 내리기 `DELETE /conti-posts/{post_id}` 204(`6612d28`)가 develop 에 있다(미릴리스). 이번 과제는 그 두 API 위에 마이페이지 `/account` 를 사람이 승인한 시안대로 다시 짜는 **프론트 과제**다 — 백엔드는 바꾸지 않는다. 시안(사람 y 2026-12-18, `c13ec7c`) = `docs/screens/style-linear.html` 의 `W17·W18 마이페이지 — 계정 탭`(`:442`) · `— 내 글 8개`(`:481`) · `— 내 글 0개`(`:505`) · `— 내리기 확인`(`:529`) 4개 섹션과 CSS `:209` 이하. 10.0 결정(사람): 탭 [계정 | 내 글] · 내 정보 카드는 이메일만 · 내 팀 행마다 교회 이름까지(주소 · 카카오 링크 없음).

요구 (번호가 검증 기준이 된다):
1. **탭**: `/account` 상단에 탭 [계정 | 내 글]. 기본은 계정. 내 글 탭 이름 옆에 글 수(시안 `내 글 8`). 탭은 `role="tablist"` · 선택된 탭 표시(시안 `.tab.on`)
2. **계정 탭 — 시안 순서대로**: 내 정보(이메일) → 닉네임(기존 `NicknameSection`) → 내 팀(기존 `MyTeamsSection`, 이미 교회 이름을 그린다 — `my-teams-section.tsx:72`) → 비밀번호 변경(기존 폼) → 탈퇴(기존 `WithdrawSection`). 기존 섹션의 동작 · 테스트는 그대로 통과해야 한다
3. **내 정보 — 이메일**: 로그인한 계정의 이메일을 보여 준다. 얻는 경로는 결정 필요 13
4. **내 글 탭 — 목록**: `GET /conti-posts/mine` 의 `posts` 를 **서버가 준 순서 그대로** 그린다(서버가 예배일 최신순 — 프론트에서 다시 정렬하지 않는다). 제목 줄 "게시한 콘티 N · 예배일 최신순". 행 = 절기 점(`seasonDotClass`) · 제목 · 앞 곡 제목(`songsPreview`) · 곡 수(`songCountLabel`) · 예배일 "YYYY년 M월 D일"(`worshipDateLabel`) · [내리기] 버튼. 작성자 칸은 없다(전부 내 글). 기존 `lib/board.ts` 함수를 재사용한다
5. **내 글 0개**: "올린 콘티 없음" + 게시판(`/board`)으로 가는 "게시판에 콘티 올리기" 링크(시안 `:505`)
6. **목록 불러오기 실패 · 불러오는 중**: 실패하면 메시지를 보여 주고 빈 목록(요구 5)으로 오인되게 그리지 않는다. 글 수도 실패 때 0 으로 표시하지 않는다
7. **내리기 확인창**: [내리기] → 대화상자 제목 "글 내리기" · 본문 "‘{제목}’을 게시판에서 내립니다." · [취소] [내리기](위험 색, 시안 `.btn.dngf`). Esc · 바깥 클릭 · [취소]는 닫는다 — 단 요청 중에는 닫히지 않는다(`report-post-dialog.jsx` 와 같은 규칙: 바깥 클릭은 누름도 바깥에서 시작해야 함)
8. **내리기 성공(204)**: 대화상자가 닫히고 그 행이 목록에서 빠지며 글 수(탭 · 제목 줄)가 1 줄어든다. 마지막 1개를 내리면 요구 5 상태가 된다
9. **내리기 실패 — 404**: 서버는 남의 글 · 숨겨진 글 · 이미 내린 글 · 없는 글에 같은 404 `게시글을 찾을 수 없습니다.` 를 준다(10.2 결정). 화면 처리는 결정 필요 14. **이 경우를 고정하는 커밋된 테스트가 반드시 있어야 한다**(사람이 정한 완료 조건)
10. **내리기 실패 — 그 밖(네트워크 · 5xx · 401)**: 대화상자에 메시지를 보여 주고 행은 남긴다. 401 은 기존 `apiFetch` 의 세션 처리 그대로
11. **API 클라이언트**: `api/board.ts` 에 내 글 목록 · 내리기 함수, `api/paths.ts` 에 경로(기존 `contiPost(postId)` `:81` 재사용 가능 여부는 설계가 본다). 응답 파싱은 기존 `toBoardListItem` 류 재사용 · 실패는 기존 `readApiError` · `NETWORK_FAILED` 관례
12. 커밋된 테스트(vitest + Testing Library): 탭 전환 · 글 수 · 계정 탭 섹션 순서 · 이메일 · 목록 순서 그대로 · 0개 · 목록 실패 · 확인창 열기/취소/Esc/요청 중 안 닫힘 · 내리기 성공 뒤 행 · 글 수 · 마지막 1개 · **404** · 네트워크 실패 · API 클라이언트(경로 · 메서드 · 파싱)

결정 필요 (설계가 `[결정]` 으로 올린다 — 런처가 정하지 않았다):
13. **이메일을 어디서 얻는가** — 지금 프론트는 이메일을 어디에도 들고 있지 않다(`lib/auth-storage.ts` 는 토큰만 · `API_PATHS.authMe` `paths.ts:45` 는 정의만 있고 쓰는 곳 0, grep 실측). (a) `GET /auth/me`(응답 `user.email` — `schemas/auth.py:259-267`, 레이트 제한 `ME_LIMIT` 60/minute `rate_limit.py:124`) — 백엔드 변경 없음 (b) 그 밖의 안 — 백엔드를 바꾸면 이 과제 범위(프론트만)를 넘으니 근거를 적는다
14. **404 를 받았을 때 화면** — (a) 행을 목록에서 빼고 글 수를 줄인다(서버 기준 이미 보이지 않는 글) (b) 행을 남기고 메시지만 (c) 목록을 다시 불러온다. 어느 쪽이든 사용자에게 무엇을 보여 주는지(문구)를 적는다
15. **탭 상태를 URL 에 남기는가** — (a) 남기지 않음(새로고침하면 계정 탭) (b) 쿼리 · 경로(예: `/account?tab=posts`). 게시판에서 "내 글" 로 바로 오는 링크가 지금은 없다(grep 으로 확인할 것)
16. **내 글 행을 누르면** — 시안에는 동작 표시가 없다. (a) 아무 동작 없음 (b) 게시판 상세로 이동. 고른 근거를 적는다

사실 (2026-12-19 런처 세션 코드 확인):
- `/account` = `ProtectedAccountPage`(`App.jsx:73` · `:122`) → `<AccountPage nicknameSection={<NicknameSection />} teamsSection={<MyTeamsSection />} />`(`App.jsx:54`). `AccountPage`(`pages/account-page.tsx`, 208줄)는 슬롯 두 개 + 비밀번호 폼 카드 + `WithdrawSection`(`:204`)을 한 열로 쌓는다. 테스트 `pages/account-page.test.tsx`(288줄) · `features/account/*.test.tsx`
- `components/ui/` 에 탭 컴포넌트가 없다(alert · badge · button · calendar · card · input · label · popover · separator). 대화상자는 각 기능이 `createPortal` 로 직접 그린다(`report-post-dialog.jsx`)
- 게시판 목록 행: `features/board/components/post-list.jsx` · 표시 함수 `lib/board.ts`(`seasonDotClass` `:19` · `worshipDateLabel` `:74` · `songsPreview` `:78` · `songCountLabel` `:82`)
- `GET /conti-posts/mine` 응답 `{"posts": [ContiPostListItem]}`(`schemas/board.py:60-78` — `id` · `title` · `worship_date` · `season` · `author_nickname` · `song_count` · `first_song_titles` · `is_mine` · `created_at`). 숨겨진 내 글 · 내린 글은 서버가 이미 뺀다
- `DELETE /conti-posts/{post_id}` 204(`routes/board.py:220`) · 404 본문 `게시글을 찾을 수 없습니다.`
- 게시판 라우트 `/board`(`App.jsx:127`)
- 확인용 실물: 운영에는 두 API 가 없다(운영 head `a9d3e7c1b5f2`) — 파이프라인 검증은 vitest 로 끝나고, 화면 캡처는 완주 뒤 런처 세션이 따로 한다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 백엔드 · 스키마 · 마이그레이션 변경(10.1 · 10.2 로 끝남) · 배포(10.4)
- 내린 글 되살리기 · 신고로 숨겨진 글을 작성자에게 보여 주기(10.1 결정) · 게시글 수정
- 팀 [나가기] · 교회 주소 · 카카오 링크(10.0 결정) · 댓글(2단계)
- 콘티 화면(W10)을 11-29 시안 쪽으로 되돌리기(별건, 나중에)
- Flutter 앱 · `GET /scores`
- 새 의존성(탭 · 대화상자 라이브러리 등) — 기존 패턴으로 만든다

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