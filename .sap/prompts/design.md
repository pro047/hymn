### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M5 5.7b — 업로드 크기 상한 (2026-12-09, 사람 결정 — `.claude/plan-community.md` 7-2 M5 5.7 · L3)

배경: 업로드는 presigned PUT 이고 서명에 Bucket · Key 만 들어간다(`backend/src/app/utils/s3.py:36-44` · 주석 `:124`). 그래서 S3 가 크기를 거부하지 않는다. 5.7a(`626ba1f`)로 URL 발급 **횟수**에는 상한이 생겼고, 이 과제는 파일 하나의 **크기**에 상한을 건다.

방식 (사람 결정 2026-12-09):
- **(나) presigned PUT 에 Content-Length 를 서명한다** — 클라이언트가 발급 요청에 파일 크기를 보내고, 서버가 상한을 넘으면 거부하고, 넘지 않으면 그 크기를 서명에 넣어 URL 을 돌려준다. 다른 크기로 PUT 하면 서명이 어긋나 S3 가 거부해야 한다
- **전환 조건**: 설계 단계에서 실측해(아래 요구 1) 서명된 URL 에 다른 크기로 PUT 했을 때 **거부되지 않으면** (나)를 버리고 **(가) presigned POST + `content-length-range` 정책**으로 간다. 그 경우 응답 모양(`upload_url` → `url` + `fields`)과 프론트 업로드 3곳이 바뀐다 — 설계에 실측 출력을 근거로 적는다

요구 (번호가 검증 기준이 된다):
1. **설계 첫 단계 실측**: dev MinIO(`hymn-minio-1`, :9000)에 boto3 `generate_presigned_url("put_object", Params={..., "ContentLength": n})` 로 서명한 URL 에 ① 같은 크기 ② 더 큰 크기 ③ 더 작은 크기로 PUT 해 상태 코드를 적는다. URL 의 `X-Amz-SignedHeaders` 에 `content-length` 가 들어가는지도 적는다. 이 결과로 (나) · (가)를 확정한다
2. 업로드 URL 을 발급하는 4개 라우트(`POST /songs` · `POST /songs/{id}/file` · `POST /scores/{id}/file` · `POST /scores/{id}/edited-file`)가 모두 크기 상한을 강제한다. 무팀 · `/teams/{team_id}` 두 경로 모두
3. 상한은 기존 `MAX_OBJECT_BYTES`(20MB, `s3.py:130` — 근거 주석: 운영 최대 악보 1.20MB · 중앙값 137KB)를 그대로 쓴다. 값을 둘로 나누지 않는다 — PDF 생성이 읽을 수 있는 크기와 올릴 수 있는 크기가 같아야 올린 악보가 PDF 에서 빠지지 않는다
4. 크기는 **필수**다 — 생략하면 거부한다(생략을 허용하면 상한이 없는 것과 같다). 0 이하 · 상한 초과도 거부한다. 거부 응답은 기존 오류 모양(`detail`)이고 프론트가 **한국어 문구**를 보인다
5. 프론트 3곳이 실제 파일 크기를 보낸다 — `frontend/src/features/score/hooks/use-scores.js:91`(새 곡) · `:131`(`uploadReplacementFile`) · `frontend/src/features/conti/hooks/use-score-edit.js:105`(편집 저장 — 지금 본문이 없다. `dataUrlToBlob(dataUrl)` 의 크기를 보낸다). 20MB 를 넘는 파일을 고르면 사용자가 한국어 문구를 본다
6. 커밋된 테스트: (a) 4개 라우트 × (정상 · 생략 · 0 · 상한 초과) 응답 (b) **발급된 URL 의 `X-Amz-SignedHeaders` 에 `content-length` 가 있다**(로컬 계산이라 CI 에서 돈다 — CI 에는 MinIO 가 없다, `.github/workflows/ci.yml:17-26` services 는 postgres 뿐) (c) 프론트 3곳이 `size` 를 보내는지 · 거부 문구가 보이는지
7. 기존 테스트의 발급 요청 본문에 `size` 를 더하는 것은 입력 변경이라 허용한다(`test_song_edit.py` · `test_song_library.py` · `test_score_edit.py` · `test_score_file_replace.py` 등). 응답 기대값을 바꾸면 근거를 적는다
8. 새 라우트를 만들지 않는다 — `test_leader_only.py` 분류 · 5.7a 의 횟수 제한(`test_song_score_rate_limit.py`)은 그대로 통과해야 한다
9. **[사람 확인 필요]** dev 에서 Playwright 로 ① 새 곡 업로드 ② 기존 곡 파일 교체 ③ 편집기 저장이 성공하고 ④ 20MB 초과 파일이 한국어 문구로 거부되는지 — 파이프라인 밖에서 한다

사실 (설계가 다시 재지 않아도 되는 것 — 2026-12-09 런처 세션 코드 확인):
- 발급 요청 스키마: `SongUploadRequest`(`schemas/song.py:33`) · `ScoreFileUploadRequest`(`schemas/score.py:43`, 두 `/file` 라우트 공용) · `edited-file` 은 본문 없음(`routes/score.py:254-276`)
- 프론트의 S3 PUT 은 `fetch(url, {method: "PUT", body})` — Content-Length 는 브라우저가 실제 body 크기로 붙인다
- Flutter 앱(`hymn_app/lib`)에 `upload` · `presign` 0건(실측) — 앱은 업로드하지 않는다
- 테스트는 S3 를 부르지 않는다 — presign 은 로컬 SigV4 계산(`s3.py:15-19` 주석)이고 `backend/tests` 에 MinIO 참조 0건(실측)
- 배포 창: 프론트 · 백엔드는 함께 배포되지만 **열려 있던 옛 번들은 `size` 를 안 보내 새로고침 전까지 업로드가 거부된다** — 받아들인다(요구 4)

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 운영 S3 에서의 거부 실측 — 배포 뒤 사람이 한다(MinIO 와 S3 가 다를 수 있다 — 설계는 [사실] 로 남긴다)
- 이미 올라간 객체의 크기 점검 · 정리 · 파일 형식(MIME) 검증
- 횟수 제한 값 변경(5.7a) · 반송 감지 · SES · 이메일 확인(F-3b) · 삭제 절차(5.8)
- Flutter 앱 · 새 패키지 추가

알려진 flaky: `frontend/src/pages/conti-page-edit.test.jsx:652` "상자를 나중에 재도 악보가 상자를 채워야 한다" — 머신 부하가 높을 때만 실패하고 그 파일만 다시 돌리면 통과한다. 이 과제의 회귀로 판정하지 않는다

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
