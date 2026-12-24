/**
 * @vitest-environment jsdom
 *
 * M11 11.3: the library and the board below 768px, and the failures pinned on
 * the library and the conti. Whole-app renders over a fake server, on a real
 * history. Pixels (AC-3, AC-5, AC-14, AC-25, AC-26) are measured on captures.
 */
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";

import App from "./App";
import { forgetTeam } from "./lib/last-team";

const WEEK = "2026-12-27";
const LIBRARY = "/teams/t1/library";

const team = (role) => ({
  id: "t1",
  name: "찬양팀",
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role,
});

const song = (id, title, weeks = [], extra = {}) => ({
  song_id: id,
  title,
  file_url: `https://cdn.test/${id}.png`,
  file_uri: null,
  download_url: null,
  created_at: "2026-10-01T00:00:00Z",
  use_count: weeks.length,
  last_week_of: weeks[0] ?? null,
  ...extra,
});
// Newest upload first, as the server answers.
const SONGS = [
  song("s1", "하늘 가는 길", ["2026-01-04"]),
  song("s2", "주만 바라볼찌라", ["2026-02-01", "2026-01-11", "2025-12-07"]),
  song("s3", "나의 주", ["2025-11-02", "2025-10-05"]),
  song("s4", "거룩하신 주", [], { file_url: null }),
];

const post = (id, extra = {}) => ({
  id,
  title: `글 ${id}`,
  worship_date: "2026-12-20",
  season: null,
  author_nickname: "찬양",
  song_count: 2,
  first_song_titles: ["가", "나"],
  is_mine: false,
  created_at: "2026-12-01T09:00:00Z",
  ...extra,
});
const detail = (id, extra = {}) => ({
  id,
  title: `상세 ${id}`,
  worship_date: "2026-12-20",
  season: null,
  author_nickname: "찬양",
  songs: [
    { order_no: 1, title: "첫 곡" },
    { order_no: 2, title: "둘째 곡" },
  ],
  created_at: "2026-12-01T09:00:00Z",
  is_mine: false,
  reported_by_me: false,
  ...extra,
});
const month = (posts) => ({
  posts,
  season_counts: { all: 2, easter: 0, wheat_harvest: 0, thanksgiving: 0, christmas: 1 },
  months_with_posts: [11, 12],
  total: 77,
  years_with_posts: [2026],
});

const reply = (status, body) =>
  Promise.resolve({
    ok: status < 400,
    status,
    headers: new Headers(),
    json: async () => body,
  });

let calls;

/** `route(path, method)` answers first; undefined falls through to the defaults. */
function fakeServer({
  role = "leader",
  songs = SONGS,
  posts = [post("p1"), post("p2")],
  pages = [],
  route = () => undefined,
} = {}) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const url = new URL(String(input), "http://test");
      const path = url.pathname.replace(/^\/(undefined|api)(?=\/)/, "");
      const method = init.method ?? "GET";
      calls.push({ method, path, search: url.search });
      const custom = route(path, method);
      if (custom !== undefined) return custom;
      if (path === "/teams") return reply(200, [team(role)]);
      if (path === "/auth/nickname") return reply(200, { nickname: "진" });
      if (path === "/conti-posts") return reply(200, month(posts));
      const opened = path.match(/^\/conti-posts\/([^/]+)$/);
      if (opened) return reply(200, detail(opened[1]));
      if (/\/import-plan\//.test(path)) {
        return reply(200, {
          week_of: WEEK,
          existing: [],
          songs: [{ order_no: 1, title: "첫 곡", status: "library" }],
        });
      }
      if (path === "/teams/t1/songs") return reply(200, songs);
      if (/\/usages$/.test(path)) return reply(200, { weeks: ["2026-01-04"] });
      if (/\/weeks\/[^/]+\/conti$/.test(path)) {
        return reply(200, { week_of: path.split("/")[4], slot_ratio: 0.75, pages });
      }
      return reply(200, []);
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
// The last entry is the one shown; the ones before it are what back reaches.
async function open(entries, options) {
  fakeServer(options);
  router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: entries });
  render(<RouterProvider router={router} />);
  await settle();
}
const address = () => router.state.location.pathname + router.state.location.search;
const goBack = async () => {
  await act(() => router.navigate(-1));
  await settle();
};

