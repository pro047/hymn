import { Link } from "react-router-dom";

import { Card, CardContent } from "../components/ui/card";
import { PRIVACY_COLLECTED_FIELDS } from "../lib/legal";

/** W22. A draft: the wording is the owner's to settle, not reviewed by a lawyer. */
export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-panel px-4 py-8 text-ink">
      <div className="mx-auto w-full max-w-2xl">
        <Card className="border-line">
          <CardContent className="space-y-4 pt-6 text-body text-ink-2">
            <h1 className="text-title font-medium text-ink">개인정보 처리방침</h1>
            <p className="text-meta text-muted">초안 · 시행일: 미정</p>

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
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">3. 보유 기간</h2>
              <p>미정</p>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">4. 삭제 요청 창구</h2>
              <p>미정</p>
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
