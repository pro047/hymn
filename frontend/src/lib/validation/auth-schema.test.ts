import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  FIELDS_SETTLED_TOGETHER,
  JOIN_CODE_REQUIRED_MESSAGE,
  PASSWORD_RULE_HINT,
  joinTeamSchema,
  loginSchema,
  nicknameSchema,
  signupFormSchema,
  signupSchema,
  toValidationError,
} from "./auth-schema";

const VALID_SIGNUP = {
  name: "tester",
  email: "tester@example.com",
  password: "Password1",
  nickname: "tester_1",
  agreed_terms: true as const,
};

const signupWith = (overrides: Record<string, unknown>) => ({ ...VALID_SIGNUP, ...overrides });

/**
 * Same cases as backend/tests/test_auth_signup.py, which asserts a 422 for each.
 * If the two files disagree, one of the two rule sets has drifted.
 */
const REJECTED_BY_BACKEND: ReadonlyArray<[string, Record<string, unknown>, string]> = [
  ["약관에 동의하지 않으면", { agreed_terms: false }, "agreed_terms"],
  ["비밀번호에 대문자가 없으면", { password: "password1" }, "password"],
  ["비밀번호에 소문자가 없으면", { password: "PASSWORD1" }, "password"],
  ["비밀번호가 8자보다 짧으면", { password: "Pass1" }, "password"],
  ["비밀번호가 16자를 넘으면", { password: "PasswordPassword1" }, "password"],
];

describe("signupSchema", () => {
  it("백엔드가 받아주는 입력이면 통과해야 한다", () => {
    const result = signupSchema.safeParse(VALID_SIGNUP);

    expect(result.success).toBe(true);
  });

  it.each(REJECTED_BY_BACKEND)("%s 해당 필드에 오류를 내야 한다", (_label, overrides, field) => {
    const result = signupSchema.safeParse(signupWith(overrides));

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toContain(field);
  });

  it("공백만 입력된 필드는 서버에 빈 문자열로 보내기 전에 거부해야 한다", () => {
    // The page sends the trimmed value, so validating the untrimmed one would
    // let "   " through here and still get a 422 from min_length=1.
    const result = signupSchema.safeParse(signupWith({ name: "   " }));

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path[0]).toBe("name");
  });

  it("통과한 값은 다듬어진 전송 본문으로 나와야 한다", () => {
    const result = signupSchema.safeParse(
      signupWith({ name: "  홍길동  ", email: " Tester@Example.COM " })
    );

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      name: "홍길동",
      email: "tester@example.com",
    });
  });

  it("비밀번호는 앞뒤 공백까지 그대로 보내야 한다", () => {
    // Trimming a password would silently change the credential the user typed.
    const result = signupSchema.safeParse(signupWith({ password: " Passwor1 " }));

    expect(result.success).toBe(true);
    expect(result.data?.password).toBe(" Passwor1 ");
  });

  it("서버가 받아주는 이모지 비밀번호로는 가입을 막지 않아야 한다", () => {
    // pydantic counts code points; JS .length counts UTF-16 units, under which
    // an astral character weighs double. Counting units here refused passwords
    // the server would have taken.
    const password = "Aa" + "😀".repeat(8); // 10 code points, 18 UTF-16 units

    expect(password.length).toBeGreaterThan(16); // the trap this test pins
    expect(signupSchema.safeParse(signupWith({ password })).success).toBe(true);
  });

  it("이모지 비밀번호도 코드포인트 기준 16자 경계를 지켜야 한다", () => {
    const atLimit = "Aa" + "😀".repeat(14); // 16 code points
    const pastLimit = "Aa" + "😀".repeat(15); // 17 code points

    expect(signupSchema.safeParse(signupWith({ password: atLimit })).success).toBe(true);
    expect(signupSchema.safeParse(signupWith({ password: pastLimit })).success).toBe(false);
  });
});

/**
 * The signup gate holds no email format rule, on purpose: zod's pattern and
 * pydantic's email_validator disagree on real addresses, and every disagreement
 * in this direction is a registration the server would have taken. The rule
 * still exists as a lookup trigger — see lib/email-check.test.ts, which pins the
 * same inputs from the other side.
 */
