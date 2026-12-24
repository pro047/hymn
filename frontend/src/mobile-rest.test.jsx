/**
 * @vitest-environment jsdom
 *
 * M11 11.4: the account, my posts, team management, the signed-out screens and
 * creating a team below 768px. Whole-app renders over a fake server. Pixels
 * (AC-2, AC-10, AC-12, AC-16, AC-19, AC-23) are measured on captures.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";

import App from "./App";
import { forgetTeam } from "./lib/last-team";
import { PASSWORD_RULE_HINT } from "./lib/validation/auth-schema";

const TOKEN = `h.${btoa(JSON.stringify({ sub: "u-me" }))}.s`;
const MANAGE = "/teams/t1/manage";

const team = (id, role, name, church = "작은샘골사랑의교회") => ({
  id,
  name,
  church_id: `c-${id}`,
  church_name: church,
  role,
});
const T1 = team("t1", "leader", "찬양팀");
const T2 = team("t2", "member", "청년부 찬양팀", "큰샘교회");

const MEMBERS = [
  { user_id: "u-drum", name: "드럼", role: "member", joined_at: "2026-03-01T09:00:00" },
  { user_id: "u-dawn", name: "새벽", role: "member", joined_at: "2026-11-08T09:00:00" },
  { user_id: "u-me", name: "진성", role: "leader", joined_at: "2026-01-01T09:00:00" },
];

const post = (id, extra = {}) => ({
  id,
  title: `글 ${id}`,
  worship_date: "2026-12-20",
  season: null,
  author_nickname: "찬양",
  song_count: 4,
  first_song_titles: ["가", "나", "다"],
  is_mine: true,
  created_at: "2026-12-01T09:00:00Z",
  ...extra,
});
const POSTS = [post("p1"), post("p2", { season: "christmas", worship_date: "2025-12-25" })];

const reply = (status, body) =>
  Promise.resolve({
    ok: status < 400,
    status,
    headers: new Headers(),
    json: async () => body,
  });
/** A reply the test sends when it likes. */
function held() {
  let send;
  const promise = new Promise((resolve) => (send = resolve));
  return { promise, send: (status, body) => act(async () => send(await reply(status, body))) };
}

let calls;

/** `route(path, method)` answers first; undefined falls through to the defaults. */
function fakeServer({ teams = [T1, T2], posts = POSTS, route = () => undefined } = {}) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const url = new URL(String(input), "http://test");
      const path = url.pathname.replace(/^\/(undefined|api)(?=\/)/, "");
      const method = init.method ?? "GET";
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
      const custom = route(path, method);
      if (custom !== undefined) return custom;
      if (path === "/teams") return reply(200, teams);
      if (path === "/auth/nickname") return reply(200, { nickname: "찬양" });
      if (path === "/conti-posts/mine") return reply(200, { posts });
      const opened = path.match(/^\/conti-posts\/([^/]+)$/);
      if (opened) {
        return reply(200, {
          ...post(opened[1]),
          title: `상세 ${opened[1]}`,
          songs: [{ order_no: 1, title: "첫 곡" }],
          reported_by_me: false,
        });
      }
      if (/\/join-code$/.test(path)) return reply(200, { code: "abcd2345" });
      if (/\/members$/.test(path)) return reply(200, MEMBERS);
      return reply(500, { detail: "고장" });
    })
  );
}

