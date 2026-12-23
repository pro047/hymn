# 롤백 runbook — 이전 릴리스로 되돌리기 (M6 6.6)

dev 실행 1회: 2026-12-15 (Claude). 시각은 모두 UTC. **리포가 공개라 ID·비밀값은 적지 않는다** — 아래 명령이 그때그때 조회한다.
데이터를 되살리는 일(잘못된 쓰기·삭제)은 이 문서가 아니라 [`restore-runbook.md`](restore-runbook.md) 다. 이 문서는 **코드(이미지)를 되돌린다.**

## 0. 어느 경로를 쓰나

릴리스 = `main` 의 커밋 하나. 배포는 그 sha 로 이미지 2개를 ECR `hymn-api` 에 올린다 — backend `<sha>` · frontend `<sha>-frontend` (`.github/workflows/deploy.yml`). 릴리스에는 git 태그 `vX.Y.Z` 가 붙지만(표시용, 2026-12-20부터) **롤백 기준은 git 태그가 아니라 ECR 이미지 태그(sha)다** — 아래 "이전 태그" 는 ECR 이미지 태그다. 태그에서 sha 를 얻으려면 `git rev-list -n1 vX.Y.Z`.

| 질문 (위에서부터) | 예 | 아니오 |
|---|---|---|
| ① 되돌릴 sha 의 이미지가 ECR 에 있나 (1-2) | 다음 질문 | **경로 C** 재빌드 |
| ② 지금과 되돌릴 sha 사이에 마이그레이션이 있나 (1-3) | **경로 B** downgrade → 바꿔 끼우기 | **경로 A** 바꿔 끼우기 |

- 기본은 A. **재빌드(C)는 같은 코드라도 같은 이미지가 아니다** — 백엔드 의존성이 범위로만 고정돼 있어 빌드 때마다 최신을 받는다
- 판단을 기계가 한 번 더 한다: 경로 A 의 첫 단계(옛 이미지로 `alembic upgrade head`)는 경계를 넘으면 `Can't locate revision` 으로 **실패하고 아무것도 바꾸지 않는다**(dev 실측 2-B). 실패하면 B 로 간다

## 1. 사전 조회 (로컬 — 읽기만)

### 1-1. 공통 변수

```bash
R=ap-northeast-2
REPO=hymn-api
INSTANCE=$(aws ec2 describe-instances --region $R \
  --filters Name=tag:Name,Values=hymn-stg-ec2 Name=instance-state-name,Values=running \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)
CUR=$(git rev-parse origin/main)      # 지금 운영 sha (마지막 Deploy 가 success 였다면)
OLD=<되돌릴 main 커밋 sha 40자>       # git log --first-parent --format='%H %s' origin/main
```

### 1-2. 이미지가 ECR 에 있나

```bash
aws ecr describe-images --region $R --repository-name $REPO \
  --image-ids imageTag=$OLD imageTag=$OLD-frontend \
  --query 'imageDetails[].imageTags' --output text
```

- 두 태그가 다 나와야 A·B 가 된다. 하나라도 `ImageNotFoundException` 이면 C
- 2026-12-15 실측: 남은 릴리스는 **6개**(`0b49606` · `5c0ec70` · `242dfbd` · `e9c9905` · `4e00841` · `61dcba2`, 가장 오래된 게 12-11). 수명주기 규칙은 "20개만 남김"(`infra/modules/ecr/main.tf`)인데 목록은 36항목(태그 없는 매니페스트 포함)이라 **규칙이 정확히 어떻게 세는지는 모른다 — 숫자를 믿지 말고 매번 조회할 것**
- 운영 호스트에도 이전 이미지가 남아 있을 수 있지만 배포 때 `image prune --filter until=168h` 가 7일 넘은 것을 지운다 → 호스트 사본에 기대지 말고 ECR 기준으로 판단한다

### 1-3. 마이그레이션 경계를 넘나

```bash
git diff --stat $OLD $CUR -- backend/alembic/versions
```

- 출력 없음 → 경로 A
- 파일이 나오면 → 경로 B. 되돌릴 revision 은 `git show $OLD:backend/alembic/versions` 중 head(아래 2-B 처럼 옛 이미지로 `alembic heads` 를 돌려도 된다)

## 2. 경로