describe("가입 이메일 게이트", () => {
  it.each(["a@b.c", "한글@example.com", "a@한글.com", "a@example.c", "a@example-.com"])(
    "서버가 받아주는 주소 %s 로는 가입을 막지 않아야 한다",
    (email) => {
      expect(signupSchema.safeParse(signupWith({ email })).success).toBe(true);
    }
  );

  it("서버가 거부하는 주소도 통과시켜 422 판정에 맡겨야 한다", () => {
    // backend/tests/test_auth_signup.py asserts the matching 422 for "a@b". The
    // user reads a Korean field message through api-error.ts, so the cost of
    // deferring is one round trip, not a worse error.
    expect(signupSchema.safeParse(signupWith({ email: "a@b" })).success).toBe(true);
  });

  it("이메일 칸이 비어 있으면 요청을 보내지 않아야 한다", () => {
    const result = signupSchema.safeParse(signupWith({ email: "   " }));

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path[0]).toBe("email");
  });
});

describe("signupFormSchema", () => {
  // The one form-only field the page supplies: what was typed in the confirm box.
  const formWith = (overrides: Record<string, unknown> = {}) => ({
    ...VALID_SIGNUP,
    password_confirm: VALID_SIGNUP.password,
    ...overrides,
  });

  it("비밀번호 확인이 일치하면 통과해야 한다", () => {
    const result = signupFormSchema.safeParse(formWith());

    expect(result.success).toBe(true);
  });

  it("비밀번호 확인이 다르면 확인 필드에 오류를 달아야 한다", () => {
    const result = signupFormSchema.safeParse(formWith({ password_confirm: "Password2" }));

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["password_confirm"]);
  });

  it("불일치 오류가 붙는 필드는 짝 선언에 들어 있어야 한다", () => {
    // The page clears errors through FIELDS_SETTLED_TOGETHER. If the refine's
    // path above moves and this map does not, the message survives a fix.
    const result = signupFormSchema.safeParse(formWith({ password_confirm: "Password2" }));
    const reportedOn = String(result.error?.issues[0]?.path[0]);

    expect(FIELDS_SETTLED_TOGETHER[reportedOn]).toContain("password");
    expect(FIELDS_SETTLED_TOGETHER.password).toContain(reportedOn);
  });
});

describe("PASSWORD_RULE_HINT", () => {
  it("안내가 말하는 길이 경계가 실제 규칙과 같아야 한다", () => {
    // The hint is built from the same constants, so this fails only if someone
    // hand-writes the numbers back in.
    const [min, max] = (PASSWORD_RULE_HINT.match(/\d+/g) ?? []).map(Number);
    const password = (length: number) => "Aa1" + "x".repeat(length - 3);

    expect(signupSchema.safeParse(signupWith({ password: password(min) })).success).toBe(true);
    expect(signupSchema.safeParse(signupWith({ password: password(min - 1) })).success).toBe(false);
    expect(signupSchema.safeParse(signupWith({ password: password(max) })).success).toBe(true);
    expect(signupSchema.safeParse(signupWith({ password: password(max + 1) })).success).toBe(false);
  });
});

describe("loginSchema", () => {
  // Confirmed against pydantic EmailStr on 2026-07-30: every one of these
  // constructs a LoginRequest fine, and accounts using them can exist because
  // the pre-M2 signup page checked no email format at all. Rejecting them here
  // would lock those users out — there is no password reset yet.
  it.each([
    "a@b.c",
    "a@example.c",
    "한글@example.com",
    "a@한글.com",
    "kim%name@daum.net",
    "user=name@example.com",
    "first!last@example.com",
    "a@example-.com",
  ])("서버가 받아주는 주소 %s 로는 로그인을 막지 않아야 한다", (email) => {
    expect(loginSchema.safeParse({ email, password: "Password1" }).success).toBe(true);
  });

  it("이메일 칸이 비어 있으면 요청을 보내지 않아야 한다", () => {
    expect(loginSchema.safeParse({ email: "   ", password: "Password1" }).success).toBe(false);
  });

  it("17자 비밀번호는 로그인에서 허용해야 한다", () => {
    // Pinned against backend LoginRequest.password max_length=128: accounts made
    // before the 16-char signup cap must still be able to sign in.
    const seventeen = "PasswordPassword1";
    expect(seventeen).toHaveLength(17);

    expect(loginSchema.safeParse({ email: "a@b.co", password: seventeen }).success).toBe(true);
    expect(signupSchema.safeParse(signupWith({ password: seventeen })).success).toBe(false);
  });

  it("이메일은 소문자로 다듬어 보내야 한다", () => {
    const result = loginSchema.safeParse({ email: " Tester@Example.COM ", password: "Password1" });

    expect(result.data?.email).toBe("tester@example.com");
  });

  it("128 코드포인트 이하의 이모지 비밀번호로는 로그인을 막지 않아야 한다", () => {
    // The server cap counts code points, so a legacy password of 65 astral
    // characters is legal there while .length reads it as 130. Refusing it
    // here would lock the account out with no reset to recover through.
    const password = "😀".repeat(65); // 65 code points, 130 UTF-16 units

    expect(password.length).toBeGreaterThan(128); // the trap this test pins
    expect(loginSchema.safeParse({ email: "a@b.co", password }).success).toBe(true);
  });
});