function stubWidth(width) {
  let current = width;
  const listeners = new Set();
  vi.stubGlobal("matchMedia", (query) => {
    const min = Number(query.match(/min-width: (\d+)rem/)[1]) * 16;
    return {
      get matches() {
        return current >= min;
      },
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
  });
  return (next) =>
    act(() => {
      current = next;
      listeners.forEach((listener) => listener());
    });
}

let setWidth;
let router;

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
async function open(entry, options) {
  fakeServer(options);
  router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  await settle();
}
const signOut = () => localStorage.removeItem("hymn_access_token");
const address = () => router.state.location.pathname + router.state.location.search;
const main = () => within(screen.getByRole("main"));
const topBar = () => within(screen.getAllByRole("banner")[0]);
const dialog = () => screen.queryByRole("dialog");
const button = (name) => screen.queryByRole("button", { name });
const press = async (name) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
const pick = async (name) => {
  fireEvent.click(within(dialog()).getByRole("button", { name }));
  await settle();
};
const type = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (method) => calls.filter((call) => call.method === method);
const headings = () =>
  main()
    .getAllByRole("heading")
    .map((heading) => heading.textContent);
/** The elements come in this order on the page. */
const inOrder = (elements) =>
  elements.every(
    (element, i) =>
      i === 0 ||
      Boolean(elements[i - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
  );

beforeEach(() => {
  localStorage.setItem("hymn_access_token", TOKEN);
  setWidth = stubWidth(390);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  forgetTeam();
});

describe("계정 설정", () => {
  it.each([
    ["/account", "계정 설정"],
    ["/account?tab=posts", "내 글"],
  ])("AC-1 %s 를 열면 맨 위 제목이 %s 이고 탭 줄이 없어야 한다", async (path, title) => {
    await open(path);

    expect(topBar().getByText(title)).toBeTruthy();
    expect(screen.queryByText("마이페이지")).toBeNull();
    for (const role of ["tablist", "tab", "tabpanel"]) {
      expect(screen.queryAllByRole(role, { hidden: true })).toEqual([]);
    }
  });

  it("AC-1 주소가 고른 쪽만 보여야 한다", async () => {
    await open("/account?tab=posts");
    expect(screen.getByRole("list", { name: "내 글" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "비밀번호 변경" })).toBeNull();

    await act(() => router.navigate("/account"));
    expect(screen.queryByRole("list", { name: "내 글" })).toBeNull();
    expect(screen.getByRole("heading", { name: "비밀번호 변경" })).toBeTruthy();
  });

  it("AC-2 닉네임·내 팀·비밀번호 변경·탈퇴가 이 순서여야 한다", async () => {
    await open("/account");

    expect(headings()).toEqual(["닉네임", "내 팀", "비밀번호 변경"]);
    expect(
      inOrder([
        screen.getByRole("textbox", { name: "닉네임" }),
        screen.getByLabelText("초대 코드로 합류"),
        screen.getByLabelText("현재 비밀번호"),
        button("탈퇴"),
      ])
    ).toBe(true);
  });

  it("AC-3 내 팀에 팀마다 이름·역할·교회가 있고 팀 만들기, 합류가 이어져야 한다", async () => {
    await open("/account");

    const rows = main().getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "찬양팀인도자작은샘골사랑의교회",
      "청년부 찬양팀팀원큰샘교회",
    ]);
    const create = main().getByRole("link", { name: "팀 만들기" });
    expect(create.getAttribute("href")).toBe("/create-team");
    expect(inOrder([rows[1], create, screen.getByLabelText("초대 코드로 합류")])).toBe(true);
  });

  it("AC-3 팀이 0개여도 팀 만들기와 합류가 있어야 한다", async () => {
    await open("/account", { teams: [] });

    expect(main().queryAllByRole("listitem")).toEqual([]);
    expect(main().getByRole("link", { name: "팀 만들기" })).toBeTruthy();
    expect(screen.getByLabelText("초대 코드로 합류")).toBeTruthy();
  });

  it("AC-4 닉네임을 저장하면 같은 요청을 보내고 결과를 알려야 한다", async () => {
    let status = 200;
    await open("/account", {
      route: (path, method) =>
        path === "/auth/nickname" && method === "PUT"
          ? reply(status, status === 200 ? { nickname: "새이름" } : { detail: "닉네임 고장" })
          : undefined,
    });

    fireEvent.change(screen.getByRole("textbox", { name: "닉네임" }), {
      target: { value: "새이름" },
    });
    await press("저장");
    expect(sent("PUT")).toEqual([
      { method: "PUT", path: "/auth/nickname", body: { nickname: "새이름" } },
    ]);
    expect(screen.getByText("저장했습니다.")).toBeTruthy();

    status = 500;
    await press("저장");
    expect(screen.queryByText("저장했습니다.")).toBeNull();
    expect(screen.getByText("닉네임 고장")).toBeTruthy();
  });

  it("AC-4 합류하면 같은 요청을 보내고 팀이 목록에 더해져야 한다", async () => {
    await open("/account", {
      route: (path) =>
        path === "/teams/join" ? reply(201, team("t3", "member", "새벽팀")) : undefined,
    });

    type("초대 코드로 합류", "abcd2345");
    await press("합류");

    expect(sent("POST")).toEqual([
      { method: "POST", path: "/teams/join", body: { join_code: "abcd2345" } },
    ]);
    expect(screen.getByText('"새벽팀"에 팀원으로 합류했습니다.')).toBeTruthy();
    expect(main().getAllByRole("listitem")).toHaveLength(3);
  });

  it("AC-4 합류가 거절되면 문구를 보이고 쓰던 코드를 남겨야 한다", async () => {
    await open("/account", {
      route: (path) =>
        path === "/teams/join" ? reply(403, { detail: "없는 코드입니다." }) : undefined,
    });

    type("초대 코드로 합류", "abcd2345");
    await press("합류");

    expect(screen.getByRole("alert").textContent).toBe("없는 코드입니다.");
    expect(screen.getByLabelText("초대 코드로 합류").value).toBe("abcd2345");
  });

  const typePasswords = () => {
    type("현재 비밀번호", "OldPassw0rd");
    type("새 비밀번호", "NewPassw0rd");
    type("새 비밀번호 확인", "NewPassw0rd");
  };

  it("AC-4 비밀번호를 바꾸면 같은 요청을 보내고 로그인에서 알려야 한다", async () => {
    await open("/account", {
      route: (path) => (path === "/auth/password" ? reply(204) : undefined),
    });

    typePasswords();
    await press("비밀번호 변경");

    expect(sent("POST")).toEqual([
      {
        method: "POST",
        path: "/auth/password",
        body: { current_password: "OldPassw0rd", new_password: "NewPassw0rd" },
      },
    ]);
    expect(address()).toBe("/login");
    expect(screen.getByRole("alert").textContent).toContain("변경 완료");
  });

  it("AC-4 비밀번호 변경이 실패하면 변경 실패를 보이고 화면에 남아야 한다", async () => {
    await open("/account", {
      route: (path) =>
        path === "/auth/password" ? reply(500, { detail: "변경 고장" }) : undefined,
    });
    expect(screen.getByText(PASSWORD_RULE_HINT)).toBeTruthy();

    typePasswords();
    await press("비밀번호 변경");

    expect(screen.getByRole("alert").textContent).toBe("변경 실패변경 고장");
    expect(address()).toBe("/account");
  });

  it("AC-4 탈퇴는 확인 문구를 넣어야만 보내고, 성공하면 로그인으로 가야 한다", async () => {
    await open("/account", {
      route: (path) => (path === "/auth/withdraw" ? reply(204) : undefined),
    });

    await press("탈퇴");
    expect(screen.getByText("되돌릴 수 없습니다.")).toBeTruthy();
    expect(headings()).toEqual(["닉네임", "내 팀", "비밀번호 변경", "탈퇴"]);
    expect(button("탈퇴하기").disabled).toBe(true);
    expect(sent("POST")).toEqual([]);

    type("확인을 위해 '탈퇴'를 입력해 주세요", "탈퇴");
    await press("탈퇴하기");

    expect(sent("POST")).toEqual([
      { method: "POST", path: "/auth/withdraw", body: { confirm: "탈퇴" } },
    ]);
    expect(address()).toBe("/login");
  });

  it("AC-4 탈퇴를 취소하면 처음으로, 실패하면 탈퇴 실패가 보여야 한다", async () => {
    await open("/account", {
      route: (path) =>
        path === "/auth/withdraw" ? reply(500, { detail: "탈퇴 고장" }) : undefined,
    });

    await press("탈퇴");
    await press("취소");
    expect(screen.queryByText("되돌릴 수 없습니다.")).toBeNull();

    await press("탈퇴");
    type("확인을 위해 '탈퇴'를 입력해 주세요", "탈퇴");
    await press("탈퇴하기");
    expect(screen.getByRole("alert").textContent).toBe("탈퇴 실패탈퇴 고장");
  });

  it("AC-5 메인으로 링크가 없어야 한다", async () => {
    await open("/account");

    expect(screen.queryByRole("link", { name: "메인으로" })).toBeNull();
  });
});

describe("내 글", () => {
  const POSTS_AT = "/account?tab=posts";
  const rows = () => within(screen.getByRole("list", { name: "내 글" })).getAllByRole("listitem");
  const lines = (row) =>
    [...within(row).getByRole("link").children].map((line) => line.textContent);

  it("AC-6 제목·곡 미리보기·연도 있는 예배일과 곡 수가 세 줄이어야 한다", async () => {
    await open(POSTS_AT);

    expect(rows().map(lines)).toEqual([
      ["글 p1", "가 · 나 · 다 …", "2026년 12월 20일 · 4곡"],
      ["글 p2", "가 · 나 · 다 …", "2025년 12월 25일 · 4곡"],
    ]);
  });

  it("AC-6 절기가 있는 글만 제목 앞에 절기 표시가 있어야 한다", async () => {
    await open(POSTS_AT);
    const [plain, christmas] = rows();

    expect(within(plain).queryByRole("img")).toBeNull();
    const dot = within(christmas).getByRole("img", { name: "성탄절" });
    expect(inOrder([dot, within(christmas).getByText("글 p2")])).toBe(true);
  });

  it("AC-7 글을 누르면 게시판에서 그 글이 열려야 한다", async () => {
    await open(POSTS_AT);

    fireEvent.click(within(rows()[1]).getByRole("link"));
    await settle();

    expect(address()).toBe("/board");
    expect(calls.some((call) => call.path === "/conti-posts/p2")).toBe(true);
    expect(screen.getByText("상세 p2")).toBeTruthy();
  });

  it("AC-8 ⋮ 의 삭제가 확인 창을 열고, 확인해야 지워져야 한다", async () => {
    await open(POSTS_AT, {
      route: (_path, method) => (method === "DELETE" ? reply(204) : undefined),
    });
    expect(button("삭제")).toBeNull();

    await press("글 p1 메뉴");
    expect(within(dialog()).getByText("글 p1")).toBeTruthy();
    const items = within(dialog()).getAllByRole("button");
    expect(items.map((item) => item.textContent)).toEqual(["삭제"]);
    expect(items[0].className).toContain("text-danger");

    await pick("삭제");
    expect(dialog().textContent).toContain("‘글 p1’을 게시판에서 삭제합니다.");
    expect(sent("DELETE")).toEqual([]);

    await pick("삭제");
    expect(sent("DELETE").map((call) => call.path)).toEqual(["/conti-posts/p1"]);
    expect(dialog()).toBeNull();
    expect(rows().map((row) => lines(row)[0])).toEqual(["글 p2"]);
  });

  it("AC-9 게시한 콘티·예배일 최신순 줄이 없어야 한다", async () => {
    await open(POSTS_AT);

    expect(screen.queryByText("게시한 콘티")).toBeNull();
    expect(screen.queryByText("예배일 최신순")).toBeNull();
    expect(main().queryByText("2")).toBeNull();
  });

  it("AC-9 글이 0개면 올린 콘티 없음과 게시판 링크가 보여야 한다", async () => {
    await open(POSTS_AT, { posts: [] });

    expect(screen.getByText("올린 콘티 없음")).toBeTruthy();
    expect(screen.getByRole("link", { name: "게시판에 콘티 올리기" }).getAttribute("href")).toBe(
      "/board"
    );
  });

  it("AC-9 불러오는 중과 실패를 알려야 한다", async () => {
    const answer = held();
    await open(POSTS_AT, {
      route: (path) => (path === "/conti-posts/mine" ? answer.promise : undefined),
    });
    expect(main().getByText("불러오는 중…")).toBeTruthy();

    await answer.send(500, { detail: "내 글 고장" });
    expect(main().queryByText("불러오는 중…")).toBeNull();
    expect(main().getByText("내 글 고장")).toBeTruthy();
  });

  it("AC-9 이미 지워진 글이면 그렇게 알리고 목록에서 빼야 한다", async () => {
    await open(POSTS_AT, {
      route: (_path, method) => (method === "DELETE" ? reply(404, { detail: "없음" }) : undefined),
    });

    await press("글 p1 메뉴");
    await pick("삭제");
    await pick("삭제");

    expect(screen.getByRole("status").textContent).toBe("‘글 p1’ 글은 이미 게시판에 없습니다.");
    expect(rows()).toHaveLength(1);
  });
});

describe("팀 관리", () => {
  const memberRows = () => main().getAllByRole("listitem");
  const menus = () =>
    main()
      .getAllByRole("button")
      .filter((item) => item.getAttribute("aria-haspopup") === "dialog");

  it("AC-11 팀 초대 코드, 팀원 N명 순서이고 팀·교회 이름은 맨 위 줄에만 있어야 한다", async () => {
    await open(MANAGE);

    expect(headings()).toEqual(["팀 초대 코드", "팀원 3명"]);
    expect(topBar().getByText("찬양팀")).toBeTruthy();
    expect(topBar().getByText("작은샘골사랑의교회")).toBeTruthy();
    expect(main().queryByText(/찬양팀/)).toBeNull();
    expect(main().queryByText(/작은샘골/)).toBeNull();
  });

  it("AC-12 코드·복사·링크 복사·안내·재발급이 이 순서로 있고 채운 버튼은 링크 복사뿐이어야 한다", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await open(MANAGE);

    const buttons = [button("복사"), button("초대 링크 복사"), button("초대 코드 재발급")];
    expect(
      inOrder([
        screen.getByText("abcd2345"),
        buttons[0],
        buttons[1],
        screen.getByText(/이 코드를 가진 사람은 누구나/),
        buttons[2],
      ])
    ).toBe(true);
    expect(buttons.map((item) => item.className.split(" ").includes("bg-accent"))).toEqual([
      false,
      true,
      false,
    ]);

    await press("복사");
    await press("초대 링크 복사");
    expect(writeText.mock.calls).toEqual([
      ["abcd2345"],
      [`${window.location.origin}/join/abcd2345`],
    ]);
    expect(button("복사됨")).toBeTruthy();
    expect(button("링크 복사됨")).toBeTruthy();
  });

  it("AC-13 이름·역할이 한 줄, 합류한 날이 그 아래이고 나에게만 (나)가 있어야 한다", async () => {
    await open(MANAGE);

    expect(
      memberRows().map((row) => [...row.firstElementChild.children].map((line) => line.textContent))
    ).toEqual([
      ["드럼팀원", "2026-03-01 합류"],
      ["새벽팀원", "2026-11-08 합류"],
      ["진성(나)인도자", "2026-01-01 합류"],
    ]);
  });

  it("AC-14 내가 아닌 팀원에게만 ⋮ 가 있고 이름과 인도자 넘기기가 보여야 한다", async () => {
    await open(MANAGE);
    expect(menus().map((item) => item.getAttribute("aria-label"))).toEqual([
      "드럼 메뉴",
      "새벽 메뉴",
    ]);
    expect(button("인도자 넘기기")).toBeNull();

    await press("새벽 메뉴");

    expect(within(dialog()).getByText("새벽")).toBeTruthy();
    expect(
      within(dialog())
        .getAllByRole("button")
        .map((item) => item.textContent)
    ).toEqual(["인도자 넘기기"]);
  });

  it("AC-14 확인을 거절하면 넘기지 않아야 한다", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await open(MANAGE);

    await press("새벽 메뉴");
    await pick("인도자 넘기기");

    expect(confirm.mock.calls[0][0]).toContain("새벽님에게 인도자를 넘기면");
    expect(sent("POST")).toEqual([]);
  });

  it("AC-14 넘기는 동안 모든 ⋮ 가 잠기고, 성공하면 콘티로 가야 한다", async () => {
    vi.stubGlobal("confirm", () => true);
    const answer = held();
    await open(MANAGE, {
      route: (_path, method) => (method === "POST" ? answer.promise : undefined),
    });

    await press("새벽 메뉴");
    await pick("인도자 넘기기");
    expect(sent("POST").map((call) => call.body)).toEqual([{ user_id: "u-dawn" }]);
    expect(menus().map((item) => item.disabled)).toEqual([true, true]);

    await answer.send(204);
    await settle();
    expect(address()).toMatch(/^\/teams\/t1\/conti\/\d{4}-\d{2}-\d{2}$/);
  });

  it("AC-15 넘기기가 실패하면 알리고 ⋮ 를 다시 풀어야 한다", async () => {
    vi.stubGlobal("confirm", () => true);
    await open(MANAGE, {
      route: (_path, method) =>
        method === "POST" ? reply(409, { detail: "넘기기 고장" }) : undefined,
    });

    await press("드럼 메뉴");
    await pick("인도자 넘기기");

    expect(screen.getByRole("alert").textContent).toBe("인도자 넘기기 실패넘기기 고장");
    expect(menus().map((item) => item.disabled)).toEqual([false, false]);
  });

  it("AC-15 재발급은 확인을 받고, 하는 동안 잠기고, 새 코드를 보여야 한다", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const answer = held();
    await open(MANAGE, {
      route: (_path, method) => (method === "POST" ? answer.promise : undefined),
    });

    await press("초대 코드 재발급");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent("POST")).toEqual([]);

    confirm.mockReturnValue(true);
    await press("초대 코드 재발급");
    expect(button("재발급 중...").disabled).toBe(true);

    await answer.send(200, { code: "wxyz6789" });
    expect(screen.getByText("wxyz6789")).toBeTruthy();
    expect(screen.queryByText("abcd2345")).toBeNull();
    expect(button("초대 코드 재발급").disabled).toBe(false);
  });

  it("AC-15 재발급이 실패하면 알리고 지금 코드를 남겨야 한다", async () => {
    vi.stubGlobal("confirm", () => true);
    await open(MANAGE, {
      route: (_path, method) =>
        method === "POST" ? reply(500, { detail: "재발급 고장" }) : undefined,
    });

    await press("초대 코드 재발급");

    expect(screen.getByRole("alert").textContent).toBe("재발급 실패재발급 고장");
    expect(screen.getByText("abcd2345")).toBeTruthy();
  });

  it("AC-15 코드와 팀원을 못 불러오면 각각 알려야 한다", async () => {
    await open(MANAGE, {
      route: (path) =>
        /join-code$/.test(path)
          ? reply(500, { detail: "코드 고장" })
          : /members$/.test(path)
            ? reply(500, { detail: "팀원 고장" })
            : undefined,
    });

    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "불러오기 실패코드 고장",
      "팀원 목록 실패팀원 고장",
    ]);
  });

  it("AC-15 불러오는 동안 그렇게 보여야 한다", async () => {
    const never = new Promise(() => {});
    await open(MANAGE, {
      route: (path) => (/(join-code|members)$/.test(path) ? never : undefined),
    });

    expect(main().getByText("불러오는 중...")).toBeTruthy();
    expect(main().getByText("팀원을 불러오는 중...")).toBeTruthy();
  });
});