운영 호스트 명령은 SSM `send-command`(`AWS-RunShellScript`)로 보낸다. 형식은 `.claude/ops/run-drill.sh` 와 같다(gitignore — 사람 실행). **`/app/.env.prod` 에는 시크릿(`ENV_FILE`)이 함께 있다 — `cat` 하지 말고 `IMAGE_` 두 줄만 고친다.**

### 2-A. 이미지 바꿔 끼우기 (마이그레이션 없음)

호스트에서 (`REG` · `OLD` 는 보낼 때 값으로 채운다 — `REG` = `<계정>.dkr.ecr.ap-northeast-2.amazonaws.com`):

```bash
set -e
cd /app
C="sudo docker compose --env-file /app/.env.prod -f /app/docker-compose.prod.yml"
aws ecr get-login-password --region ap-northeast-2 | sudo docker login --username AWS --password-stdin $REG
sudo cp /app/.env.prod /app/.env.prod.before-rollback          # 앞으로 되돌릴 때 쓴다
sudo sed -i "s#^IMAGE_BACKEND=.*#IMAGE_BACKEND=$REG/hymn-api:$OLD#; s#^IMAGE_FRONTEND=.*#IMAGE_FRONTEND=$REG/hymn-api:$OLD-frontend#" /app/.env.prod
grep '^IMAGE_' /app/.env.prod                                  # 두 줄만 찍는다
$C pull
$C run --rm backend alembic upgrade head                        # 경계를 넘으면 여기서 실패 → .env.prod.before-rollback 를 되돌려 놓고 2-B
$C up -d
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:8000/health >/dev/null && break; sleep 2; done
curl -fsS http://127.0.0.1:8000/health/ready
```

- 배포 스크립트와 같은 순서다(`pull` → `upgrade head` → `up -d` → `/health` 폴링). 다른 점은 `docker-compose.prod.yml` · nginx 설정을 **덮어쓰지 않는다**는 것 — 호스트에는 `CUR` 의 compose · nginx 가 남는다. 둘 사이에 compose 의 환경 변수가 바뀌었다면 옛 이미지가 그 변수 없이 뜨는지 먼저 `git diff $OLD $CUR -- docker-compose.prod.yml nginx` 로 볼 것
- 공개 주소 확인: `curl -fsS https://www.score-hymn.com/api/health/ready`

### 2-B. 마이그레이션 경계를 넘는다 — downgrade 먼저, 그다음 2-A

1. **잃을 데이터부터 본다.** downgrade 는 새 칸을 지운다. 이 리포의 마이그레이션은 잃을 데이터가 있으면 DDL 전에 `RuntimeError` 로 멈추게 짜여 있다(예: `c3f5a9e1d7b2` — 이름 겹치는 교회 · 닉네임 계정 · 카카오 장소 교회가 하나라도 있으면 거부, dev 실측 2-B). **가드가 거부하면 롤백하지 않는다** — 고쳐서 앞으로 배포하거나, 데이터째 시점을 되돌려야 하면 `restore-runbook.md` 1절(PITR)
2. **downgrade 는 지금(새) 이미지로 한다.** 옛 이미지는 새 revision 파일을 모른다(`Can't locate revision`, dev 실측)
   ```bash
   cd /app && sudo docker compose --env-file /app/.env.prod -f /app/docker-compose.prod.yml \
     run --rm backend alembic downgrade <옛 head revision>
   ```
   - 이 순간부터 2-A 가 끝날 때까지 **새 앱이 옛 스키마를 본다** → 새 칸을 읽는 라우트는 500. dev 에서 이 구간은 6.6초였다(운영은 `pull` 이 더해진다 — 미측정)
   - 걱정되면 그 사이 `sudo docker compose … stop backend` 로 내려 두는 편이 500 보다 낫다(공개 502 · UptimeRobot DOWN 메일이 온다 — 6.5 연습 실측 58초)
3. 2-A 를 그대로 한다. `upgrade head` 는 이제 아무것도 안 한다

### 2-C. ECR 에 이미지가 없다 — 재빌드 (리허설 안 함)

`workflow_dispatch` 는 입력이 없어 sha 를 받지 못한다. 옛 커밋에 태그를 달고 그 ref 로 돌린다:

```bash
git tag rollback/$(date -u +%Y%m%d) $OLD && git push origin rollback/$(date -u +%Y%m%d)
gh workflow run deploy.yml --ref rollback/$(date -u +%Y%m%d)
```

