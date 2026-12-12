import { Link } from "react-router-dom";

import { Card, CardContent } from "../components/ui/card";

/** W21. Wording settled by the owner (2026-12-09, withdrawal 2026-12-11); not reviewed by a lawyer. */
export default function TermsPage() {
  return (
    <div className="min-h-full bg-panel px-4 py-8 text-ink">
      <div className="mx-auto w-full max-w-2xl">
        <Card className="border-line">
          <CardContent className="space-y-4 pt-6 text-body text-ink-2">
            <h1 className="text-title font-medium text-ink">이용약관</h1>
            <p className="text-meta text-muted">시행일: 2026-12-09</p>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">1. 서비스</h2>
              <p>HYMN은 찬양팀이 악보와 주차별 콘티를 함께 관리하고 보는 서비스입니다.</p>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">2. 계정과 팀</h2>
              <p>
                계정은 본인이 만들고 관리합니다. 초대 코드나 초대 링크를 가진 사람은 그 팀에
                팀원으로 합류할 수 있으므로, 팀 밖에 공유하지 않도록 주의해 주세요.
              </p>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">3. 올리는 자료</h2>
              <p>
                악보 등 올리는 자료의 저작권과 이용 허락을 확인할 책임은 올린 사람에게 있습니다.
              </p>
            </section>

            <section className="space-y-1">
              <h2 className="font-medium text-ink">4. 이용 중단과 계정 삭제</h2>
              <p>
                마이페이지의 [탈퇴] 버튼으로 언제든 계정을 삭제할 수 있습니다. 혼자 속한 팀은 그
                팀의 곡·악보·콘티와 함께 지워지고, 팀원이 있는 팀의 유일한 인도자는 인도자를 넘긴 뒤
                탈퇴할 수 있습니다. 올린 악보 이미지 파일은 별도 정리 작업 전까지 파일 저장소에
                남습니다.
              </p>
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