describe("로그인 전 화면", () => {
  const loginParts = () => [
    screen.getByLabelText("이메일"),
    screen.getByLabelText("비밀번호"),
    button("로그인"),
    screen.getByRole("link", { name: "비밀번호를 잊으셨나요?" }),
    screen.getByRole("link", { name: "회원가입" }),
  ];
  const signIn = async () => {
    type("이메일", "a@b.co");
    type("비밀번호", "Passw0rdX");
    await press("로그인");
  };

  it("AC-17 이메일·비밀번호·로그인·비밀번호 찾기·회원가입 순서여야 한다", async () => {
    signOut();
    await open("/login");

    expect(inOrder(loginParts())).toBe(true);
  });

  it("AC-17 로그인이 실패하면 알림이 로그인 버튼 바로 위에 보여야 한다", async () => {
    signOut();
    await open("/login", {
      route: (path) => (path === "/auth/login" ? reply(401, { detail: "틀렸습니다." }) : undefined),
    });

    await signIn();

    expect(sent("POST")).toEqual([
      { method: "POST", path: "/auth/login", body: { email: "a@b.co", password: "Passw0rdX" } },
    ]);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("로그인 실패틀렸습니다.");
    expect(alert.nextElementSibling).toBe(button("로그인"));
  });

  it("AC-24 초대 링크의 로그인·회원가입은 한 줄씩 버튼이고 로그인만 채워져야 한다", async () => {
    signOut();
    await open("/join/abcd2345");
    const links = ["로그인", "회원가입"].map((name) => screen.getByRole("link", { name }));

    expect(inOrder(links)).toBe(true);
    expect(links.map((link) => link.className.includes("w-full"))).toEqual([true, true]);
    expect(links.map((link) => link.className.includes("bg-accent"))).toEqual([true, false]);
  });

  it("AC-18 초대 코드가 로그인·회원가입 사이와 로그인 뒤까지 이어져야 한다", async () => {
    signOut();
    await open("/join/abcd2345", {
      route: (path) =>
        path === "/auth/login"
          ? reply(200, { tokens: { access_token: TOKEN, refresh_token: "r" } })
          : path === "/teams/join"
            ? new Promise(() => {})
            : undefined,
    });
    expect(screen.getByText("팀 초대를 받았습니다")).toBeTruthy();

    const follow = async (name) => {
      fireEvent.click(screen.getByRole("link", { name }));
      await settle();
    };
    await follow("로그인");
    expect(screen.getByText("로그인하면 초대받은 팀에 바로 합류합니다.")).toBeTruthy();
    await follow("회원가입");
    expect(screen.getByText("가입하면 초대받은 팀에 바로 합류합니다.")).toBeTruthy();
    await follow("로그인");
    await signIn();

    expect(address()).toBe("/join/abcd2345");
    expect(sent("POST").at(-1)).toEqual({
      method: "POST",
      path: "/teams/join",
      body: { join_code: "abcd2345" },
    });
  });

  it("AC-18 회원가입이 같은 요청을 보내야 한다", async () => {
    signOut();
    await open("/signup", {
      route: (path) => (path === "/auth/signup" ? reply(409, { detail: "가입 고장" }) : undefined),
    });

    type("이름", "홍길동");
    type("이메일", "a@b.co");
    type("비밀번호", "Passw0rdX");
    type("비밀번호 확인", "Passw0rdX");
    type("닉네임", "찬양");
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(screen.queryByText("이메일 중복 확인 중...")).toBeNull(), {
      timeout: 3000,
    });
    await press("회원가입");

    expect(sent("POST").filter((call) => call.path === "/auth/signup")).toEqual([
      {
        method: "POST",
        path: "/auth/signup",
        body: {
          name: "홍길동",
          email: "a@b.co",
          password: "Passw0rdX",
          nickname: "찬양",
          agreed_terms: true,
        },
      },
    ]);
    expect(screen.getByRole("alert").textContent).toBe("회원가입 실패가입 고장");
  });

  it("AC-18 비밀번호 찾기와 재설정의 요청·문구·링크가 그대로여야 한다", async () => {
    signOut();
    await open("/forgot-password", {
      route: (_path, method) => (method === "POST" ? reply(202, {}) : undefined),
    });
    type("이메일", "a@b.co");
    await press("재설정 링크 받기");
    expect(sent("POST").map((call) => call.body)).toEqual([{ email: "a@b.co" }]);
    expect(screen.getByRole("alert").textContent).toContain("메일을 확인해 주세요");
    expect(screen.getByRole("link", { name: "로그인으로 돌아가기" }).getAttribute("href")).toBe(
      "/login"
    );
    cleanup();

    await open("/reset-password?token=tok", {
      route: (_path, method) => (method === "POST" ? reply(204) : undefined),
    });
    expect(screen.getByRole("link", { name: "재설정 링크 다시 받기" }).getAttribute("href")).toBe(
      "/forgot-password"
    );
    type("새 비밀번호", "NewPassw0rd");
    type("새 비밀번호 확인", "NewPassw0rd");
    await press("비밀번호 재설정");
    expect(sent("POST").map((call) => call.body)).toEqual([
      { token: "tok", new_password: "NewPassw0rd" },
    ]);
    expect(address()).toBe("/login");
  });
});

