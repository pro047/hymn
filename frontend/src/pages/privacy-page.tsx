import { Link } from "react-router-dom";

import { Card, CardContent } from "../components/ui/card";
import { PRIVACY_COLLECTED_FIELDS } from "../lib/legal";

/** W22. Wording settled by the owner (2026-12-09, withdrawal 2026-12-11); not reviewed by a lawyer. */
export default function PrivacyPage() {
  return (
    <div className="min-h-full bg-panel px-4 py-8 text-ink">
      <div className="mx-auto w-full max-w-2xl">
        <Card className="border-line">
          <CardContent className="space-y-4 pt-6 text-body text-ink-2">
            <h1 className="text-title font-medium text-ink">개인정보 처리방침</h1>
            <p className="text-meta text-muted">시행일: 2026-12-09</p>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">1. 가입할 때 수집하는 항목</h2>
              <ul className="list-disc pl-5">
                {PRIVACY_COLLECTED_FIELDS.map(({ key, label }) => (
                  <li key={key}>{label}</li>
                ))}
              </ul>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">2. 이용 목적</h2>
              <p>계정 생성과 로그인, 팀 안에서 구성원을 알아보는 데 사용합니다.</p>
              <p>콘티를 게시판에 올리면 닉네임이 다른 교회 사용자에게도 보입니다.</p>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">3. 보유 기간</h2>
              <p>
                계정을 삭제할 때까지 보관합니다. 마이페이지에서 탈퇴하면 계정 정보는 지체 없이
                지우며, 장애 복구용 데이터베이스 백업에는 삭제 후 최대 7일 동안 남았다가 자동으로
                지워집니다. 다만 올린 악보 이미지 파일은 탈퇴로 바로 지워지지 않고, 별도 정리 작업
                전까지 파일 저장소에 남습니다.
              </p>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">4. 삭제 요청 창구</h2>
              <p>로그인한 뒤 마이페이지의 [탈퇴] 버튼으로 직접 계정을 삭제할 수 있습니다.</p>
            </section>

            <p className="text-meta">
              <Link to="/" className="underline underline-offset-2">
                메인으로
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
