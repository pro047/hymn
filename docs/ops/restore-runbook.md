# 복구 runbook — RDS · S3 (M6 6.4)

리허설 1회: 2026-12-15 (진성 · Claude). 시각은 모두 UTC. **리포가 공개라 ID·비밀값은 적지 않는다** — 아래 명령이 그때그때 조회한다.

## 0. 어느 절차를 쓰나

| 사고 | 절차 | 잃는 범위 |
|---|---|---|
| 잘못된 쓰기·마이그레이션·행 삭제 | 1. RDS 특정 시점 복원(PITR) | 복원 시각 이후 쓰기 |
| 그날 백업 시각 그대로면 충분 | 1번에서 `restore-db-instance-from-db-snapshot` (리허설 안 함) | 마지막 자동 스냅샷(매일 03:0x) 이후 |
| 악보 이미지 덮어쓰기 | 2-A. S3 이전 버전 복사 | 없음 |
| 악보 이미지 삭제 | 2-B. S3 삭제 마커 제거 | 없음 |

- 자동 백업 보관 7일 · PITR 가능 최신 시각은 `describe-db-instances` 의 `LatestRestorableTime` (리허설 때 현재보다 약 9분 전)
- S3 버킷 `hymn-stg-images` 는 버저닝 `Enabled` · 수명주기 규칙 없음 → 이전 버전은 지우기 전까지 남는다

## 1. RDS — PITR 로 임시 인스턴스 띄우기

운영 인스턴스는 그대로 두고 **새 인스턴스**로 복원한다. 테라폼 state 에 없는 이름이라 테라폼과 겹치지 않는다.

```bash
R=ap-northeast-2
SRC=hymn-stg-db
TMP=hymn-restore-$(date -u +%Y%m%d%H%M)
SG=$(aws rds describe-db-instances --region $R --db-instance-identifier $SRC --query 'DBInstances[0].VpcSecurityGroups[0].VpcSecurityGroupId' --output text)

# 시각을 정하면 --use-latest-restorable-time 대신 --restore-time 2026-12-15T02:21:18Z
aws rds restore-db-instance-to-point-in-time --region $R \
  --source-db-instance-identifier $SRC --target-db-instance-identifier $TMP \
  --use-latest-restorable-time --db-instance-class db.t4g.micro \
  --db-subnet-group-name hymn-stg-rds-subnet --vpc-security-group-ids "$SG" \
  --db-parameter-group-name hymn-stg-pg \
  --no-publicly-accessible --no-multi-az --no-deletion-protection

aws rds describe-events --region $R --source-type db-instance --source-identifier $TMP --duration 60 \
  --query 'Events[].[Date,Message]' --output text   # "Restored from … to <시각>" 이 실제 복원 시각
```

- 같은 서브넷 그룹·보안 그룹이라 운영 EC2(백엔드 컨테이너)에서 바로 닿는다. 로컬에서는 안 닿는다(비공개)
- 마스터 비밀번호·사용자는 원본과 같다 → 접속 문자열은 운영 `DATABASE_URL` 의 호스트만 바꾼다
  - 단, 2026-12-27 06:53Z(비밀번호 교체) 이전 시점·스냅샷으로 복원하면 옛 비밀번호일 수 있다 → 접속이 거부되면 임시 인스턴스의 마스터 비밀번호를 `aws rds modify-db-instance` 로 새로 정한다

### 확인 — 행 수 비교 (읽기 전용)

운영 백엔드 컨테이너에서 두 DB 에 `SET TRANSACTION READ ONLY` 로 붙어 `public` 의 모든 테이블 행 수 · `alembic_version` · 복원 시각 이후 `created_at` 행 수를 찍는다. 스크립트는 `.claude/ops/restore-rehearsal-compare.py`(gitignore — 인자: 임시 호스트, 복원 시각) · SSM 실행은 `run-restore-rehearsal-compare.sh`(진성 실행).

판정: `mismatched = 0` 이거나, 차이가 `live_created_after` 로 설명되면 통과.

### 실측 (2026-12-15)

| 단계 | 시각 | 경과 |
|---|---|---|
| 복원 요청 | 02:25:10 | 0 |
| 복원 완료 (`Restored … to 02:21:18`) | 02:35:30 | 10분 20초 |
| 재시작 → 접속 가능 | 02:35:54 | **10분 44초** |
| 첫 백업 (`backing-up`, 접속은 됨) 끝 | 02:59:00 | 33분 50초 |
| 행 수 비교 (SSM) | 02:48:25 | 접속 0.07초 |
| 삭제 요청 → 사라짐 (`DBInstanceNotFound`, 10초 간격 폴링) | 02:48:34 → 03:00:3x | **약 12분** |