describe("팀이 없을 때와 팀 만들기", () => {
  it("AC-19 팀 만들기 제목이 맨 위 줄에 한 번만 있고 단계가 그대로여야 한다", async () => {
    await open("/create-team", {
      route: (path, method) =>
        path === "/teams" && method === "POST"
          ? reply(201, team("t9", "leader", "새 팀"))
          : undefined,
    });
    expect(topBar().getByText("팀 만들기")).toBeTruthy();
    expect(screen.getAllByText("팀 만들기")).toHaveLength(1);

    expect(screen.getByText("기존 교회: 작은샘골사랑의교회")).toBeTruthy();
    expect(button("다른 교회")).toBeTruthy();
    await press("이 교회로 계속");
    type("팀 이름", "새 팀");
    await press("팀 만들기");

    expect(sent("POST").map((call) => call.body)).toEqual([
      {
        church: { kind: "existing", church_id: "c-t1" },
        church_name: "작은샘골사랑의교회",
        team_name: "새 팀",
      },
    ]);
    expect(address()).toMatch(/^\/teams\/t9\/conti\//);
  });

  it.each([
    ["팀 만들기", "/create-team"],
    ["초대 코드로 합류", "/account"],
  ])("AC-20 팀이 0개면 안내 아래 [%s] 가 %s 로 가야 한다", async (name, to) => {
    await open("/", { teams: [] });
    const link = main().getByRole("link", { name });
    expect(inOrder([screen.getByText("아직 속한 팀이 없습니다."), link])).toBe(true);
    expect(main().getAllByRole("link")).toHaveLength(2);

    fireEvent.click(link);
    await settle();

    expect(address()).toBe(to);
  });
});

describe("넓은 화면", () => {
  beforeEach(() => {
    setWidth(768);
  });

  it("AC-21 계정에 탭 줄·메인으로·탈퇴 제목이 있어야 한다", async () => {
    await open("/account");

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["계정", "내 글 2"]);
    expect(screen.getByRole("tabpanel", { name: "계정" })).toBeTruthy();
    expect(headings()).toEqual(["닉네임", "내 팀", "비밀번호 변경", "탈퇴"]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("비밀번호 변경");
    expect(screen.getByRole("link", { name: "메인으로" }).getAttribute("href")).toBe("/");
    expect(screen.queryByText("계정 설정")).toBeNull();
  });

  it("AC-21 내 글에 게시한 콘티 줄과 글마다 삭제 버튼이 있고 ⋮ 가 없어야 한다", async () => {
    await open("/account?tab=posts");

    expect(screen.getByText("게시한 콘티")).toBeTruthy();
    expect(screen.getByText("예배일 최신순")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "삭제" })).toHaveLength(2);
    expect(button("글 p1 메뉴")).toBeNull();
  });

  it("AC-21 팀 관리에 팀·교회 이름과 인도자 넘기기 버튼이 있고 ⋮ 가 없어야 한다", async () => {
    await open(MANAGE);

    expect(main().getByText("찬양팀 · 작은샘골사랑의교회")).toBeTruthy();
    expect(button("드럼님에게 인도자 넘기기")).toBeTruthy();
    expect(button("드럼 메뉴")).toBeNull();
    expect(button("초대 링크 복사").className.split(" ")).not.toContain("bg-accent");
  });

  it("AC-21 로그인의 두 링크가 버튼보다 위에 있어야 한다", async () => {
    signOut();
    await open("/login");

    expect(
      inOrder([
        screen.getByLabelText("비밀번호"),
        screen.getByRole("link", { name: "비밀번호를 잊으셨나요?" }),
        screen.getByRole("link", { name: "회원가입" }),
        button("로그인"),
      ])
    ).toBe(true);
  });

  it("AC-21 팀 만들기 제목과 팀이 없을 때의 문장이 그대로여야 한다", async () => {
    await open("/create-team");
    expect(main().getByRole("heading", { level: 1 }).textContent).toBe("팀 만들기");
    cleanup();

    await open("/", { teams: [] });
    expect(main().getByText(/받은 초대 코드가 있으면/).textContent).toBe(
      "받은 초대 코드가 있으면 마이페이지에서 합류하세요."
    );
  });
});