const button = (name) => screen.queryByRole("button", { name });
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const topBar = () => within(screen.getAllByRole("banner")[0]);
const dialog = () => screen.queryByRole("dialog");
const rows = () =>
  within(dialog())
    .getAllByRole("button")
    .map((row) => row.textContent);
const pick = (name) => fireEvent.click(within(dialog()).getByRole("button", { name }));
const follows = (first, second) =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) });
  localStorage.setItem("hymn_access_token", "token");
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

const tiles = () => within(screen.getByRole("list", { name: "곡" })).getAllByRole("listitem");
const titles = () =>
  tiles().map((tile) => SONGS.find((item) => tile.textContent.includes(item.title)).title);
const search = (value) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "보관함 검색" }), { target: { value } });
const view = (title) => press(`${title} 악보 보기`);

describe("보관함 목록", () => {
  it("AC-1 검색 · 정렬과 곡만 있고 제목 · 안내문 · 곡 수 · 버튼 줄이 없어야 한다", async () => {
    await open([LIBRARY]);

    expect(screen.getByRole("searchbox", { name: "보관함 검색" })).toBeTruthy();
    expect(button("정렬")).toBeTruthy();
    expect(titles()).toEqual(SONGS.map(({ title }) => title));
    const main = screen.getByRole("main").textContent;
    for (const gone of ["보관함", "교회의 모든 곡", "총 곡 수", "업로드", "콘티에 곡 추가"]) {
      expect(main).not.toContain(gone);
    }
  });

  it("AC-2 칸마다 썸네일 · 제목 · 부른 기록 · ⋮ 가 있고 ⋮ 는 제목 뒤에 있어야 한다", async () => {
    await open([LIBRARY]);

    expect(tiles().map((tile) => tile.textContent)).toEqual([
      "하늘 가는 길1월 4일 · 1회",
      "주만 바라볼찌라2월 1일 · 3회",
      "나의 주2025년 11월 2일 · 2회",
      "악보 없음거룩하신 주부른 기록 없음",
    ]);
    const tile = within(tiles()[0]);
    expect(tile.getByRole("img").getAttribute("src")).toBe("https://cdn.test/s1.png");
    const menu = tile.getByRole("button", { name: "하늘 가는 길 메뉴" });
    expect(follows(tile.getByText("하늘 가는 길"), menu)).toBe(true);
  });

  it("AC-4 정렬 창에 5개가 순서대로 있고 고르면 그 순서로 바뀌고 닫혀야 한다", async () => {
    await open([LIBRARY]);
    const marked = () =>
      within(dialog())
        .getAllByRole("button")
        .filter((row) => row.getAttribute("aria-current") === "true")
        .map((row) => row.textContent);

    press("정렬");
    expect(rows()).toEqual([
      "최근 추가순",
      "이름순",
      "최근 부른 순",
      "오래 안 부른 순",
      "많이 부른 순",
    ]);
    expect(marked()).toEqual(["최근 추가순"]);
    pick("오래 안 부른 순");

    expect(dialog()).toBeNull();
    expect(titles()).toEqual(["나의 주", "하늘 가는 길", "주만 바라볼찌라", "거룩하신 주"]);
    press("정렬");
    expect(marked()).toEqual(["오래 안 부른 순"]);
  });

  it("AC-6 곡이 없으면 없다는 문구만, 검색 결과가 없으면 검색 문구가 보여야 한다", async () => {
    await open([LIBRARY], { songs: [] });
    expect(screen.getByRole("main").textContent).toBe("아직 올린 악보가 없습니다.");
    cleanup();

    await open([LIBRARY]);
    search("없는 곡");
    expect(screen.getByText("검색 결과가 없습니다.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "곡" })).toBeNull();
    search("ㅎㄴ");
    expect(titles()).toEqual(["하늘 가는 길"]);
  });
});

describe("악보 보기 창", () => {
  it("AC-27 제목 · 닫기 · 악보 · 부른 주 · 수정 · 콘티에 넣기만 있어야 한다", async () => {
    await open([LIBRARY]);

    view("하늘 가는 길");
    await settle();

    const viewer = within(screen.getByRole("dialog", { name: "하늘 가는 길" }));
    expect(rows()).toEqual(["닫기", "수정", "콘티에 넣기"]);
    expect(viewer.getByRole("img", { name: "하늘 가는 길" })).toBeTruthy();
    expect(viewer.getByRole("heading", { name: "부른 주" })).toBeTruthy();
    expect(viewer.getByText("1월 4일")).toBeTruthy();
    expect(viewer.queryByText("악보 보기")).toBeNull();
  });

  it("그림을 불러오지 못하거나 악보가 없으면 그 자리에 문구가 보여야 한다", async () => {
    await open([LIBRARY]);
    view("하늘 가는 길");
    fireEvent.error(within(dialog()).getByRole("img"));
    expect(within(dialog()).getByText("악보 이미지를 불러오지 못했습니다.")).toBeTruthy();
    pick("닫기");
    await settle();

    view("거룩하신 주");
    expect(within(dialog()).getByText("악보 없음")).toBeTruthy();
  });

  it("D:4 뒤로 가면 창만 닫히고, 한 번 더 뒤로 가면 보관함 앞 화면이어야 한다", async () => {
    await open(["/my", LIBRARY]);
    view("하늘 가는 길");
    await settle();

    await goBack();
    expect(dialog()).toBeNull();
    expect(address()).toBe(LIBRARY);

    await goBack();
    expect(address()).toBe("/my");
  });

  it.each([
    ["닫기", () => null],
    ["수정", () => screen.getByDisplayValue("하늘 가는 길")],
    ["콘티에 넣기", () => screen.getByText("보관함에서 곡을 골라 콘티에 추가하세요")],
  ])("AC-27 D:4 %s 로 닫아도 뒤로 한 번이면 보관함을 떠나야 한다", async (name, next) => {
    await open(["/my", LIBRARY]);
    view("하늘 가는 길");
    await settle();

    pick(name);
    await settle();
    expect(screen.queryByRole("heading", { name: "부른 주" })).toBeNull();
    next();

    await goBack();
    expect(address()).toBe("/my");
  });

  it("닫은 뒤 앞으로 가도 빈 단계가 남지 않아야 한다", async () => {
    await open(["/my", LIBRARY]);
    view("하늘 가는 길");
    await settle();
    await goBack();

    await act(() => router.navigate(1));
    await settle();
    expect(dialog()).toBeNull();

    await goBack();
    expect(address()).toBe("/my");
  });
});

describe("보관함 메뉴", () => {
  it("AC-7 ⋮ 에 곡 제목과 세 항목이 순서대로 있고 삭제만 위험 색이어야 한다", async () => {
    await open([LIBRARY]);

    press("나의 주 메뉴");

    expect(within(dialog()).getByText("나의 주")).toBeTruthy();
    expect(rows()).toEqual(["콘티에 넣기", "수정", "삭제"]);
    expect(
      within(dialog())
        .getAllByRole("button")
        .map((row) => row.classList.contains("text-danger"))
    ).toEqual([false, false, true]);
  });

  it("AC-8 콘티에 넣기는 그 곡이 골라진 창을, 수정은 그 곡의 수정 창을 열어야 한다", async () => {
    await open([LIBRARY]);

    press("나의 주 메뉴");
    pick("콘티에 넣기");
    expect(screen.getByText("보관함에서 곡을 골라 콘티에 추가하세요")).toBeTruthy();
    expect(screen.getByText(/최근 주차 2025-11-02/)).toBeTruthy();
    press("닫기");

    press("나의 주 메뉴");
    pick("수정");
    expect(screen.getByDisplayValue("나의 주")).toBeTruthy();
  });

  it("AC-8 삭제는 확인을 받아야만 지워야 한다", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await open([LIBRARY]);
    const deletes = () => calls.filter(({ method }) => method === "DELETE").map(({ path }) => path);

    press("나의 주 메뉴");
    pick("삭제");
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deletes()).toEqual([]);

    confirm.mockReturnValue(true);
    press("나의 주 메뉴");
    pick("삭제");
    await settle();
    expect(deletes()).toEqual(["/teams/t1/songs/s3"]);
  });

  it("AC-9 팀 줄의 추가에 두 항목이 순서대로 있고 콘티에 곡 추가는 지금의 창을 열어야 한다", async () => {
    await open([LIBRARY]);

    fireEvent.click(topBar().getByRole("button", { name: "추가" }));
    expect(rows()).toEqual(["새 악보 올리기", "콘티에 곡 추가"]);
    pick("콘티에 곡 추가");

    expect(screen.getByText("보관함에서 곡을 골라 콘티에 추가하세요")).toBeTruthy();
  });

  it("AC-10 새 악보 올리기는 누른 그 순간 파일 창을 열고, 폭이 바뀐 뒤 골라도 업로드 창에 담겨야 한다", async () => {
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} })
    );
    const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await open([LIBRARY]);

    press("추가");
    pick("새 악보 올리기");
    expect(opened).toHaveBeenCalledTimes(1);
    const input = opened.mock.contexts[0];
    expect(input.type).toBe("file");
    expect(dialog()).toBeNull();
    // A phone turned on its side while the photos are open.
    setWidth(844);
    expect(input.isConnected).toBe(true);
    fireEvent.change(input, {
      target: { files: [new File(["png"], "새 노래.png", { type: "image/png" })] },
    });

    expect(screen.getByText("보관함에 새 악보를 추가하세요")).toBeTruthy();
    expect(screen.getByLabelText("악보 제목").value).toBe("새 노래");
    expect(screen.getByText("선택한 파일: 새 노래.png")).toBeTruthy();
  });

  it("팀원에게는 추가 버튼이 없어야 한다", async () => {
    await open([LIBRARY], { role: "member" });

    expect(button("추가")).toBeNull();
    expect(screen.getByText("보관함은 인도자만 볼 수 있습니다.")).toBeTruthy();
  });
});

