### 이번 과제 — (각색: 매 과제마다 여기를 바꾼다)

#### F-3a 가입 핵심 — 계정 먼저 · 교회 고르기 · 팀 만들기 (2026-12-04, 사람 결정 — PRD `docs/prd/f-3-signup.md` §9-0)

배경: 지금 가입은 폼 하나에 교회 이름 · 주소 · 전화번호까지 받고, 교회 이름이 교회의 신원이다
(`churches.name` UNIQUE, `backend/src/app/models.py` Church). 같은 이름의 다른 교회는 자기 교회를 못 만든다.
F-3 을 3a(이것) · 3b(이메일 확인) · 3c(초대 링크 · 첫 사용 안내 · 약관)로 쪼갰다. 정본: PRD US-1 · US-3 · US-4 · FR-1~3 · FR-9 · FR-10 + §9-0 결정, 화면은 `.claude/screens-and-flows.md` W05 · W06 · W07 · W08 · 흐름 B(§3).

요구 (번호가 검증 기준이 된다):
1. `POST /auth/signup` 은 이름 · 이메일 · 비밀번호 · **닉네임** · 약관 동의만 받고 **계정만** 만든다 — 교회 · 팀 · membership 을 만들지 않는다. 교회 이름 · 주소 · 전화번호 · 초대 코드 필드는 받지 않는다
2. 닉네임 규칙: 2~12자 · 한글 · 영문 · 숫자 · 밑줄만 · 공백 금지 · **대소문자를 무시하고 중복 금지**(DB 제약으로 보장 — 앱 if 검사만으로 두지 않는다). 중복이면 가입이 거부되고 프론트는 그 이유를 닉네임 칸 옆에 보인다. 기존 계정(운영 1명)은 닉네임이 없어도 그대로 로그인 · 사용한다(nullable)
3. `GET /auth/check-church` 를 없앤다(404). 프론트의 호출처(`frontend/src/lib/church-check.ts` 등)도 함께 없앤다
4. **팀 없는 계정도 로그인할 수 있고 W08 "팀 시작" 화면으로 간다** — [팀 만들기] · [초대 코드로 합류](기존 `POST /teams/join`). ★ 지금 토큰은 `team_id` 클레임이 없으면 거부된다(`deps.py:85-87` · `routes/auth.py` `/me` 의 `not claims.get("team_id")` → 401). 팀 없는 계정의 토큰 · `/me` 응답을 설계할 것
5. 교회 검색 중계 API — 백엔드가 카카오 로컬 키워드 검색을 대신 부르고 장소 id · URL · 이름 · 주소를 **화면 표시용으로만** 돌려준다(저장 안 함). 키는 환경 변수(예: `KAKAO_REST_API_KEY`)로만, 브라우저에 노출 금지(FR-10). 키가 없거나 카카오 호출이 실패하면 5xx 대신 "검색을 쓸 수 없다" 는 정해진 응답을 주고 프론트는 직접 입력을 안내한다. 라우트별 횟수 제한(`rate_limit.py` 방식). **테스트는 카카오를 부르지 않는다**(가짜 응답 주입)
   - **교회만 보인다**: `category_name` 을 `" > "` 로 나눈 단계에 `종교` · `기독교` · `교회` 가 모두 있는 문서만 돌려준다(아래 실측 — 교회는 `문화,예술 > 종교 > 기독교 > 교회`, 같은 주소의 `사회,공공기관 > 단체,협회 > 사회복지시설` 은 빠져야 한다). `category_group_code` 로는 거를 수 없다(교회 코드 없음 · 실측 전부 빈 문자열)
