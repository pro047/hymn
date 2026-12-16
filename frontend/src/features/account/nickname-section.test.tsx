/**
 * @vitest-environment jsdom
 *
 * The nickname card on the account page: it reads the account's nickname on
 * mount, checks the rule before any request, and shows the server's answer
 * under the field. fetch is the only fake; apiFetch is the real one. Any path
 * other than /auth/nickname throws, so /auth/me is never called (AC-19).
 *
 * jsdom has no rendering engine: the red border and the one-row layout stay
 * on the manual list. Input goes through fireEvent, not user-event.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import NicknameSection from "./nickname-section";
import { NICKNAME_READ_FAILED } from "../../api/nickname";
import { NICKNAME_RULE_HINT } from "../../lib/validation/auth-schema";

const TAKEN_MESSAGE = "이미 사용 중인 닉네임입니다.";
const RULE_MESSAGE = "닉네임은 2~12자의 한글·영문·숫자·밑줄(_)만 쓸 수 있습니다.";
const SAVED_NOTICE = "저장했습니다.";
const TAKEN_BODY = {
  detail: [{ type: "nickname_taken", loc: ["body", "nickname"], msg: TAKEN_MESSAGE }],
};

type Reply = { status: number; body?: unknown };

let fetchMock: Mock<typeof fetch>;
/** Bodies sent with PUT, in call order. Its length is the save count. */
let puts: Array<Record<string, unknown>> = [];

function reply({ status, body }: Reply): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  } as Response);
}

/**
 * read: the GET answer, or "pending" for one that never settles.
 * save: the PUT answer, or "pending" likewise.
 */
