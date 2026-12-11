/**
 * @vitest-environment jsdom
 *
 * W19, the leader's team management screen: the team's invite code and who is
 * in the team. The invite code tests are church-page.test.tsx's, moved over to
 * the team's own address — rotation is deliberate and its result reaches the
 * screen, because the old code stops working the instant the server answers.
 * The member list is new; "(나)" is read off the access token's `sub` and is
 * for display only, so it is pinned here rather than anywhere that decides
 * permissions.
 *
 * The page never asks /auth/me: that answers 409 for an account in two teams.
 *
 * fireEvent rather than user-event, for the same reason as signup-page.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";

import { upcomingSundayOf } from "../lib/dates";
import TeamManagePage from "./team-manage-page";

const TEAM = { name: "작은샘골 찬양팀", churchName: "작은샘골사랑의교회" };
const LEADER_ONLY = "인도자만 할 수 있는 작업입니다.";

const MEMBERS = [
  { user_id: "u1", name: "이진성", role: "leader", joined_at: "2026-07-26T03:12:00" },
  { user_id: "u2", name: "김팀원", role: "member", joined_at: "2026-10-08T09:30:00" },
  { user_id: "u3", name: "박팀원", role: "member", joined_at: "2026-11-01T00:00:00" },
];

type Reply = { status?: number; body?: unknown };

/** Every request the page made, as "METHOD pathname", in call order. */
let requests: string[] = [];
/** The parsed JSON bodies of every POST /teams/t1/leader-handover, in call order. */
let handoverBodies: unknown[] = [];

function mockApi({
  code = "abcd2345",
  rotate,
  members = { body: MEMBERS },
  handover = { status: 204, body: null },
  handoverGate,
}: {
  code?: string;
  rotate?: Reply;
  members?: Reply;
  /** The answer to POST /teams/t1/leader-handover. */
  handover?: Reply;
  /** When given, the handover answer waits for this promise. */
  handoverGate?: Promise<void>;
} = {}) {
  requests = [];
  handoverBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://test.local");
      const method = init?.method ?? "GET";
      requests.push(`${method} ${url.pathname}`);
      let reply: Reply;
      if (url.pathname.endsWith("/teams/t1/join-code") && method === "GET") {
        reply = { body: { code } };
      } else if (url.pathname.endsWith("/teams/t1/join-code") && method === "POST") {
        reply = rotate ?? { body: {} };
      } else if (url.pathname.endsWith("/teams/t1/members") && method === "GET") {
        reply = members;
      } else if (url.pathname.endsWith("/teams/t1/leader-handover") && method === "POST") {
        handoverBodies.push(init?.body == null ? null : JSON.parse(String(init.body)));
        const answer = handover;
        const status = answer.status ?? 200;
        const response = { ok: status < 400, status, json: async () => answer.body } as Response;
        return (handoverGate ?? Promise.resolve()).then(() => response);
      } else {
        reply = { status: 404, body: { detail: "Not Found" } };
      }
      const status = reply.status ?? 200;
      return Promise.resolve({
        ok: status < 400,
        status,
        json: async () => reply.body,
      } as Response);
    })
  );
}

const posts = () => requests.filter((request) => request.startsWith("POST "));

const renderManagePage = (team: typeof TEAM | null = TEAM) =>
  render(
    <MemoryRouter>
      <TeamManagePage teamId="t1" team={team} />
    </MemoryRouter>
  );

const rotateButton = () => screen.getByRole("button", { name: "초대 코드 재발급" });
const copyButton = (name: string) => screen.getByRole("button", { name });

function base64Url(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** An access token shaped like the server's (HS256, sub = user id); the signature is never checked. */
function signInAs(userId: string) {
  const token = `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url({ sub: userId, type: "access" })}.signature`;
  localStorage.setItem("hymn_access_token", token);
}

/**
 * jsdom implements no Clipboard API, so the copy button has nothing to call
 * without this. Defined as configurable so afterEach can take it back off and
 * the next test starts from jsdom's real, empty navigator.
 */
function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}

/** Each text must appear after the one before it in the document. */
function expectInDocumentOrder(texts: Array<string | RegExp>) {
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
  localStorage.clear();
  Reflect.deleteProperty(navigator, "clipboard");
});