6. 팀 만들기 API — 입력: 교회(카카오 장소 id + URL **또는** 직접 입력 이름 + 주소) · **교회 이름(사용자가 직접 입력)** · 팀 이름. 만든 사람이 그 팀의 `leader`. 응답 뒤 프론트는 그 팀 콘티(`/teams/:팀/conti/:이번주`)로 가고, **다시 로그인하지 않아도** 팀 라우트가 동작한다
7. **카카오 장소 데이터는 장소 id · URL 만 DB 에 저장한다**(카카오 정책 — PRD §9-0). 장소명 · 주소를 저장하지 않고, **W07 의 교회 이름 칸을 검색 결과로 미리 채우지 않는다**(미리 채운 값을 사용자가 확인해도 저장 불가). 교회 이름은 **팀 쪽에** 저장하고, 화면 · 응답의 교회 이름은 그 값을 쓴다
8. 같은 카카오 장소 id 를 고른 두 팀은 `churches` 한 행을 가리킨다(장소 id UNIQUE, 동시 요청에도 한 행). 이름이 같고 장소가 다른 교회는 다른 행. `churches.name` UNIQUE 를 푼다
9. 직접 입력 교회(장소 id 없음)는 미검증으로 저장하고 `name_key`(NFC → 공백 제거 → 소문자, `services/song.py` `normalize_title` 과 같은 규칙)를 남긴다 — 중복은 허용, 키는 나중 백오피스 합치기 후보용(유니크 아님)
10. 이미 팀이 있는 계정도 팀을 하나 더 만들 수 있다 — 입구는 계정 화면(`/account`)의 [팀 만들기] 하나. 교회 고르기에 기존 교회가 기본으로 들어가 있고 [다른 교회]로 바꿀 수 있다(N3-16)
11. **새로 만든 팀은 `is_default` 가 거짓이다.** 무토큰 `GET /scores`(태블릿, `routes/score.py` `default_team_of`)의 응답이 이 과제 전후로 같다 — 테스트로 고정
12. 새 라우트는 전부 `backend/tests/test_leader_only.py` 분류에 넣는다(FR-9) — 분류 안 된 라우트가 있으면 실패하는 기존 장치를 유지
13. 마이그레이션: up/down · 운영 데이터(교회 1 · 팀 1 · 계정 1, `.claude/handoff.md` 머신 상태)의 처리와 rowcount 단언. 우리 교회 행의 장소 id 는 비워 둔다(FR-8 은 키가 생긴 뒤)
14. **기존 테스트 수정 — 사람 승인됨(2026-12-04)**: (a) 가입을 준비 단계로 쓰는 테스트(`backend/tests` 27개 파일 · `grep -rlE 'check-church|check_church|/auth/signup|church_address'`)의 준비 코드를 공용 헬퍼("계정 → 팀 만들기 → 인도자") 하나로 바꾼다 — **검증문(assert)은 바꾸지 않는다** (b) 없어지는 동작(교회 이름으로 가입 · 가입 때 교회 코드로 합류 · `check-church` · 가입 폼의 교회 · 주소 · 전화 칸)을 검증하던 테스트는 삭제하거나 새 동작 테스트로 바꾼다(`test_auth_signup.py` · `test_auth_join_code.py` 의 해당 케이스 · `frontend/src/pages/signup-page.test.tsx` · `frontend/src/lib/validation/auth-schema.test.ts` 등). **(a) · (b) 밖의 기존 테스트는 수정하지 않는다.** 바꾼 테스트 목록을 구현 보고에 적는다
15. 요구 1~12 를 커밋된 테스트로 고정한다(백엔드 + 프론트 페이지 테스트: W05 → W08 → W06 직접 입력 → W07 → 콘티 주소)
16. 색 · 글자는 디자인 토큰만 — 새 파일 포함 `rg "stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]"` 0건. 새 화면 모양은 기존 인증 화면(`login-page.tsx` · `signup-page.tsx`)을 따른다
17. **[사람 확인 필요]** dev 에서 처음 보는 이메일로 가입 → W08 → [목록에 없어요] 직접 입력 → 팀 만들기 → 첫 콘티 화면까지, 라이트 · 다크 캡처 — 파이프라인 밖에서 한다(카카오 키가 없어 검색 경로는 dev 에서 못 본다)


