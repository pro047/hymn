export const LEGAL_PATHS = { terms: "/terms", privacy: "/privacy" } as const;

/**
 * What signup collects. The keys must equal the signup request body minus
 * agreed_terms: legal-pages.test.jsx holds them against what the form sends.
 */
export const PRIVACY_COLLECTED_FIELDS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "name", label: "이름" },
  { key: "email", label: "이메일" },
  { key: "password", label: "비밀번호" },
  { key: "nickname", label: "닉네임" },
];
