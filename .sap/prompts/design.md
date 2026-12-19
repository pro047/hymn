### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M10 10.3b — 마이페이지 "내리기" 문구를 "삭제"로 (2026-12-19, 사람 결정)

배경: M10 10.3 마이페이지 재구성(`91b247e`, 파이프라인 m10-mypage-web)이 develop 에 있다(미푸시). 실물 확인 뒤 사람이 정했다 — 사용자에게 이 동작은 되돌릴 수 없고 게시판에서 글이 사라지므로 "삭제"와 같다. 그래서 **화면 문구만** "내리기"에서 "삭제"로 바꾼다. 백엔드 동작(행을 지우지 않고 `removed_at` 을 채움, `services/board.py:209`)과 API(`DELETE /conti-posts/{post_id}`)는 그대로다.

요구 (번호가 검증 기준이 된다):
1. **행 버튼**: 내 글 행의 버튼 "내리기" → "삭제" (`features/account/my-posts-panel.tsx:101`)
2. **확인창 제목**: "글 내리기" → "삭제" (`features/account/remove-post-dialog.tsx:75`). 대화상자의 접근성 이름(`aria-labelledby`)도 따라서 "삭제"가 된다
3. **확인창 본문**: "‘{제목}’을 게시판에서 내립니다." → "‘{제목}’을 게시판에서 삭제합니다." (`lib/my-posts.ts:30` `removeConfirmText`). "게시판에서"는 남긴다 — 원본 콘티까지 지워진다는 오해를 막는다(사람 결정)
4. **확인 버튼**: "내리기" → "삭제", 요청 중 "내리는 중…" → "삭제하는 중…" (`remove-post-dialog.tsx:95`). 위험 색 · 비활성 · Esc/바깥 클릭 규칙은 그대로
5. **실패 문구**: `POST_REMOVE_FAILED` "글을 내리지 못했습니다." → "글을 삭제하지 못했습니다." (`api/board.ts:77`)
6. **그대로 둘 것**: 404 안내 "‘{제목}’ 글은 이미 게시판에 없습니다." · 함수 · 훅 · 파일 · 컴포넌트 이름(`removePost` · `RemovePostDialog` 등) · API 경로 · 동작 전부
7. **테스트**: 위 문자열을 단언하는 기존 테스트의 기대값을 새 문구로 맞춘다(동작 단언은 그대로). 테스트 제목 · describe 이름의 "내리기 · 내린 · 내리면"도 "삭제"로 맞춘다. 단언 수는 줄이지 않는다
8. **잔여 0건**: 완료 뒤 `rg -n "내리|내립|내린" frontend/src` 결과가 0건이어야 한다("PDF 내려받기"는 "내려"라 이 검색에 걸리지 않는다 — 건드리지 않는다)

사실 (2026-12-19 런처 세션 rg 실측, develop `91b247e`):
- 바꿀 화면 문자열은 위 5곳뿐이다: `my-posts-panel.tsx:101` · `remove-post-dialog.tsx:75` · `:95` · `lib/my-posts.ts:30` · `api/board.ts:77`
- 단언하는 테스트: `features/account/account-screen.test.tsx` · `my-posts-panel.test.tsx` · `remove-post-dialog.test.tsx` · `lib/my-posts.test.ts` · `api/board.test.ts:971-976`
- 확인용 실물은 완주 뒤 런처 세션이 확인창 라이트 · 다크 캡처로 한다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 백엔드 · 스키마 · API · 동작 변경(soft delete 유지 — 10.2 결정)
- 시안 `docs/screens/style-linear.html` · `.claude/plan-community.md` 문구 — 런처 세션이 따로 고친다
- 삭제 되살리기 · 게시글 수정 · 내부 식별자 이름 바꾸기
- 새 의존성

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