- 돌아가는 `deploy.yml` 은 **그 태그 시점의 파일**이다 — 그 뒤에 넣은 배포 안전장치(마이그레이션 실패 시 멈춤 · `/health` 폴링 · SSM 결과 대기)가 없을 수 있다. `git diff $OLD $CUR -- .github/workflows/deploy.yml` 로 먼저 볼 것
- 의존성이 그날 최신으로 새로 깔린다(0절). 경계를 넘으면 2-B 의 1·2단계를 먼저 한다
- 이 경로는 리포에 태그를 남긴다(공개). 끝나면 지울지 정한다

## 3. 롤백 뒤에 남는 것

- **`main` 은 여전히 나쁜 커밋을 가리킨다.** `main` 에 push 하거나 Deploy 를 다시 돌리면 그대로 다시 나간다 → 고친 커밋을 `develop` → `main`(`--no-ff`)으로 내보내는 게 "앞으로 가기" 의 정식 경로다
- 다음 배포가 `/app/.env.prod` 를 통째로 다시 쓴다(`IMAGE_` 두 줄 + `ENV_FILE`) → 롤백 때 고친 줄은 자연히 사라진다
- 경로 B 를 탔다면 다음 배포의 `upgrade head` 가 마이그레이션을 다시 적용한다(dev 실측 0.8초)

## 4. 앞으로 되돌리기 (롤백을 취소)

- 같은 `CUR` 로 돌아갈 때: 2-A 를 `OLD=$CUR` 로 한 번 더, 또는 `sudo cp /app/.env.prod.before-rollback /app/.env.prod` 뒤 2-A 의 `pull` 부터
- 경로 B 를 탔다면 `upgrade head` 가 새 칸을 다시 만든다 — downgrade 로 지운 데이터는 돌아오지 않는다(가드가 통과했다면 지운 칸에 데이터가 없었다는 뜻 — 가드가 있는 마이그레이션에 한해서)

## 5. dev 실행 기록 (2026-12-15)

운영 배포 단계를 `docker run` 으로 옮겨 dev Postgres(`hymn-db-1`)의 사본 DB `rollback_check`(dev `postgres` 를 `pg_dump`, 사용자 23 · 교회 20 · 팀 20 · 악보 27 · 곡 25)에서 돌렸다. 이미지는 각 커밋의 `backend/` 를 로컬에서 빌드(각 25~26초) — ECR 이미지가 아니다. 끝난 뒤 DB DROP · 컨테이너 · 이미지 삭제.

| 단계 | 결과 | 시간 |
|---|---|---|
| 기준 `61dcba2` 배포 (`a8d2f4c6e1b3 → c3f5a9e1d7b2`) | `/health/ready` ok | — |
| **A** `61dcba2 → 4e00841` (경계 없음) | `upgrade head` 무동작 · ready ok · 행 수 불변 | upgrade 0.8초 · up+폴링 2.9초 |
| A 앞으로 `4e00841 → 61dcba2` | ready ok · 행 수 불변 | 0.8초 · 2.9초 |
| **B-1** 옛 이미지 `56f6794` 로 바로 배포 | `upgrade head` **exit 255** `Can't locate revision identified by 'c3f5a9e1d7b2'` · 돌던 `61dcba2` 는 그대로 ready ok | 0.8초 |
| **B-2** 닉네임 1건을 넣고 downgrade | **exit 1** `새 데이터가 있어 되돌리면 잃는다 — … 닉네임 계정 1개 …` · revision · 행 수 불변 | 0.8초 |
| **B-3** 닉네임을 지우고 downgrade(`61dcba2` 이미지) → `56f6794` 2-A | `c3f5a9e1d7b2 → a8d2f4c6e1b3` · ready ok · 로그인 오답 401(500 아님 — 옛 ORM 이 옛 스키마와 맞는다) · 행 수 불변 | **합계 6.6초** |
| B 앞으로 `56f6794 → 61dcba2` | `a8d2f4c6e1b3 → c3f5a9e1d7b2` · ready ok · 로그인 401 · 행 수 불변 | 합계 3.7초 |

**운영에서 안 해 본 것**: ECR `pull`(이미지 2개) 시간 · SSM 왕복 · 실제 데이터에서 가드가 통과하는지 · 경로 C 전체. 운영 소요 시간은 미측정이다.