// AC-420 — church-page.test.tsx's nine leader tests, on the team's address.
describe("팀 초대 코드", () => {
  it("인도자면 그 팀의 join-code 에서 읽은 코드와 팀 이름 · 교회 이름을 보여줘야 한다 AC-420", async () => {
    mockApi();
    renderManagePage();

    expect(await screen.findByText("abcd2345")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "팀 초대 코드" })).toBeTruthy();
    expect(
      screen.getAllByText(
        (_, element) => element?.textContent === "작은샘골 찬양팀 · 작은샘골사랑의교회"
      )
    ).not.toHaveLength(0);
    expect(
      screen.getByText(
        "이 코드를 가진 사람은 누구나 이 팀에 팀원으로 합류할 수 있습니다. 외부에 노출됐다면 재발급해 주세요."
      )
    ).toBeTruthy();
    expect(
      requests.filter((r) => r.startsWith("GET ") && r.endsWith("/teams/t1/join-code"))
    ).toHaveLength(1);
  });

  it("team 을 모르면 팀 이름 · 교회 이름 줄을 생략해도 코드는 보여줘야 한다 AC-420", async () => {
    mockApi();
    renderManagePage(null);

    expect(await screen.findByText("abcd2345")).toBeTruthy();
    expect(screen.queryByText(/ · 작은샘골사랑의교회/)).toBeNull();
    expect(screen.queryByText(/null/)).toBeNull();
  });

  it("재발급 확인을 취소하면 요청을 보내지 않아야 한다 AC-420", async () => {
    mockApi({ rotate: { body: { code: "wxyz6789" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    await screen.findByText("이진성");
    vi.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(rotateButton());

    // Irreversible and immediate: everyone holding the old code loses access the
    // moment it succeeds, so a mis-click must not be enough.
    await waitFor(() => expect(screen.getByText("abcd2345")).toBeTruthy());
    expect(posts()).toHaveLength(0);
    // The page's whole traffic: the code once, the member list once.
    expect(requests).toHaveLength(2);
    expect(requests.some((r) => r.startsWith("GET ") && r.endsWith("/teams/t1/join-code"))).toBe(
      true
    );
    expect(requests.some((r) => r.startsWith("GET ") && r.endsWith("/teams/t1/members"))).toBe(
      true
    );
  });

  it("재발급 확인 문구에 교회가 아니라 지금 코드가 멈춘다는 말이 있어야 한다 AC-420", async () => {
    mockApi({ rotate: { body: { code: "wxyz6789" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(rotateButton());

    expect(confirm).toHaveBeenCalledWith(
      "초대 코드를 재발급하면 지금 코드는 즉시 사용할 수 없습니다. 계속할까요?"
    );
  });

  it("재발급에 성공하면 그 팀의 join-code 로 POST 하고 새 코드로 바꿔 보여줘야 한다 AC-420", async () => {
    mockApi({ rotate: { body: { code: "wxyz6789" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(rotateButton());

    expect(await screen.findByText("wxyz6789")).toBeTruthy();
    expect(screen.queryByText("abcd2345")).toBeNull();
    expect(posts()).toHaveLength(1);
    expect(posts()[0].endsWith("/teams/t1/join-code")).toBe(true);
  });

  it("코드를 복사하면 복사됐다고 알려야 한다 AC-420", async () => {
    const writeText = stubClipboard();
    mockApi();
    renderManagePage();
    await screen.findByText("abcd2345");

    fireEvent.click(copyButton("복사"));

    expect(await screen.findByRole("button", { name: "복사됨" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("abcd2345");
  });

  it("복사가 막히면 실패했다고 알리고 코드는 그대로 둬야 한다 AC-420", async () => {
    const writeText = stubClipboard();
    writeText.mockRejectedValue(new Error("blocked"));
    mockApi();
    renderManagePage();
    await screen.findByText("abcd2345");

    fireEvent.click(copyButton("복사"));

    expect(await screen.findByRole("button", { name: "복사 실패" })).toBeTruthy();
    expect(screen.getByText("abcd2345")).toBeTruthy();
  });

  it("재발급하면 복사됨 표시가 사라져야 한다 AC-420", async () => {
    stubClipboard();
    mockApi({ rotate: { body: { code: "wxyz6789" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    fireEvent.click(copyButton("복사"));
    await screen.findByRole("button", { name: "복사됨" });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(rotateButton());

    await screen.findByText("wxyz6789");
    expect(copyButton("복사")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "복사됨" })).toBeNull();
  });

  it("재발급하지 않는 한 복사됨 표시는 유지돼야 한다 AC-420", async () => {
    stubClipboard();
    mockApi({ rotate: { body: { code: "wxyz6789" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    fireEvent.click(copyButton("복사"));
    await screen.findByRole("button", { name: "복사됨" });
    vi.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(rotateButton());

    await waitFor(() => expect(screen.getByText("abcd2345")).toBeTruthy());
    expect(copyButton("복사됨")).toBeTruthy();
  });

  it("재발급이 거부되면 이유를 보여주고 옛 코드를 그대로 둬야 한다 AC-420", async () => {
    mockApi({ rotate: { status: 403, body: { detail: LEADER_ONLY } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(rotateButton());

    expect(await screen.findByText(LEADER_ONLY)).toBeTruthy();
    // Nothing changed server-side, so showing anything else would be a lie.
    expect(screen.getByText("abcd2345")).toBeTruthy();
  });

  it("재발급은 됐는데 코드를 못 읽으면 새로고침을 안내해야 한다 AC-420", async () => {
    mockApi({ rotate: { body: { code: 12345 } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(rotateButton());

    expect(
      await screen.findByText("코드는 재발급됐지만 화면에 표시하지 못했습니다. 새로고침해 주세요.")
    ).toBeTruthy();
  });
});

// AC-12 · AC-13 — the invite link beside the code (F-3c, W19).
describe("초대 링크 복사", () => {
  const linkButton = (name: string) => screen.getByRole("button", { name });

  it("AC-12 [초대 링크 복사] 는 origin/join/<코드> 를, 기존 [복사] 는 코드만 복사해야 한다", async () => {
    const writeText = stubClipboard();
    mockApi();
    renderManagePage();
    await screen.findByText("abcd2345");

    fireEvent.click(linkButton("초대 링크 복사"));

    expect(await screen.findByRole("button", { name: "링크 복사됨" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/join/abcd2345`);
    // The code's own button is untouched by the link one.
    expect(copyButton("복사")).toBeTruthy();

    fireEvent.click(copyButton("복사"));

    expect(await screen.findByRole("button", { name: "복사됨" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith("abcd2345");
  });

  it("AC-12 링크 복사가 막히면 실패를 알리고 코드는 그대로 둬야 한다", async () => {
    const writeText = stubClipboard();
    writeText.mockRejectedValue(new Error("blocked"));
    mockApi();
    renderManagePage();
    await screen.findByText("abcd2345");

    fireEvent.click(linkButton("초대 링크 복사"));

    expect(await screen.findByRole("button", { name: "링크 복사 실패" })).toBeTruthy();
    expect(screen.getByText("abcd2345")).toBeTruthy();
  });

  it("AC-12 링크 버튼은 요청을 보내지 않아야 한다", async () => {
    stubClipboard();
    mockApi();
    renderManagePage();
    await screen.findByText("abcd2345");
    await screen.findByText("팀원 3명");

    fireEvent.click(linkButton("초대 링크 복사"));
    await screen.findByRole("button", { name: "링크 복사됨" });

    expect(requests).toHaveLength(2);
    expect(posts()).toHaveLength(0);
  });

  it("AC-13 재발급 뒤에는 새 코드의 링크를 복사하고 링크 복사됨 표시는 처음으로 돌아가야 한다", async () => {
    const writeText = stubClipboard();
    mockApi({ rotate: { body: { code: "zzzz7777" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    fireEvent.click(linkButton("초대 링크 복사"));
    await screen.findByRole("button", { name: "링크 복사됨" });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(rotateButton());
    await screen.findByText("zzzz7777");

    // A "copied" left over from the dead code would read as "the new link is on
    // your clipboard".
    expect(screen.queryByRole("button", { name: "링크 복사됨" })).toBeNull();
    expect(linkButton("초대 링크 복사")).toBeTruthy();

    fireEvent.click(linkButton("초대 링크 복사"));

    expect(await screen.findByRole("button", { name: "링크 복사됨" })).toBeTruthy();
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/join/zzzz7777`);
    expect(writeText.mock.calls.map(([text]) => text)).toEqual([
      `${window.location.origin}/join/abcd2345`,
      `${window.location.origin}/join/zzzz7777`,
    ]);
  });

  it("AC-13 재발급을 취소하면 링크 복사됨 표시가 남아야 한다", async () => {
    stubClipboard();
    mockApi({ rotate: { body: { code: "zzzz7777" } } });
    renderManagePage();
    await screen.findByText("abcd2345");
    fireEvent.click(linkButton("초대 링크 복사"));
    await screen.findByRole("button", { name: "링크 복사됨" });
    vi.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(rotateButton());

    await waitFor(() => expect(screen.getByText("abcd2345")).toBeTruthy());
    expect(linkButton("링크 복사됨")).toBeTruthy();
  });
});

// AC-420 — the member list (new in W19).
describe("팀원 목록", () => {
  it("members 가 3명이면 인원수와 순서 그대로 이름 · 역할 · 합류일을 보여줘야 한다 AC-420", async () => {
    signInAs("u2");
    mockApi();
    renderManagePage();

    expect(await screen.findByText("팀원 3명")).toBeTruthy();
    expectInDocumentOrder([/이진성/, /김팀원/, /박팀원/]);
    expectInDocumentOrder(["2026-07-26 합류", "2026-10-08 합류", "2026-11-01 합류"]);
    expectInDocumentOrder([/이진성/, "2026-07-26 합류", /김팀원/, "2026-10-08 합류"]);
    expect(screen.getAllByText("인도자")).toHaveLength(1);
    expect(screen.getAllByText("팀원")).toHaveLength(2);
  });

  it("access token 의 sub 와 같은 행에만 (나) 를 붙여야 한다 AC-420", async () => {
    signInAs("u2");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");

    const marks = screen.getAllByText(/\(나\)/);
    expect(marks).toHaveLength(1);
    // Walk up from the mark to the smallest element that names a member: it
    // must be 김팀원's row and nobody else's.
    let row: HTMLElement | null = marks[0];
    while (row && !row.textContent?.includes("김팀원")) row = row.parentElement;
    expect(row).not.toBeNull();
    expect(row?.textContent).not.toContain("이진성");
    expect(row?.textContent).not.toContain("박팀원");
  });

  it("token 의 sub 가 목록에 없거나 token 이 없으면 (나) 를 붙이지 않아야 한다 AC-420", async () => {
    signInAs("someone-else");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");
    expect(screen.queryByText(/\(나\)/)).toBeNull();
    cleanup();

    localStorage.clear();
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");
    expect(screen.queryByText(/\(나\)/)).toBeNull();
  });

  it("/auth/me 는 한 번도 부르지 않아야 한다 AC-420", async () => {
    signInAs("u2");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");
    await screen.findByText("abcd2345");

    expect(requests.filter((r) => r.includes("/auth/"))).toHaveLength(0);
  });
});

// AC-17 … AC-21 — handing the team to one of its members (F4-07).
const HANDOVER_BUTTON = /님에게 인도자 넘기기$/;
const handoverButton = (name: string) =>
  screen.getByRole("button", { name: `${name}님에게 인도자 넘기기` });
const handoverPosts = () =>
  posts().filter((request) => request.endsWith("/teams/t1/leader-handover"));

/** The manage page at its address, beside a marker for the conti it may move to. */
function ContiMarker() {
  const { week } = useParams();
  return <p data-testid="conti-marker">{`콘티 ${week}`}</p>;
}

const renderManageRoute = () =>
  render(
    <MemoryRouter initialEntries={["/teams/t1/manage"]}>
      <Routes>
        <Route path="/teams/t1/manage" element={<TeamManagePage teamId="t1" team={TEAM} />} />
        <Route path="/teams/t1/conti/:week" element={<ContiMarker />} />
      </Routes>
    </MemoryRouter>
  );

describe("인도자 넘기기", () => {
  // AC-17
  it("AC-17 인도자로 보면 팀원 행마다 버튼이 있고 인도자인 나의 행에는 없어야 한다", async () => {
    signInAs("u1");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");

    const names = screen
      .getAllByRole("button", { name: HANDOVER_BUTTON })
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["김팀원님에게 인도자 넘기기", "박팀원님에게 인도자 넘기기"]);
    expect(handoverButton("김팀원").textContent).toContain("인도자 넘기기");
  });

  // AC-17
  it("AC-17 내가 팀원 목록의 팀원이면 내 행에는 버튼이 없어야 한다", async () => {
    signInAs("u2");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");

    expect(screen.queryByRole("button", { name: "김팀원님에게 인도자 넘기기" })).toBeNull();
    expect(handoverButton("박팀원")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "이진성님에게 인도자 넘기기" })).toBeNull();
  });

  // AC-18
  it("AC-18 확인을 취소하면 넘기기 요청을 보내지 않아야 한다", async () => {
    signInAs("u1");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(handoverButton("김팀원"));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      "김팀원님에게 인도자를 넘기면 나는 팀원이 되어 팀 관리 · 곡 올리기를 할 수 없습니다. 계속할까요?"
    );
    await waitFor(() => expect(handoverButton("김팀원")).toBeTruthy());
    expect(posts()).toHaveLength(0);
    expect(requests).toHaveLength(2);
  });

  // AC-19
  it("AC-19 확인하고 204 면 u2 를 본문에 담아 한 번 POST 하고 다가오는 주일의 콘티로 이동해야 한다", async () => {
    signInAs("u1");
    mockApi();
    renderManageRoute();
    await screen.findByText("팀원 3명");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(handoverButton("김팀원"));

    const marker = await screen.findByTestId("conti-marker");
    expect(marker.textContent).toBe(`콘티 ${upcomingSundayOf()}`);
    expect(handoverPosts()).toHaveLength(1);
    expect(posts()).toHaveLength(1);
    expect(handoverBodies).toEqual([{ user_id: "u2" }]);
    expect(screen.queryByText("팀원 3명")).toBeNull();
  });

  // AC-20
  it.each([
    [409, "이미 인도자인 팀원입니다."],
    [404, "팀원을 찾을 수 없습니다."],
  ])(
    "AC-20 %i 이면 실패 제목과 서버 문구를 보이고 화면에 머물며 버튼이 다시 눌려야 한다",
    async (status, detail) => {
      signInAs("u1");
      mockApi({ handover: { status, body: { detail } } });
      renderManageRoute();
      await screen.findByText("팀원 3명");
      vi.spyOn(window, "confirm").mockReturnValue(true);

      fireEvent.click(handoverButton("김팀원"));

      expect(await screen.findByText("인도자 넘기기 실패")).toBeTruthy();
      expect(screen.getByText(detail)).toBeTruthy();
      expect(screen.queryByTestId("conti-marker")).toBeNull();
      expect(screen.getByText("팀원 3명")).toBeTruthy();
      await waitFor(() =>
        expect((handoverButton("김팀원") as HTMLButtonElement).disabled).toBe(false)
      );
      expect((handoverButton("박팀원") as HTMLButtonElement).disabled).toBe(false);
      expect(handoverPosts()).toHaveLength(1);

      // Enabled for real: a second attempt reaches the server again.
      fireEvent.click(handoverButton("김팀원"));
      await waitFor(() => expect(handoverPosts()).toHaveLength(2));
    }
  );

  // AC-20
  it("AC-20 실패하기 전에는 실패 알림이 없어야 한다", async () => {
    signInAs("u1");
    mockApi();
    renderManagePage();
    await screen.findByText("팀원 3명");

    expect(screen.queryByText("인도자 넘기기 실패")).toBeNull();
  });

  // AC-21
  it("AC-21 응답을 기다리는 동안 모든 넘기기 버튼이 막히고 다시 눌러도 POST 는 한 번이어야 한다", async () => {
    signInAs("u1");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockApi({
      handover: { status: 409, body: { detail: "이미 인도자인 팀원입니다." } },
      handoverGate: gate,
    });
    renderManagePage();
    await screen.findByText("팀원 3명");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(handoverButton("김팀원"));
    await waitFor(() => expect(handoverPosts()).toHaveLength(1));

    const kim = handoverButton("김팀원") as HTMLButtonElement;
    const park = handoverButton("박팀원") as HTMLButtonElement;
    expect(kim.disabled).toBe(true);
    expect(park.disabled).toBe(true);
    expect(kim.textContent).toContain("넘기는 중...");
    expect(park.textContent).not.toContain("넘기는 중...");

    fireEvent.click(kim);
    fireEvent.click(park);
    expect(handoverPosts()).toHaveLength(1);
    expect(confirm).toHaveBeenCalledTimes(1);

    release();
    expect(await screen.findByText("인도자 넘기기 실패")).toBeTruthy();
    expect(handoverPosts()).toHaveLength(1);
  });
});