describe("보관함 실패", () => {
  it("목록을 못 불러오면 지금의 문구가 보여야 한다", async () => {
    await open([LIBRARY], {
      route: (path) => (path.endsWith("/songs") ? reply(500, {}) : undefined),
    });

    expect(screen.getByRole("alert").textContent).toBe(
      "요청 실패보관함 목록을 불러오지 못했습니다."
    );
  });

  it("D:3 삭제가 실패하면 검색 줄과 함께 고정된 알림이 보이고, 닫은 뒤 다시 실패하면 다시 보여야 한다", async () => {
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true)
    );
    await open([LIBRARY], {
      route: (_path, method) =>
        method === "DELETE" ? reply(500, { detail: "삭제 고장" }) : undefined,
    });
    const fail = async () => {
      press("나의 주 메뉴");
      pick("삭제");
      await settle();
    };

    await fail();
    const alert = screen.getByRole("alert");
    const box = screen.getByRole("searchbox");
    expect(alert.textContent).toContain("요청 실패");
    expect(follows(box, alert)).toBe(true);
    expect(alert.closest(".sticky")).toBe(box.closest(".sticky"));
    expect(alert.closest(".sticky")).not.toBeNull();

    press("알림 닫기");
    expect(screen.queryByRole("alert")).toBeNull();
    await fail();
    expect(screen.getByRole("alert").textContent).toBe(alert.textContent);
  });
});

