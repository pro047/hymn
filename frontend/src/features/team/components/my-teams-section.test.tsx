/**
 * @vitest-environment jsdom
 *
 * W17's own section of the account page: the teams the caller belongs to, and
 * joining one more with an invite code. What is pinned is that the code is
 * normalized before it leaves the browser, that a refusal leaves the list and
 * the typed code alone, and that a success adds the team without leaving the
 * page — the account page is where the person is, not the team.
 *
 * fireEvent rather than user-event, for the same reason as signup-page.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import MyTeamsSection from "./my-teams-section";

const INVALID_JOIN_CODE = "초대 코드가 올바르지 않습니다. 교회 리더에게 확인해 주세요.";
const ALREADY_MEMBER = "이미 속한 팀입니다.";
const TOO_MANY = "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";

const MY_TEAMS = [
  {
    id: "t1",
    name: "작은샘골 찬양팀",
    church_id: "c1",
    church_name: "작은샘골사랑의교회",
    role: "leader",
  },
  {
    id: "t2",
    name: "새벽 찬양팀",
    church_id: "c2",
    church_name: "수동테스트교회",
    role: "member",
  },
];

const JOINED = {
  id: "t3",
  name: "청년부 찬양팀",
  church_id: "c3",
  church_name: "한빛교회",
  role: "member",
};

type Reply = { status: number; body: unknown };

/** Bodies posted to /teams/join, in call order. Its length is the request count. */
let joinBodies: Array<Record<string, unknown>> = [];

function mockApi(join: Reply = { status: 201, body: JOINED }) {
  joinBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://test.local");
      const method = init?.method ?? "GET";
      let reply: Reply;
      if (method === "GET" && url.pathname.endsWith("/teams")) {
        reply = { status: 200, body: MY_TEAMS };
      } else if (method === "POST" && url.pathname.endsWith("/teams/join")) {
        joinBodies.push(JSON.parse(String(init?.body ?? "{}")));
        reply = join;
      } else {
        throw new Error(`unexpected request ${method} ${url.pathname}`);
      }
      return Promise.resolve({
        ok: reply.status >= 200 && reply.status < 300,
        status: reply.status,
        json: async () => reply.body,
      } as Response);
    })
  );
}

function CurrentPath() {
  return <p data-testid="path">{useLocation().pathname}</p>;
}

const renderSection = () =>
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <Routes>
        <Route
          path="/account"
          element={
            <>
              <MyTeamsSection />
              <CurrentPath />
            </>
          }
        />
        <Route path="*" element={<CurrentPath />} />
      </Routes>
    </MemoryRouter>
  );

const codeInput = () => screen.getByRole("textbox") as HTMLInputElement;
const joinButton = () => screen.getByRole("button", { name: "합류" });

const submitCode = (value: string) => {
  fireEvent.change(codeInput(), { target: { value } });
  fireEvent.click(joinButton());
};

/** Each text must appear after the one before it in the document. */
function expectInDocumentOrder(texts: string[]) {
  const nodes = texts.map((text) => screen.getByText(text));
  for (let index = 1; index < nodes.length; index += 1) {
    const relation = nodes[index - 1].compareDocumentPosition(nodes[index]);
    expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// AC-418
describe("내 팀 목록과 초대 코드로 합류", () => {
  it("내 팀마다 팀 이름 · 역할 · 교회 이름을 보여줘야 한다 AC-418", async () => {
    mockApi();
    renderSection();

    expect(await screen.findByText("작은샘골 찬양팀")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "내 팀" })).toBeTruthy();
    expect(screen.getByText("새벽 찬양팀")).toBeTruthy();
    expect(screen.getByText("작은샘골사랑의교회")).toBeTruthy();
    expect(screen.getByText("수동테스트교회")).toBeTruthy();
    expect(screen.getByText("인도자")).toBeTruthy();
    expect(screen.getByText("팀원")).toBeTruthy();
    // Server order, which is the order the memberships were made.
    expectInDocumentOrder(["작은샘골 찬양팀", "새벽 찬양팀"]);
  });

  it.each([[""], ["   "]])(
    "초대 코드를 %j 로 제출하면 필수 문구를 보이고 요청을 보내지 않아야 한다 AC-418",
    async (value) => {
      mockApi();
      renderSection();
      await screen.findByText("작은샘골 찬양팀");

      submitCode(value);

      expect(await screen.findByText("초대 코드를 입력해 주세요.")).toBeTruthy();
      expect(joinBodies).toHaveLength(0);
    }
  );

  it("앞뒤 공백과 대문자가 섞인 코드를 제출하면 다듬은 소문자로 보내야 한다 AC-418", async () => {
    mockApi();
    renderSection();
    await screen.findByText("작은샘골 찬양팀");

    submitCode(" ABCD2345 ");

    await waitFor(() => expect(joinBodies).toHaveLength(1));
    expect(joinBodies[0]).toEqual({ join_code: "abcd2345" });
  });

  it("합류가 201 이면 목록 끝에 새 팀을 붙이고 입력을 비우고 안내하며 이동하지 않아야 한다 AC-418", async () => {
    mockApi({ status: 201, body: JOINED });
    renderSection();
    await screen.findByText("작은샘골 찬양팀");

    submitCode("abcd2345");

    expect(await screen.findByText("청년부 찬양팀")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      '"청년부 찬양팀"에 팀원으로 합류했습니다.'
    );
    expect(screen.getByText("한빛교회")).toBeTruthy();
    expectInDocumentOrder(["작은샘골 찬양팀", "새벽 찬양팀", "청년부 찬양팀"]);
    expect(codeInput().value).toBe("");
    expect(screen.getByTestId("path").textContent).toBe("/account");
    expect(joinBodies).toHaveLength(1);
  });

  it.each([
    [403, INVALID_JOIN_CODE],
    [409, ALREADY_MEMBER],
    [429, TOO_MANY],
  ])(
    "합류가 %i 로 거부되면 서버 문구를 그대로 보이고 목록과 입력을 그대로 둬야 한다 AC-418",
    async (status, detail) => {
      mockApi({ status, body: { detail } });
      renderSection();
      await screen.findByText("작은샘골 찬양팀");

      submitCode("abcd1234");

      expect(await screen.findByText(detail)).toBeTruthy();
      expect(screen.queryByText("청년부 찬양팀")).toBeNull();
      expect(screen.getByText("작은샘골 찬양팀")).toBeTruthy();
      expect(screen.getByText("새벽 찬양팀")).toBeTruthy();
      expect(codeInput().value).toBe("abcd1234");
      expect(screen.queryByText(/팀원으로 합류했습니다/)).toBeNull();
      expect(screen.getByTestId("path").textContent).toBe("/account");
    }
  );
});

describe("팀 만들기 입구", () => {
  // AC-33
  it("AC-33 내 팀 영역에 팀 만들기 링크(/create-team)가 있어야 한다", async () => {
    mockApi();
    renderSection();

    await screen.findByText("작은샘골 찬양팀");

    const create = screen.getByRole("link", { name: /팀 만들기/ });
    expect(create.getAttribute("href")).toBe("/create-team");
  });
});
