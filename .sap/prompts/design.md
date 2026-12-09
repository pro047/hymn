### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M5 5.7a — 곡 · 악보 쓰기 라우트에 횟수 제한 (2026-12-09, 사람 결정 — `.claude/plan-community.md` 7-2 M5 5.7 · G11)

배경: 인증 · 팀 · 콘티 라우트는 `backend/src/app/rate_limit.py` 의 상수 + `@limiter.limit(...)` 로 횟수 제한이 걸려 있지만, `routes/song.py` · `routes/score.py` 의 쓰기 라우트에는 하나도 없다(`rg limiter` 0줄). 그중 4개는 요청 1번에 S3 업로드 URL 1장을 발급하고, 업로드 크기 상한(5.7b)이 아직 없어(`utils/s3.py:124` 주석) 지금은 횟수가 저장 용량의 유일한 상한이다.

요구 (번호가 검증 기준이 된다):
1. 아래 **쓰기 라우트 11개 전부**에 `@limiter.limit(...)` 를 건다. 경로는 무팀 경로와 `/teams/{team_id}` 접두 경로(`main.py:77-78`) 둘 다로 노출되므로 **두 경로 모두** 제한을 받아야 한다
   - 업로드 URL 발급 4개: `POST /songs` · `POST /songs/{id}/file` · `POST /scores/{id}/file` · `POST /scores/{id}/edited-file`
   - 그 밖의 쓰기 7개: `PATCH /songs/{id}` · `DELETE /songs/{id}` · `POST /songs/{id}/usages` · `PUT /scores/{id}/edit` · `DELETE /scores/{id}/edit` · `PATCH /scores/{id}` · `DELETE /scores/{id}`
2. 값은 `rate_limit.py` 의 상수로 두고, **상수마다 아래 실측을 근거로 한 주석**을 단다(기존 상수들의 주석 방식). 제안값: 업로드 URL 발급 = `20/minute` · 그 밖의 쓰기 = `30/minute`(`CONTI_ORDER_LIMIT` 과 같은 천장). 실측 최대(분당 3~4)의 5배 이상이다. 다른 값을 쓰면 설계에 근거를 적는다
3. 키는 기존 `client_ip` 그대로 — 새 키 함수를 만들지 않는다
4. 라우트마다 "한도 + 1 번째 요청 → 429" 테스트를 커밋한다(기존 방식: `backend/tests/test_auth_rate_limit.py` · `test_team_create.py:560`, 리셋은 `conftest.py:102` `limiter.reset()`). 두 경로(무팀 · 팀 접두)가 **같은 버킷을 쓰는지, 따로 쓰는지** 를 테스트로 고정하고 설계에 어느 쪽인지 적는다
5. 한도 안의 요청은 지금과 같은 응답을 돌려준다(기존 song · score 테스트가 그대로 통과 — 테스트가 한 함수에서 같은 라우트를 한도 넘게 부르면 그 테스트만 고친다. 기대값을 바꾸면 근거를 적는다)
6. 새 라우트를 만들지 않는다 — `backend/tests/test_leader_only.py` 분류는 바뀌지 않아야 한다

사실 (설계가 다시 재지 않아도 되는 것 — 2026-12-09 런처 세션 실측, 운영 SSM 읽기 전용, 출력 `.claude/ops/measure-upload-rate-out.txt` · gitignore):
- **운영 nginx 로그(2026-11-26 ~ 12-09, 15파일)**: 대상 쓰기 라우트 중 나타난 것은 `POST /songs/{id}/usages` 10건뿐 · IP 하나의 분당 최대 1 · 시간당 최대 5. 이 기간엔 업로드가 없어 **업로드 라우트의 로그 기반 최대는 미측정** · 파싱 못 한 줄 213개(내용 미확인)
- **운영 DB(head `c3f5a9e1d7b2`)**: `songs` 93행 — 팀 하나가 60초 안에 만든 최대 **3** · 1시간 **5** · 하루 5. `scores`(사용 행) 225행 — 60초 **4** · 1시간 **5** · 하루 5. 생성 뒤 수정된 행 songs 2 · scores 6
- 읽기 라우트(참고, 이번 범위 밖): `GET /scores` IP 하나 분당 최대 6 · `GET /songs` 2
- 쓰기 라우트는 전부 인도자 전용이다(M2 · `test_leader_only.py`) — 교회 NAT 뒤 태블릿(공인 IP 하나)은 쓰기를 부르지 않는다

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- **읽기 라우트(`GET /scores` · `GET /songs` · `GET /scores/{id}` · `GET /scores/{id}/edit`)** — 우리 교회 태블릿이 토큰 없이 NAT 뒤 공인 IP 하나로 `GET /scores` 를 부른다(M4). IP 키 제한이 주일 아침에 태블릿들을 함께 거부할 수 있어 뺐다(사람 결정)
- 업로드 크기 상한(5.7b) — presigned PUT → POST 전환이 필요해 별도 과제
- 반송 감지 · SES · 이메일 확인(F-3b) · 삭제 절차 문서(5.8)
- 계정 단위 키(주소 + 계정) — `rate_limit.py` 독스트링의 Known gap 그대로
- 프론트 변경 — 429 는 기존 `detail` 모양(`rate_limit_handler`)이라 `api-error.ts` 가 이미 한국어 문구를 보인다(설계가 확인만)
- 새 패키지 추가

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