describe("toValidationError", () => {
  it("필드별 첫 오류만 남기고 나머지는 버려야 한다", () => {
    const error = new z.ZodError([
      { code: "custom", path: ["password"], message: "첫 번째" },
      { code: "custom", path: ["password"], message: "두 번째" },
    ]);

    expect(toValidationError(error).fieldErrors).toEqual({ password: "첫 번째" });
  });

  it("경로가 없는 오류는 폼 단위 메시지로 올려야 한다", () => {
    const error = new z.ZodError([{ code: "custom", path: [], message: "폼 전체 오류" }]);

    const result = toValidationError(error);

    expect(result.formError).toBe("폼 전체 오류");
    expect(result.fieldErrors).toEqual({});
  });

  it("서버에 닿지 않았음을 status 0으로 표시해야 한다", () => {
    const result = toValidationError(
      signupSchema.safeParse(signupWith({ password: "Pass1" })).error!
    );

    expect(result.status).toBe(0);
  });
});

// AC-419: the join form on My page uses the signup's invite-code rule, but the
// code is required there.
describe("joinTeamSchema", () => {
  it("앞뒤 공백을 지우고 소문자로 바꿔야 한다 (AC-419)", () => {
    const result = joinTeamSchema.safeParse({ join_code: " AbC " });

    expect(result.success && result.data).toEqual({ join_code: "abc" });
  });

  it.each([
    ["빈 값이면", ""],
    ["공백만 있으면", "   "],
  ])("%s 초대 코드를 입력하라고 거부해야 한다 (AC-419)", (_label, joinCode) => {
    const result = joinTeamSchema.safeParse({ join_code: joinCode });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["join_code"]);
    expect(result.error?.issues[0]?.message).toBe(JOIN_CODE_REQUIRED_MESSAGE);
  });

  it("16자는 받고 17자면 거부해야 한다 (AC-419)", () => {
    expect(joinTeamSchema.safeParse({ join_code: "a".repeat(16) }).success).toBe(true);

    const result = joinTeamSchema.safeParse({ join_code: "a".repeat(17) });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["join_code"]);
    expect(result.error?.issues[0]?.message).toBe("최대 16자까지 입력할 수 있습니다.");
  });

  it("코드가 없으면 거부해야 한다 (AC-419)", () => {
    expect(joinTeamSchema.safeParse({}).success).toBe(false);
  });
});

/**
 * The same 20 raw inputs as backend/tests/test_signup_account.py (AC-3), taken
 * verbatim from .pipeline/f-3a-signup/probe/nickname-parity.out. The rule is
 * NFC then full match — no trim, so whitespace and newlines are refused.
 */
const NICKNAMES_ACCEPTED: ReadonlyArray<string> = [
  "홍길동",
  "ab",
  "abcdefghijkl",
  "hong_1",
  "한글".normalize("NFD"),
  "Hong_1",
];
const NICKNAMES_REJECTED: ReadonlyArray<string> = [
  "a",
  "abcdefghijklm",
  "홍 길동",
  "ㄱㄴ",
  "ㅏㅏ",
  "홍길동!",
  "Ａｂ",
  "가̀",
  "１２",
  "홍길동\n",
  "ée",
  " 홍길동",
  "홍길동 ",
  "\t홍길동",
];