결과: 테이블 119개(`weeks` 파티션 포함) **불일치 0** · `alembic_version` 같음(`c3f5a9e1d7b2`) · 복원 시각 이후 생성 행 0 · `scores` 230 · `songs` 93 · `contis` 46. **`available` 을 기다릴 필요 없다** — 재시작 이벤트 뒤면 붙는다.

비용: `db.t4g.micro` $0.025/시간 + gp3 20GB $0.131/GB-월(시간당 약 $0.0036) → 리허설 1회(요청~삭제 약 35분) 약 $0.02. **지우지 않으면 월 약 $20.9.**

### 정리 — 반드시 같은 날

**삭제는 첫 백업이 끝날 때까지 기다린다** — 리허설 때 02:48 에 요청했는데 백업 완료(02:59:00) → 종료(02:59:10) 뒤에야 사라졌다. 사라질 때까지 확인할 것.

```bash
aws rds delete-db-instance --region $R --db-instance-identifier $TMP --skip-final-snapshot --delete-automated-backups
aws rds describe-db-instances --region $R --db-instance-identifier $TMP   # DBInstanceNotFound 가 나와야 끝
# 임시 인스턴스의 첫 자동 스냅샷(rds:$TMP-…)이 인스턴스가 사라진 직후 잠깐 남는다 — 비어야 끝
aws rds describe-db-snapshots --region $R --query "DBSnapshots[?contains(DBSnapshotIdentifier, '$TMP')].DBSnapshotIdentifier"
```

임시 인스턴스에는 운영 실데이터(`users` 이메일·비번 해시)가 그대로 있다.

### 리허설하지 않은 것 — 실제 사고 때 판단할 것

- **되살린 데이터를 운영에 되돌리는 방법**: (a) 백엔드 `DATABASE_URL` 을 새 인스턴스로 바꾸기(테라폼 state 와 어긋남) (b) 필요한 행만 임시 인스턴스에서 운영으로 복사. 둘 다 미실행
- 스냅샷 복원(`restore-db-instance-from-db-snapshot`) · 행 수가 같아도 **내용** 비교는 안 했다

## 2. S3 — 악보 이미지 복원

```bash
B=hymn-stg-images
K=<객체 키>   # scores.file_uri 등에서
aws s3api list-object-versions --bucket $B --prefix "$K" \
  --query '{V:Versions[].[VersionId,Size,ETag,IsLatest,LastModified],D:DeleteMarkers[].[VersionId,IsLatest]}'
```

### 2-A. 덮어쓰기 → 이전 버전을 복사

```bash
aws s3api copy-object --bucket $B --key "$K" --copy-source "$B/$K?versionId=<되돌릴 VersionId>"
```

새 버전이 최신이 된다(이전 버전들은 남음). 이전 버전의 `Content-Type` 도 함께 복사된다.

### 2-B. 삭제 → 삭제 마커를 지운다

```bash
aws s3api delete-object --bucket $B --key "$K" --version-id <IsLatest 인 DeleteMarker 의 VersionId>
```

**주의 — `--version-id` 를 붙인 delete 는 영구 삭제다.** 삭제 마커의 id 인지 두 번 볼 것. 객체 버전 id 를 넣으면 그 버전이 영원히 사라진다.

### 확인

`aws s3api head-object --bucket $B --key "$K"` 의 `ContentLength:ETag` 가 되살리려던 버전과 같으면 통과. **키가 아니라 크기·ETag 로 비교한다.**

### 실측 (2026-12-15, 시험 키 `rehearsal/6.4/probe.png`, 28바이트)

| 시나리오 | 복원 전 | 복원 뒤 | 명령 소요 |
|---|---|---|---|
| 덮어쓰기 | `22:4a7b5339…` | `28:5041708d…` = 원본 | 1.24초 |
| 삭제 | `head-object` 404 | `28:5041708d…` = 원본 | 1.09초 |

명령 시간만 잰 것이다 — 어느 키·어느 버전인지 찾는 시간은 빠져 있다. 시험 키는 세 버전 모두 영구 삭제했다(`rehearsal/` 아래 0).
