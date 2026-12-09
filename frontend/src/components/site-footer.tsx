import { LEGAL_PATHS } from "../lib/legal";

const LINK_CLASS = "underline underline-offset-2";

// New tab, so reading them never costs what was typed on the screen below.
export default function SiteFooter() {
  return (
    <footer className="flex shrink-0 justify-center gap-4 border-t border-line bg-panel px-4 py-4 text-meta text-muted">
      <a href={LEGAL_PATHS.terms} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
        이용약관
      </a>
      <a
        href={LEGAL_PATHS.privacy}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
      >
        개인정보 처리방침
      </a>
    </footer>
  );
}