describe("signupSchema 닉네임 (AC-27)", () => {
  it("AC-27 입력 20개가 수락 6 · 거부 14 로 백엔드와 같아야 한다", () => {
    expect(NICKNAMES_ACCEPTED.length + NICKNAMES_REJECTED.length).toBe(20);
  });

  it.each(NICKNAMES_ACCEPTED.map((nickname) => [JSON.stringify(nickname), nickname]))(
    "AC-27 닉네임 %s 는 받아야 한다",
    (_label, nickname) => {
      expect(signupSchema.safeParse(signupWith({ nickname })).success).toBe(true);
    }
  );

  it.each(NICKNAMES_REJECTED.map((nickname) => [JSON.stringify(nickname), nickname]))(
    "AC-27 닉네임 %s 는 nickname 필드 오류로 거부해야 한다",
    (_label, nickname) => {
      const result = signupSchema.safeParse(signupWith({ nickname }));

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(["nickname"]);
    }
  );

  it("AC-27 NFD 로 들어온 한글 닉네임은 NFC 로 나와야 한다", () => {
    const decomposed = "한글".normalize("NFD");
    expect(decomposed).not.toBe("한글"); // the fixture must actually differ

    const result = signupSchema.safeParse(signupWith({ nickname: decomposed }));

    expect(result.success && result.data.nickname).toBe("한글");
  });

  it("AC-27 닉네임이 없으면 거부해야 한다", () => {
    const { nickname: _omitted, ...withoutNickname } = VALID_SIGNUP;

    const result = signupSchema.safeParse(withoutNickname);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toContain("nickname");
  });

  it("AC-27 옛 필드(church·join_code·church_address·phone)를 넣어도 파싱 결과에 남지 않아야 한다", () => {
    const result = signupSchema.safeParse(
      signupWith({
        church: "한빛교회",
        join_code: "abcd2345",
        church_address: "Seoul",
        phone: "01012345678",
      })
    );

    expect(result.success).toBe(true);
    expect(Object.keys(result.success ? result.data : {}).sort()).toEqual(
      ["agreed_terms", "email", "name", "nickname", "password"].sort()
    );
  });
});

describe("nicknameSchema (AC-12)", () => {
  it.each(NICKNAMES_ACCEPTED.map((nickname) => [JSON.stringify(nickname), nickname]))(
    "AC-12 닉네임 %s 는 가입과 같이 받아야 한다",
    (_label, nickname) => {
      expect(nicknameSchema.safeParse({ nickname }).success).toBe(true);
    }
  );

  it.each(NICKNAMES_REJECTED.map((nickname) => [JSON.stringify(nickname), nickname]))(
    "AC-12 닉네임 %s 는 가입과 같이 nickname 경로 오류로 거부해야 한다",
    (_label, nickname) => {
      const result = nicknameSchema.safeParse({ nickname });

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(["nickname"]);
    }
  );

  it("AC-12 NFD 로 들어온 한글 닉네임은 NFC 로 나와야 한다", () => {
    const decomposed = "한글".normalize("NFD");
    expect(decomposed).not.toBe("한글"); // the fixture must actually differ

    const result = nicknameSchema.safeParse({ nickname: decomposed });

    expect(result.success && result.data.nickname).toBe("한글");
  });

  it("AC-12 규칙 위반 문구는 가입과 같은 규칙 문구여야 한다", () => {
    const result = nicknameSchema.safeParse({ nickname: "a" });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "닉네임은 2~12자의 한글·영문·숫자·밑줄(_)만 쓸 수 있습니다.",
    ]);
  });

  it("AC-12 빈 닉네임과 닉네임 없는 본문은 nickname 경로 오류로 거부해야 한다", () => {
    const empty = nicknameSchema.safeParse({ nickname: "" });
    const missing = nicknameSchema.safeParse({});

    expect(empty.success).toBe(false);
    // "" trips both min(1) and the pattern in the shared nicknameField, so
    // pin the path of every issue rather than how many there are.
    expect(new Set(empty.error?.issues.map((issue) => issue.path[0]))).toEqual(
      new Set(["nickname"])
    );
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((issue) => issue.path[0])).toContain("nickname");
  });

  it("AC-12 파싱 결과에는 nickname 키 하나만 남아야 한다", () => {
    const result = nicknameSchema.safeParse({ nickname: "찬양", name: "smuggled" });

    expect(result.success).toBe(true);
    expect(result.success ? result.data : null).toEqual({ nickname: "찬양" });
  });

  it.each([...NICKNAMES_ACCEPTED, ...NICKNAMES_REJECTED].map((n) => [JSON.stringify(n), n]))(
    "AC-12 닉네임 %s 의 판정은 signupSchema 와 같아야 한다",
    (_label, nickname) => {
      expect(nicknameSchema.safeParse({ nickname }).success).toBe(
        signupSchema.safeParse(signupWith({ nickname })).success
      );
    }
  );
});