const LIST = "/board";
const postRows = () => within(screen.getByRole("list", { name: "게시글" })).getAllByRole("button");
const openPost = async (index = 0) => {
  fireEvent.click(postRows()[index]);
  await settle();
};
const heading = (name) => screen.queryByRole("heading", { level: 2, name });
const BACK = "목록으로 돌아가기";
const lastList = () => calls.filter(({ path }) => path === "/conti-posts").at(-1).search;

describe("게시판 목록", () => {
  it("AC-12 위 한 줄 · 월 · 절기 · 글이 순서대로 있고 없앤 것이 보이지 않아야 한다", async () => {
    await open([LIST]);

    expect(topBar().getByText("게시판")).toBeTruthy();
    const parts = [
      topBar().getByRole("button", { name: "내 콘티 올리기" }),
      button("지난 달"),
      button("2026년 12월"),
      button("다음 달"),
      screen.getByRole("group", { name: "절기" }),
      screen.getByRole("list", { name: "게시글" }),
    ];
    parts.slice(1).forEach((part, index) => expect(follows(parts[index], part)).toBe(true));
    expect(screen.queryByText("콘티 나눔")).toBeNull();
    expect(screen.queryByText("77")).toBeNull();
    expect(button("최신 주일순")).toBeNull();
    expect(button("다음 달").parentElement.textContent).toBe("2026년 12월");
  });

  it("AC-13 인도자면 올리기 창이 열리고 팀원이면 누를 수 없어야 한다", async () => {
    await open([LIST]);
    press("내 콘티 올리기");
    expect(await screen.findByRole("dialog", { name: "콘티 올리기" })).toBeTruthy();
    cleanup();

    await open([LIST], { role: "member" });
    expect(button("내 콘티 올리기").disabled).toBe(true);
  });

  it("AC-15 AC-16 글마다 세 줄이 보이고 고른 글 표시와 상세 요청이 없어야 한다", async () => {
    await open([LIST], {
      posts: [
        post("p1", { is_mine: true, season: "christmas", song_count: 5 }),
        post("p2", { author_nickname: null, worship_date: "2026-12-06" }),
      ],
    });

    expect(postRows().map((row) => [...row.children].map((line) => line.textContent))).toEqual([
      ["글 p1내 글", "가 · 나 …", "12월 20일 · 5곡 · 찬양"],
      ["글 p2", "가 · 나", "12월 6일 · 2곡 · 탈퇴한 사용자"],
    ]);
    expect(within(postRows()[0]).getByRole("img", { name: "성탄절" })).toBeTruthy();
    expect(postRows().map((row) => row.getAttribute("aria-current"))).toEqual([null, null]);
    expect(calls.filter(({ path }) => /^\/conti-posts\//.test(path))).toEqual([]);
  });

  it("글이 없는 달과 불러오지 못한 달에는 지금의 문구가 보여야 한다", async () => {
    await open([LIST], { posts: [] });
    expect(screen.getByText("이 달에 올라온 글이 없습니다.")).toBeTruthy();
    cleanup();

    await open([LIST], {
      route: (path) => (path === "/conti-posts" ? reply(500, {}) : undefined),
    });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(button("지난 달")).toBeTruthy();
  });
});

describe("게시판 글", () => {
  it("AC-17 글을 열면 위 줄에 돌아가기와 게시판만 있고 목록의 것이 없어야 한다", async () => {
    await open([LIST]);
    await openPost();

    expect(heading("상세 p1")).toBeTruthy();
    expect(topBar().getByText("게시판")).toBeTruthy();
    expect(
      topBar()
        .getAllByRole("button")
        .map((item) => item.getAttribute("aria-label"))
    ).toEqual([BACK]);
    for (const gone of ["지난 달", "내 콘티 올리기", "더보기", "목록"]) {
      expect(button(gone)).toBeNull();
    }
    expect(screen.queryByRole("group", { name: "절기" })).toBeNull();
    expect(screen.queryByRole("list", { name: "게시글" })).toBeNull();
  });

  it.each([
    ["christmas", "성탄절 · 2026년 12월 20일"],
    [null, "2026년 12월 20일"],
  ])("AC-18 절기가 %s 인 글의 내용이 보여야 한다", async (season, line) => {
    await open([LIST], {
      route: (path) =>
        path === "/conti-posts/p1" ? reply(200, detail("p1", { season })) : undefined,
    });
    await openPost();

    expect(heading("상세 p1").nextElementSibling.textContent).toBe(line);
    expect(screen.getByText("찬양")).toBeTruthy();
    const songs = within(screen.getByRole("list", { name: "곡 순서" })).getAllByRole("listitem");
    expect(songs.map((item) => item.textContent)).toEqual(["1첫 곡", "2둘째 곡"]);
  });

  it("AC-19 가져오기와 신고가 지금의 창을 열어야 한다", async () => {
    await open([LIST]);
    await openPost();

    press("신고");
    expect(screen.getByRole("dialog", { name: "글 신고" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    cleanup();

    await open([LIST]);
    await openPost();
    press("우리 팀 콘티로 가져오기");
    await settle();
    expect(calls.at(-1).path).toMatch(/\/teams\/t1\/conti-posts\/p1\/import-plan\/2026-12-27$/);
  });

  it("AC-19 팀원은 가져올 수 없고 내 글은 신고할 수 없어야 한다", async () => {
    await open([LIST], {
      role: "member",
      route: (path) =>
        path === "/conti-posts/p1" ? reply(200, detail("p1", { is_mine: true })) : undefined,
    });
    await openPost();

    expect(button("우리 팀 콘티로 가져오기").disabled).toBe(true);
    expect(button("신고").disabled).toBe(true);
  });

  it.each([
    ["돌아가기 버튼", () => press(BACK)],
    ["브라우저 뒤로", () => router.navigate(-1)],
    ["D:6 게시판 탭", () => fireEvent.click(screen.getByRole("link", { name: "게시판" }))],
  ])("AC-20 %s 로 보던 달과 절기로 오고 한 번 더 뒤로면 앞 화면이어야 한다", async (_l, leave) => {
    await open(["/my", "/board?team=t1&week=2026-12-27"]);
    press("지난 달");
    await settle();
    fireEvent.click(
      within(screen.getByRole("group", { name: "절기" })).getByRole("button", { name: /성탄절/ })
    );
    await settle();
    await openPost(1);
    expect(heading("상세 p2")).toBeTruthy();

    await act(async () => leave());
    await settle();

    expect(heading("상세 p2")).toBeNull();
    expect(address()).toBe("/board?team=t1&week=2026-12-27");
    expect(button("2026년 11월")).toBeTruthy();
    expect(screen.getByRole("button", { name: /성탄절/ }).getAttribute("aria-pressed")).toBe(
      "true"
    );
    expect(lastList()).toBe("?year=2026&month=11&season=christmas");

    await goBack();
    expect(address()).toBe("/my");
  });

  it("글을 읽고 돌아오면 목록이 내려둔 자리에 있어야 한다", async () => {
    await open([LIST]);
    const scroller = () => screen.getByRole("list", { name: "게시글" }).parentElement;
    fireEvent.scroll(scroller(), { target: { scrollTop: 400 } });

    await openPost(1);
    press(BACK);
    await settle();

    expect(scroller().scrollTop).toBe(400);
  });

  it("글을 여러 번 열고 닫아도 뒤로 갈 단계가 쌓이지 않아야 한다", async () => {
    await open(["/my", LIST]);
    for (const index of [0, 1, 0]) {
      await openPost(index);
      press(BACK);
      await settle();
    }

    await goBack();
    expect(address()).toBe("/my");
  });

  it("글을 불러오지 못하면 알림이 보이고 목록으로 돌아갈 수 있어야 한다", async () => {
    await open([LIST], {
      route: (path) =>
        path === "/conti-posts/p1" ? reply(404, { detail: "없는 글입니다." }) : undefined,
    });
    await openPost();
    expect(screen.getByRole("alert").textContent).toContain("없는 글입니다.");

    press(BACK);
    await settle();
    expect(postRows()).toHaveLength(2);
  });

  const arriving = {
    pathname: LIST,
    state: { posted: { id: "p9", worshipDate: "2026-11-15" } },
  };
  it.each([
    ["목록이 와도", () => undefined],
    ["목록이 실패해도", (path) => (path === "/conti-posts" ? reply(500, {}) : undefined)],
  ])(
    "%s 막 올린 글이 열리고 뒤로 가면 그 달의 목록, 그 앞 화면 순서여야 한다",
    async (_l, route) => {
      await open(["/my", arriving], { route });
      expect(heading("상세 p9")).toBeTruthy();

      await goBack();
      expect(heading("상세 p9")).toBeNull();
      expect(button("2026년 11월")).toBeTruthy();
      await goBack();
      expect(address()).toBe("/my");
    }
  );

  it("StrictMode 에서도 막 올린 글의 뒤로 가기 단계가 하나여야 한다", async () => {
    fakeServer();
    router = createMemoryRouter([{ path: "*", element: <App /> }], {
      initialEntries: ["/my", arriving],
    });
    render(
      <StrictMode>
        <RouterProvider router={router} />
      </StrictMode>
    );
    await settle();
    expect(heading("상세 p9")).toBeTruthy();

    await goBack();
    await goBack();
    expect(address()).toBe("/my");
  });
});

describe("콘티 실패 알림", () => {
  const conti = `/teams/t1/conti/${WEEK}`;
  const item = (id, extra = {}) => ({
    score_id: id,
    title: `곡${id}`,
    starts_new_page: false,
    image_url: `https://cdn.test/${id}.png`,
    song_id: `g-${id}`,
    is_blank: false,
    ...extra,
  });
  const moveDown = async () => {
    press("곡A 메뉴");
    pick("아래로");
    await settle();
  };
  const uploadTo = async (title) => {
    const row = screen.getByRole("group", { name: title }).closest("li");
    fireEvent.change(row.querySelector('input[type="file"]'), {
      target: { files: [new File(["png"], "a.png", { type: "image/png" })] },
    });
    await settle();
  };

  it.each([
    ["순서 저장", moveDown, "요청 실패"],
    ["악보 올리기", () => uploadTo("곡B"), "올리지 못했습니다"],
  ])(
    "AC-21 AC-22 %s 실패는 주차 줄 바로 아래에 고정되고, 닫은 뒤 다시 실패하면 다시 보여야 한다",
    async (_label, fail, title) => {
      await open([conti], {
        pages: [[item("A"), item("B", { image_url: null, is_blank: true })]],
        route: (path, method) =>
          method === "PATCH" || path.endsWith("/file")
            ? reply(400, { detail: "안 됩니다." })
            : undefined,
      });

      await fail();
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toBe(`${title}안 됩니다.`);
      const line = screen.getByRole("heading", { level: 1 }).parentElement;
      expect(line.nextElementSibling).toBe(alert.parentElement);
      expect(alert.parentElement.classList.contains("sticky")).toBe(true);

      press("알림 닫기");
      expect(screen.queryByRole("alert")).toBeNull();
      await fail();
      expect(screen.getByRole("alert").textContent).toBe(`${title}안 됩니다.`);
    }
  );
});

describe("넓은 화면", () => {
  it("AC-23 폭 768 의 보관함은 제목 · 안내문 · 버튼 · 정렬 칸이 그대로여야 한다", async () => {
    setWidth(768);
    await open(["/my-before", LIBRARY]);

    expect(screen.getByRole("heading", { level: 1, name: "보관함" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "악보 보관함" })).toBeTruthy();
    expect(screen.getByText(/교회의 모든 곡이 여기 있습니다/)).toBeTruthy();
    expect(screen.getByText("총 곡 수").parentElement.textContent).toBe("총 곡 수 4");
    expect(button("업로드")).toBeTruthy();
    expect(button("콘티에 곡 추가")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "정렬" }).value).toBe("newest");
    expect(button("추가")).toBeNull();

    press("나의 주 메뉴");
    expect(rows()).toEqual(["수정", "삭제"]);
    fireEvent.click(screen.getByRole("img", { name: "하늘 가는 길" }));
    expect(screen.getByText("악보 보기")).toBeTruthy();
    await settle();
    await goBack();
    expect(address()).toBe("/my-before");
  });

  it("AC-23 폭 768 의 게시판은 목록과 글이 나란하고 버튼 줄이 그대로여야 한다", async () => {
    setWidth(768);
    await open(["/my-before", LIST]);

    expect(screen.getByText("콘티 나눔")).toBeTruthy();
    expect(screen.getByText("77")).toBeTruthy();
    expect(button("최신 주일순").disabled).toBe(true);
    expect(button("내 콘티 올리기").textContent).toBe("내 콘티 올리기");
    expect(button("더보기").disabled).toBe(true);
    expect(button("다음 달").parentElement.textContent).toBe("2026년 12월2");
    expect(postRows().map((row) => row.getAttribute("aria-current"))).toEqual(["true", null]);
    expect(heading("상세 p1")).toBeTruthy();
    expect(button(BACK)).toBeNull();

    await openPost(1);
    expect(heading("상세 p2")).toBeTruthy();
    await goBack();
    expect(address()).toBe("/my-before");
  });

  it("AC-23 폭 768 의 콘티 실패 알림에는 닫기가 없어야 한다", async () => {
    setWidth(768);
    await open([`/teams/t1/conti/${WEEK}`], {
      route: (path) => (path.endsWith("/conti") ? reply(500, {}) : undefined),
    });

    expect(screen.getByRole("alert").textContent).toContain("요청 실패");
    expect(button("알림 닫기")).toBeNull();
  });
});

describe("폭이 768 을 넘나들 때", () => {
  const cross = (check) => {
    for (const width of [1024, 390]) {
      setWidth(width);
      check(width);
    }
  };

  it("AC-24 보관함의 검색어와 정렬이 남아야 한다", async () => {
    await open([LIBRARY]);
    press("정렬");
    pick("이름순");
    search("주");

    setWidth(1024);
    expect(screen.getByRole("searchbox").value).toBe("주");
    expect(screen.getByRole("combobox", { name: "정렬" }).value).toBe("title");
    setWidth(390);
    expect(screen.getByRole("searchbox").value).toBe("주");
    expect(titles()).toEqual(["거룩하신 주", "나의 주", "주만 바라볼찌라"]);
  });

  it("AC-24 보관함의 수정 창에 쓰던 제목이 남아야 한다", async () => {
    await open([LIBRARY]);
    press("나의 주 메뉴");
    pick("수정");
    const input = screen.getByDisplayValue("나의 주");
    fireEvent.change(input, { target: { value: "나의 주님" } });

    cross(() => expect(screen.getByDisplayValue("나의 주님")).toBe(input));
  });

  it("AC-24 게시판의 달과 절기, 올리기 창에 쓰던 제목이 남아야 한다", async () => {
    await open([LIST]);
    press("지난 달");
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /성탄절/ }));
    await settle();
    press("내 콘티 올리기");
    const input = await screen.findByLabelText("제목");
    fireEvent.change(input, { target: { value: "성탄 콘티" } });

    cross(() => {
      expect(screen.getByLabelText("제목")).toBe(input);
      expect(input.value).toBe("성탄 콘티");
      expect(button("2026년 11월")).toBeTruthy();
      expect(screen.getByRole("button", { name: /성탄절/ }).getAttribute("aria-pressed")).toBe(
        "true"
      );
    });
  });

  it.each([390, 1024])(
    "AC-24 폭 %i 에서 연 신고 창의 고른 사유가 폭이 바뀌어도 남아야 한다",
    async (start) => {
      setWidth(start);
      await open(["/my", LIST]);
      if (start === 390) await openPost();
      press("신고");
      const radio = screen.getByRole("radio", { name: "광고" });
      fireEvent.click(radio);

      for (const width of [start === 390 ? 1024 : 390, start]) {
        setWidth(width);
        await settle();
        expect(screen.getByRole("radio", { name: "광고" })).toBe(radio);
        expect(radio.checked).toBe(true);
      }
    }
  );

  it("글을 읽다 넓어지면 그 글이 골라져 있고 뒤로 가면 게시판 앞 화면이어야 한다", async () => {
    await open(["/my-before", LIST]);
    await openPost(1);

    setWidth(1024);
    await settle();
    expect(heading("상세 p2")).toBeTruthy();
    expect(postRows()[1].getAttribute("aria-current")).toBe("true");

    await goBack();
    await waitFor(() => expect(address()).toBe("/my-before"));
  });
});
