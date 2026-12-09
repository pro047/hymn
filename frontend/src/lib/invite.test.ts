import { describe, expect, it } from "vitest";

import {
  INVITE_QUERY_KEY,
  afterAuthPath,
  afterJoinPath,
  inviteCodeFromSearch,
  inviteLink,
  parseInviteCode,
  withInvite,
} from "./invite";

const W = "2026-12-13";
const SIXTEEN = "abcdefgh23456789";
const SEVENTEEN = `${SIXTEEN}a`;

// AC-9 — inputs and results are probe/parse-invite-code.out's, measured against
// the minted code generator before the design was written.
describe("parseInviteCode", () => {
  it("AC-9 앞뒤 공백을 지우고 소문자로 바꿔야 한다", () => {
    expect(parseInviteCode(" ABCD2345 ")).toBe("abcd2345");
    expect(parseInviteCode("ABCD2345")).toBe("abcd2345");
    expect(parseInviteCode("abcd2345")).toBe("abcd2345");
  });

  it.each([
    ["빈 문자열", ""],
    ["공백만", "   "],
    ["null", null],
    ["undefined", undefined],
    ["17자", SEVENTEEN],
    ["특수문자", "abc!"],
    ["슬래시", "ab/cd"],
    ["가운데 공백", "abcd 234"],
    ["퍼센트 인코딩", "abcd%2045"],
    ["한글", "가나다라"],
  ])("AC-9 %s 이면 null 이어야 한다", (_name, raw) => {
    expect(parseInviteCode(raw)).toBeNull();
  });

  it("AC-9 16자는 그대로 받아야 한다", () => {
    expect(parseInviteCode(SIXTEEN)).toBe(SIXTEEN);
    expect(parseInviteCode(SIXTEEN.toUpperCase())).toBe(SIXTEEN);
  });

  // The server is the judge of the alphabet (403); the front only checks the
  // code is safe to put in a path and a query. Rejecting these would refuse a
  // code the server might still accept.
  it.each(["abcd234", "abcd23456", "abcl2345", "abco2345", "abcd2340", "a"])(
    "AC-9 생성 알파벳 밖이거나 8자가 아니어도 %s 는 받아야 한다",
    (raw) => {
      expect(parseInviteCode(raw)).toBe(raw);
    }
  );
});

describe("inviteCodeFromSearch", () => {
  it("AC-9 join 쿼리를 parseInviteCode 로 읽어야 한다", () => {
    expect(INVITE_QUERY_KEY).toBe("join");
    expect(inviteCodeFromSearch("?join=ABCD2345&x=1")).toBe("abcd2345");
    expect(inviteCodeFromSearch("?x=1&join=abcd2345")).toBe("abcd2345");
  });

  it("AC-9 쿼리가 없거나 비었거나 형식이 틀리면 null 이어야 한다", () => {
    expect(inviteCodeFromSearch("")).toBeNull();
    expect(inviteCodeFromSearch("?x=1")).toBeNull();
    expect(inviteCodeFromSearch("?join=")).toBeNull();
    expect(inviteCodeFromSearch("?join=abc!")).toBeNull();
    expect(inviteCodeFromSearch(`?join=${SEVENTEEN}`)).toBeNull();
  });
});

describe("withInvite", () => {
  it("AC-9 코드가 있으면 ?join=<코드> 를 붙이고 없으면 경로만 돌려줘야 한다", () => {
    expect(withInvite("/login", "abcd2345")).toBe("/login?join=abcd2345");
    expect(withInvite("/signup", "abcd2345")).toBe("/signup?join=abcd2345");
    expect(withInvite("/signup", null)).toBe("/signup");
    expect(withInvite("/login", null)).toBe("/login");
  });

  it("AC-9 만든 주소를 inviteCodeFromSearch 로 다시 읽으면 같은 코드여야 한다", () => {
    const path = withInvite("/login", "abcd2345");
    expect(inviteCodeFromSearch(path.slice(path.indexOf("?")))).toBe("abcd2345");
  });
});

describe("afterAuthPath", () => {
  it("AC-9 코드가 있으면 /join/<코드>, 없으면 / 여야 한다", () => {
    expect(afterAuthPath(null)).toBe("/");
    expect(afterAuthPath("abcd2345")).toBe("/join/abcd2345");
  });
});

describe("inviteLink", () => {
  it("AC-9 origin 뒤에 /join/<코드> 를 붙여야 한다", () => {
    expect(inviteLink("https://www.score-hymn.com", "abcd2345")).toBe(
      "https://www.score-hymn.com/join/abcd2345"
    );
    expect(inviteLink("http://localhost:5173", "zzzz7777")).toBe(
      "http://localhost:5173/join/zzzz7777"
    );
  });
});

// AC-9 — destination decision answered "yes" (2026-12-08, DECISION_ANSWERS.md):
// every join, new or already-member, lands on the main page.
describe("afterJoinPath", () => {
  it("AC-9 팀 id 가 있든 없든 메인(/) 이어야 한다", () => {
    expect(afterJoinPath(null, W)).toBe("/");
    expect(afterJoinPath("t1", W)).toBe("/");
  });
});