describe("AC-22 폭이 768 을 넘나들어도 남아야 한다", () => {
  /** Types into each field, crosses both ways, and expects the same elements. */
  const expectKept = (values) => {
    const fields = Object.entries(values).map(([label, value]) => {
      const field = screen.getByLabelText(label, { selector: "input" });
      fireEvent.change(field, { target: { value } });
      return [label, field, value];
    });
    for (const width of [1024, 390]) {
      setWidth(width);
      for (const [label, field, value] of fields) {
        expect(screen.getByLabelText(label, { selector: "input" })).toBe(field);
        expect(field.value).toBe(value);
      }
    }
  };

  it("계정에 쓰던 닉네임·초대 코드·비밀번호·탈퇴 확인", async () => {
    await open("/account");
    await press("탈퇴");

    expectKept({
      닉네임: "쓰던이름",
      "초대 코드로 합류": "abcd",
      "현재 비밀번호": "one",
      "새 비밀번호": "two",
      "새 비밀번호 확인": "three",
      "확인을 위해 '탈퇴'를 입력해 주세요": "탈",
    });
    expect(calls.filter((call) => call.path === "/auth/nickname")).toHaveLength(1);
  });

  it("로그인에 쓰던 내용", async () => {
    signOut();
    await open("/login");

    expectKept({ 이메일: "a@b.co", 비밀번호: "secret" });
  });

  it("회원가입에 쓰던 내용", async () => {
    signOut();
    await open("/signup");
    const agreed = screen.getByRole("checkbox");
    fireEvent.click(agreed);

    expectKept({
      이름: "홍길동",
      이메일: "a@",
      비밀번호: "secret",
      "비밀번호 확인": "secre",
      닉네임: "찬양",
    });
    expect(screen.getByRole("checkbox")).toBe(agreed);
    expect(agreed.checked).toBe(true);
  });

  it("팀 만들기의 단계와 쓰던 내용", async () => {
    await open("/create-team");
    await press("이 교회로 계속");

    expectKept({ "교회 이름": "우리 교회", "팀 이름": "새 팀" });
  });

  it("열린 삭제 확인 창", async () => {
    await open("/account?tab=posts");
    await press("글 p2 메뉴");
    await pick("삭제");
    const opened = screen.getByRole("dialog", { name: "삭제" });

    for (const width of [1024, 390]) {
      setWidth(width);
      expect(screen.getByRole("dialog")).toBe(opened);
      expect(opened.textContent).toContain("글 p2");
    }
  });
});
