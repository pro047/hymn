### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### M6 6.1 — 구조화 로그 + 500 전역 핸들러 (2026-12-12, 사람 결정 — `.claude/plan-community.md` M6 6.1)

배경: 커뮤니티화 M6(관측 심화)의 첫 단계. 지금은 요청 단위 로그가 없고, 처리 안 된 예외가 무엇을 남기는지도 정해져 있지 않다. 로그 **수집 위치**(CloudWatch Logs vs EC2)와 **에러 추적 도구**는 6.2 에서 사람이 따로 정한다 — 이번 과제는 어느 쪽을 골라도 그대로 쓰이도록 **컨테이너 stdout 에 JSON 한 줄**을 찍는 데까지다.

요구 (번호가 검증 기준이 된다):
1. **요청 1건 = 로그 1줄**: 백엔드가 받은 HTTP 요청마다 응답이 끝난 뒤 정확히 1줄을 stdout 에 쓴다. 한 줄은 `json.loads` 로 파싱되는 JSON 객체다
2. 필드(이름은 설계가 정하고 고정한다): **요청 id · 메서드 · 경로 · 상태 코드 · 지연(ms) · 교회 id**. 교회 id 는 인증된 팀 요청이면 그 팀의 교회 id(`deps.py` `Caller.church_id`), 무토큰 · 로그인만 하는 라우트 · 인증 실패면 null(설계가 근거를 적는다)
3. **경로에 쿼리스트링을 넣지 않는다**(토큰 · 검색어 등이 쿼리로 올 수 있다). 요청 본문 · 헤더(`Authorization` · 쿠키) · 비밀번호 · 토큰은 어떤 로그 줄에도 넣지 않는다 — 테스트로 고정한다
4. **요청 id**: 요청마다 새로 만든다(들어온 `X-Request-ID` 를 받아 쓸지는 설계가 정하고 근거를 적는다 — 운영 nginx 는 지금 이 헤더를 붙이지 않는다, `nginx/prod.nginx.conf:30-41`). 응답 헤더 `X-Request-ID` 로 돌려준다. 같은 요청에서 나온 다른 로그 줄(예외 · 기존 `logger.warning`)에도 같은 요청 id 가 붙는다
5. **500 전역 핸들러**: 라우트에서 처리 안 된 예외가 나면 → 응답은 500 JSON(본문에 스택 트레이스 · 예외 메시지 · 내부 경로 · 쿼리문 없음, 요청 id 는 넣어도 된다) · 로그에는 스택 트레이스와 요청 id 가 남는다 · **그 요청의 요청 줄(요구 1)도 상태 500 으로 정확히 1줄** 남는다. Starlette 에서 `Exception` 핸들러는 가장 바깥 미들웨어에서 돌므로 요청 로그 미들웨어가 500 을 못 보는 순서 함정이 있다 — 설계가 순서를 적고 테스트로 고정한다
6. 기존 응답은 바뀌지 않는다: 422(`validation_error_handler`, `main.py:35`) · 429(`rate_limit_handler`) · HTTPException(401 · 403 · 404 · 409) 의 상태 · 본문은 그대로다. **`GET /scores` 응답(앱 공유 계약)은 헤더 `X-Request-ID` 추가 말고는 그대로다**
7. **기존 로그가 계속 나온다**: 지금은 아무도 logging 을 설정하지 않아 루트가 WARNING 이고, 그래서 일부러 WARNING 으로 찍는 줄들이 있다(`utils/email.py:72-80` · `services/token_sweep.py:126-138` · `main.py` readiness · `rate_limit.py`). 로깅 설정을 새로 해도 이 줄들이 컨테이너 로그에 계속 나와야 한다. JSON 으로 바꿀지, 어떤 레벨에서 끊을지는 설계가 정한다
8. **uvicorn access log 와 중복**: 운영 CMD 는 `uvicorn app.main:app …`(`backend/Dockerfile:21`)라 uvicorn 의 access log 가 이미 요청마다 한 줄을 쓴다. 둘 다 남길지, 끌지(`--no-access-log` 등)는 설계가 정하고 근거를 적는다(끄면 Dockerfile 이 바뀐다 — dev 단계 `:42` 도 같이 볼 것)
9. 헬스 체크(`/health` 는 배포 스크립트가, `/health/ready` 는 UptimeRobot 이 주기적으로 부른다)를 로그에 남길지는 설계가 정한다. 근거에 하루 몇 줄인지 산수를 넣는다
10. **새 패키지 없이** 표준 라이브러리(`logging` · `json` · `contextvars` 등)로 한다 — 패키지 선택은 6.2 의 사람 결정이다
11. 커밋된 테스트: 요구 1~7 (줄 수 · 필드 · 쿼리 제외 · 비밀 제외 · 요청 id 헤더 · 500 경로 · 기존 422/429/401 불변 · 기존 WARNING 줄 출력). 로그 출력은 `caplog` 또는 stdout 캡처로 단언하고, 어느 쪽을 쓰든 **운영에서 실제로 stdout 에 나가는 경로**를 단언해야 한다(핸들러를 우회하는 테스트는 운영 출력을 증명하지 못한다)
12. **[사람 확인 필요]** 배포 뒤 운영 `docker logs` 에서 요청 줄 1개(무토큰 `GET /api/scores` 등)를 실측한다 — 파이프라인 밖, 릴리스 뒤에 한다

사실 (2026-12-12 런처 세션 코드 확인):
- `main.py`: 예외 핸들러 = `RateLimitExceeded` · `RequestValidationError` 둘뿐 · 미들웨어 = `CORSMiddleware` 하나 · logging 설정 코드 없음
- `deps.py:94-127` `get_current_caller` 가 `Caller(team_id, church_id)` 를 만든다 — 미들웨어는 의존성 결과를 직접 못 보므로 교회 id 를 어떻게 넘길지(`request.state` · contextvar 등)는 설계가 정한다
- 운영: nginx → 백엔드 컨테이너, 로그는 json-file 드라이버 10MB×3(`fdde0f2`), 배포마다 컨테이너를 새로 만들어 이전 로그가 사라진다(보존은 6.2)
- 스키마 변경 없음 · 프론트 변경 없음(추정)

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 로그 수집 위치 · 보존 · CloudWatch · 에러 추적 도구(Sentry 등) · 알림 — 6.2 · 6.3, 사람 결정
- 새 패키지(structlog · python-json-logger 등) 추가
- nginx 설정 변경 · 프론트 · Flutter 앱 · 테라폼
- 기존 `logger.*` 호출부를 전부 구조화 필드로 고쳐 쓰는 것(요구 4 의 요청 id 부착 말고는)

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