function mockServer({
  read = { status: 200, body: { nickname: null } },
  save = { status: 200, body: { nickname: "saved" } },
}: { read?: Reply | "pending"; save?: Reply | "pending" } = {}) {
  puts = [];
  fetchMock = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input), "http://test.local");
    if (!url.pathname.endsWith("/auth/nickname")) {
      throw new Error(`unexpected request to ${url.pathname}`);
    }
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET") {
      return read === "pending" ? new Promise<Response>(() => {}) : reply(read);
    }
    if (method === "PUT") {
      puts.push(JSON.parse(String(init?.body ?? "{}")));
      return save === "pending" ? new Promise<Response>(() => {}) : reply(save);
    }
    throw new Error(`unexpected ${method} to ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

const renderSection = () =>
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <NicknameSection />
    </MemoryRouter>
  );

const input = () => screen.getByRole("textbox", { name: "닉네임" }) as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: /^저장/ }) as HTMLButtonElement;

/** Mounts and lets the GET settle. */
const renderLoaded = async () => {
  renderSection();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const typeNickname = (value: string) => fireEvent.change(input(), { target: { value } });

const submit = async () => {
  await act(async () => {
    fireEvent.click(saveButton());
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const calledPaths = () =>
  fetchMock.mock.calls.map(([url]) => new URL(String(url), "http://test.local").pathname);

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "access");
  localStorage.setItem("hymn_refresh_token", "refresh");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("닉네임 카드 — 읽기", () => {
  // AC-13
  it("AC-13 GET 이 null 이면 제목·빈 입력칸·[저장]·규칙 안내가 보여야 한다", async () => {
    mockServer({ read: { status: 200, body: { nickname: null } } });

    await renderLoaded();

    expect(screen.getByRole("heading", { level: 2, name: "닉네임" })).toBeTruthy();
    expect(input().value).toBe("");
    expect(input().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "저장" })).toBeTruthy();
    expect(screen.getByText(NICKNAME_RULE_HINT)).toBeTruthy();
    expect(screen.queryByText(NICKNAME_READ_FAILED)).toBeNull();
  });

  // AC-13 — the read goes out exactly once, as a GET.
  it("AC-13 마운트하면 /auth/nickname GET 이 정확히 1건 나가야 한다", async () => {
    mockServer();

    await renderLoaded();

    expect(calledPaths().filter((path) => path.endsWith("/auth/nickname"))).toHaveLength(1);
    expect(puts).toHaveLength(0);
  });

  // AC-14
  it("AC-14 GET 이 '새벽찬양' 이면 읽기가 끝난 뒤 입력칸 값이 '새벽찬양' 이어야 한다", async () => {
    mockServer({ read: { status: 200, body: { nickname: "새벽찬양" } } });

    await renderLoaded();

    expect(input().value).toBe("새벽찬양");
  });

  // AC-14 — while the read is out, the field and the button wait, so the
  // answer cannot overwrite what the person typed.
  it("AC-14 읽는 중에는 입력칸과 [저장] 이 비활성이어야 한다", async () => {
    mockServer({ read: "pending" });

    await renderLoaded();

    expect(input().disabled).toBe(true);
    expect(saveButton().disabled).toBe(true);
  });

  // AC-18
  it("AC-18 GET 이 500 이면 읽기 실패 문구가 보이고 입력칸·[저장] 이 활성이어야 한다", async () => {
    mockServer({ read: { status: 500 } });

    await renderLoaded();

    expect(screen.getByText(NICKNAME_READ_FAILED)).toBeTruthy();
    expect(input().disabled).toBe(false);
    expect(saveButton().disabled).toBe(false);
    expect(input().value).toBe("");
  });

  // AC-18
  it("AC-18 GET 이 500 이어도 값을 넣어 저장하면 PUT 이 나가야 한다", async () => {
    mockServer({ read: { status: 500 }, save: { status: 200, body: { nickname: "새이름" } } });
    await renderLoaded();

    typeNickname("새이름");
    await submit();

    expect(puts).toEqual([{ nickname: "새이름" }]);
    expect(input().value).toBe("새이름");
  });

  // AC-18 — a 200 whose body is not {nickname} is a failed read, too (App's fakeServer answers []).
  it("AC-18 GET 이 200 [] 이면 읽기 실패 문구가 보여야 한다", async () => {
    mockServer({ read: { status: 200, body: [] } });

    await renderLoaded();

    expect(screen.getByText(NICKNAME_READ_FAILED)).toBeTruthy();
    expect(input().disabled).toBe(false);
  });
});

describe("닉네임 카드 — 저장", () => {
  // AC-15 — the server's answer differs from what was typed, so "the server's
  // value stays" is told apart from "the typed value stays".
  it("AC-15 저장하면 PUT 1건이 나가고 서버 값이 입력칸에 남고 '저장했습니다.' 가 보여야 한다", async () => {
    mockServer({ save: { status: 200, body: { nickname: "서버가준값" } } });
    await renderLoaded();

    typeNickname("찬양인도");
    await submit();

    expect(puts).toEqual([{ nickname: "찬양인도" }]);
    expect(input().value).toBe("서버가준값");
    expect(screen.getByRole("status").textContent).toBe(SAVED_NOTICE);
    // One line under the field: the notice takes the hint's place.
    expect(screen.queryByText(NICKNAME_RULE_HINT)).toBeNull();
  });

  // AC-15 — the notice lasts until the next edit.
  it("AC-15 저장 뒤 입력을 고치면 '저장했습니다.' 가 사라지고 규칙 안내가 돌아와야 한다", async () => {
    mockServer({ save: { status: 200, body: { nickname: "찬양인도" } } });
    await renderLoaded();
    typeNickname("찬양인도");
    await submit();
    expect(screen.getByText(SAVED_NOTICE)).toBeTruthy();

    typeNickname("찬양인도2");

    expect(screen.queryByText(SAVED_NOTICE)).toBeNull();
    expect(screen.getByText(NICKNAME_RULE_HINT)).toBeTruthy();
  });

  // AC-15 — the body is the NFC form of what was typed.
  it("AC-15 NFD 로 입력한 한글은 NFC 로 보내야 한다", async () => {
    mockServer({ save: { status: 200, body: { nickname: "한글" } } });
    await renderLoaded();
    const decomposed = "한글".normalize("NFD");
    expect(decomposed).not.toBe("한글"); // the fixture must actually differ

    typeNickname(decomposed);
    await submit();

    expect(puts).toEqual([{ nickname: "한글" }]);
  });

  // AC-15 — no notice before a save.
  it("AC-15 저장 전에는 '저장했습니다.' 가 없어야 한다", async () => {
    mockServer({ read: { status: 200, body: { nickname: "새벽찬양" } } });

    await renderLoaded();

    expect(screen.queryByText(SAVED_NOTICE)).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  // AC-15 — while the PUT is out the button says so and a second click sends nothing.
  it("AC-15 저장 중에는 버튼이 '저장 중...' 으로 비활성이고 두 번 눌러도 PUT 은 1건이어야 한다", async () => {
    mockServer({ save: "pending" });
    await renderLoaded();
    typeNickname("찬양인도");

    await submit();
    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(puts).toHaveLength(1);
    const button = screen.getByRole("button", { name: "저장 중..." }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  // AC-16
  it("AC-16 PUT 이 409 면 입력칸 아래 중복 문구가 보이고 aria-invalid 이며 입력값이 남아야 한다", async () => {
    mockServer({ save: { status: 409, body: TAKEN_BODY } });
    await renderLoaded();

    typeNickname("이미있음");
    await submit();

    expect(screen.getByText(TAKEN_MESSAGE)).toBeTruthy();
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(input().value).toBe("이미있음");
    expect(screen.queryByText(SAVED_NOTICE)).toBeNull();
    // The message is tied to the field it is about.
    const describedBy = input().getAttribute("aria-describedby") ?? "";
    expect(describedBy.split(" ")).toContain("nickname-error");
    expect(document.getElementById("nickname-error")?.textContent).toBe(TAKEN_MESSAGE);
  });

  // AC-16
  it("AC-16 409 뒤에 입력을 고치면 오류 문구가 사라지고 aria-invalid 가 false 여야 한다", async () => {
    mockServer({ save: { status: 409, body: TAKEN_BODY } });
    await renderLoaded();
    typeNickname("이미있음");
    await submit();
    expect(screen.getByText(TAKEN_MESSAGE)).toBeTruthy();

    typeNickname("이미있음2");

    expect(screen.queryByText(TAKEN_MESSAGE)).toBeNull();
    expect(input().getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByText(NICKNAME_RULE_HINT)).toBeTruthy();
  });

  // AC-17
  it.each(["a", "홍 길동"])(
    "AC-17 규칙 위반 %j 로 저장하면 PUT 0건이고 규칙 오류가 보여야 한다",
    async (value) => {
      mockServer();
      await renderLoaded();

      typeNickname(value);
      await submit();

      expect(puts).toHaveLength(0);
      expect(screen.getByText(RULE_MESSAGE)).toBeTruthy();
      expect(input().getAttribute("aria-invalid")).toBe("true");
      expect(input().value).toBe(value);
    }
  );

  // AC-17
  it("AC-17 빈칸으로 저장하면 PUT 0건이어야 한다", async () => {
    mockServer();
    await renderLoaded();

    await submit();

    expect(puts).toHaveLength(0);
    expect(input().getAttribute("aria-invalid")).toBe("true");
  });

  // AC-19
  it("AC-19 마운트부터 저장까지 /auth/me 는 한 번도 불리지 않아야 한다", async () => {
    mockServer({ save: { status: 200, body: { nickname: "찬양인도" } } });
    await renderLoaded();

    typeNickname("찬양인도");
    await submit();

    expect(puts).toHaveLength(1);
    expect(calledPaths().length).toBe(2);
    expect(calledPaths().filter((path) => path.includes("/auth/me"))).toEqual([]);
  });
});