**카카오 실측 (2026-12-05, 사람이 발급한 키로 런처 세션이 호출 — 응답은 저장하지 않았다. 설계 단계는 키가 없으니 다시 재지 말고 이 값을 쓴다)**:
- 엔드포인트 `GET https://dapi.kakao.com/v2/local/search/keyword.json` · 헤더 `Authorization: KakaoAK <REST 키>` · `query` 필수 · `size` 1~15 · `page` 1~45(공식 문서 `developers.kakao.com/docs/ko/local/dev-guide` #search-by-keyword)
- 문서 필드 `id`(숫자 문자열) · `place_name` · `category_name` · `category_group_code` · `road_address_name` · `address_name` · `place_url` — 4개 질의 26건 전부 존재
- `place_url` = `http://place.map.kakao.com/<id>` (끝 슬래시 없음, http). 예: 우리 교회 `23965497`
- 교회 `category_name` = `문화,예술 > 종교 > 기독교 > 교회` (26건 중 25건). 나머지 1건 = `사회,공공기관 > 단체,협회 > 사회복지시설`(작은샘골공동체 — 우리 교회와 같은 주소)
- `category_group_code` = `""` (26건 전부)
- `meta.pageable_count` 최대 45 (`교회` total 63,263 · pageable 45)
- 키가 있어도 앱에서 카카오맵 사용 설정이 꺼져 있으면 `403 NotAuthorizedError "App(...) disabled OPEN_MAP_AND_LOCAL service."` — "검색을 쓸 수 없다" 응답으로 처리할 대상
- 형식이 틀린 키면 `AccessDeniedError "wrong appKey(<키 원문>) format"` — **카카오가 키를 메시지에 되돌려준다. 이 메시지를 로그 · 응답에 그대로 내보내지 않는다**

**이미 사람이 답한 결정 (2026-12-05, 이전 주행 설계 게이트 — 다시 [결정] 으로 묻지 않는다)**:
- 닉네임의 한글은 완성형 음절(가-힣)만, 자모(ㄱ · ㅏ 등) 거부
- 가입 요청에 옛 필드(church · join_code · church_address · phone)가 오면 **422 로 거부**(`extra="forbid"`)
- 팀 없는 계정의 `GET /auth/me` 는 지금처럼 404 CHURCH_MISSING (웹 프론트는 `/auth/me` 를 부르지 않는다 — 팀 없는 계정은 `GET /teams` → `[]` → W08)
- 카카오 검색 결과는 **교회만** 보인다(요구 5 의 필터)
- W08 은 새 주소 대신 `/` 의 빈 상태 자리에 그린다
- 테스트 헬퍼가 만든 팀은 DB 에서 기본 팀(`is_default=True`)으로 표시해 옛 "창립" 상태를 재현한다(무토큰 경로 테스트 유지용 — 제품 코드의 새 팀은 요구 11 대로 거짓)
- "미검증 교회" = `kakao_place_id IS NULL`, 별도 플래그 칸 없음
- 카카오 응답 계약은 위 실측 형태로 고정하고, 실물이 다르면 그 항목이 결과에서 빠져 직접 입력으로 우회되는 것을 받아들인다
- 이미 팀이 있는 사람이 기존 교회로 팀을 만들 때 W07 교회 이름 칸은 그 팀에 전에 직접 입력해 둔 교회 이름으로 미리 채운다(사용자가 쓴 값이라 카카오 정책과 무관)

범위 밖 (이미 결정됨 — BLOCKED 사유로 되돌리지 말 것):
- 이메일 확인(US-2, F-3b) · 초대 링크 `/join/:코드`(US-5) · 첫 사용 안내 W09(US-6) · 약관 · 처리방침 페이지(US-7) — F-3b · 3c
- 역할 바꾸기(인도자 위임) — 사람 결정 2026-12-04 "아직 안 넣어도 된다"
- 기존 계정에게 닉네임을 받는 화면(FR-7 의 닉네임 부분)
- 카카오 키 발급 · 우리 교회 장소 id 채우기(FR-8) · SES · 백오피스 합치기
- `users.phone` · `users.church_id` 등 옛 칸 드롭(F-1b) — 가입에서 받지 않는 것까지만
- Flutter 앱 · 무토큰 `GET /scores` 응답 형태
- 새 패키지 추가 — 런타임 HTTP 클라이언트가 없다(`httpx` 는 `requirements-dev.txt` 에만 있다). 카카오 호출은 표준 라이브러리(`urllib.request`)로 하고 `requirements.txt` 를 바꾸지 않는다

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
