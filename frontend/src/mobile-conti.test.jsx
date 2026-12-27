/**
 * @vitest-environment jsdom
 *
 * M11 11.2: the conti screen below 768px — the sheets, the song menu, the conti
 * menu, the week line — and where an invite link lands. Whole-app renders over
 * a fake server. Pixels (AC-1, AC-24) are measured on captures, not here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

import App from "./App";
import { upcomingSundayOf } from "./lib/dates";
import { saveBlobAsFile } from "./lib/download";
import { forgetTeam } from "./lib/last-team";

vi.mock("./lib/download", () => ({ saveBlobAsFile: vi.fn() }));
// The canvas is not under test: what is, is whether the dialog stays mounted.
vi.mock("./features/conti/components/score-editor-dialog", () => ({
  default: ({ title }) => (
    <div role="dialog" aria-label={`${title} 편집 창`}>
      <input aria-label="그리던 것" />
    </div>
  ),
}));

const WEEK = "2026-12-27";
const LAST_TEAM = "hymn_last_team";
const CONTI_URL = `/teams/t1/conti/${WEEK}`;

const team = (id, role, name) => ({
  id,
  name,
  church_id: `c-${id}`,
  church_name: `${id}교회`,
  role,
});
const LEADER = team("t1", "leader", "찬양팀");
const MEMBER = team("t1", "member", "찬양팀");
const T2 = team("t2", "member", "새 찬양팀");

const song = (id, extra = {}) => ({
  score_id: id,
  title: `곡${id}`,
  starts_new_page: false,
  image_url: `https://cdn.test/${id}.png`,
  song_id: `g-${id}`,
  is_blank: false,
  ...extra,
});
const blank = (id) => song(id, { image_url: null, is_blank: true });
const noFile = (id) => song(id, { image_url: null });
const breaks = (item) => ({ ...item, starts_new_page: true });

const reply = (status, body) =>
  Promise.resolve({
    ok: status < 400,
    status,
    headers: new Headers(),
    json: async () => body,
    blob: async () => new Blob(["%PDF"]),
  });

let calls;
let server;

/** `route(path, method)` answers first; undefined falls through to the defaults. */
function fakeServer({ teams = [LEADER], pages = [], scores = [], route = () => undefined } = {}) {
  calls = [];
  server = { teams, route };
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const path = new URL(String(input), "http://test").pathname.replace(
        /^\/(undefined|api)(?=\/)/,
        ""
      );
      const method = init.method ?? "GET";
      const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ method, path, body });
      const custom = server.route(path, method);
      if (custom !== undefined) return custom;
      if (path === "/teams") return reply(200, server.teams);
      if (/\/weeks\/[^/]+\/conti/.test(path) && !path.endsWith(".pdf")) {
        return reply(200, {
          week_of: path.split("/weeks/")[1].split("/")[0],
          slot_ratio: 0.75,
          pages,
        });
      }
      if (path.endsWith("/scores")) return reply(200, scores);
      if (path.endsWith("/file")) {
        return reply(200, { upload_url: "https://s3.test/put", s3_key: "scores/new.png" });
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

function Location() {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Location />
    </MemoryRouter>
  );

const location = () => screen.getByTestId("location").textContent;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const main = () => within(screen.getByRole("main"));
const more = (title) => screen.queryByRole("button", { name: `${title} 메뉴` });
const contiMenu = () => screen.queryByRole("button", { name: "콘티 메뉴" });
const sheet = () => screen.queryByRole("dialog");
const rows = () =>
  within(sheet())
    .getAllByRole("button")
    .map((row) => row.textContent);
const pick = (label) => fireEvent.click(within(sheet()).getByRole("button", { name: label }));
const pickFrom = (title, label) => {
  fireEvent.click(more(title));
  pick(label);
};
const writes = () => calls.filter(({ method }) => method !== "GET");
const orderOf = (call) =>
  call.body.items.map(
    ({ score_id, starts_new_page }) => `${starts_new_page ? "|" : ""}${score_id}`
  );

async function openConti(options) {
  fakeServer(options);
  const view = renderAt(CONTI_URL);
  await screen.findByRole("heading", { level: 1 });
  await settle();
  return view;
}

let setWidth;

beforeEach(() => {
  // Only the clock is held: the year in the title is read off it.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) });
  localStorage.setItem("hymn_access_token", "token");
  setWidth = stubWidth(390);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
  forgetTeam();
});

// [A, B | C | D]
const FOUR = [[song("A"), song("B")], [breaks(song("C"))], [breaks(song("D"))]];

describe("악보", () => {
  it("AC-2 쪽마다 줄이 있고 곡이 이어지는 번호 · 제목 · ⋮ · 악보로 보여야 한다", async () => {
    await openConti({ pages: FOUR });

    const pages = ["1쪽", "2쪽", "3쪽"].map((name) => screen.getByRole("region", { name }));
    expect(pages.map((page) => page.textContent)).toEqual(["1쪽1곡A2곡B", "2쪽3곡C", "3쪽4곡D"]);
    for (const title of ["곡A", "곡B", "곡C", "곡D"]) {
      const group = within(screen.getByRole("group", { name: title }));
      expect(group.getByRole("button", { name: `${title} 메뉴` })).toBeTruthy();
      expect(group.getByRole("img", { name: title }).getAttribute("src")).toBe(
        `https://cdn.test/${title.slice(1)}.png`
      );
    }
  });

  it("AC-3 빈 칸 · 가위 · 곡마다 있던 버튼이 없어야 한다", async () => {
    await openConti({ pages: [[song("A"), blank("B")], [breaks(song("C"))]] });

    expect(screen.queryByRole("group", { name: "빈 칸" })).toBeNull();
    expect(
      main()
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label"))
    ).toEqual(["곡A 메뉴", "곡B 메뉴", "곡C 메뉴"]);
  });

  it("AC-4 팀원에게는 번호 · 제목과 악보만 보이고 쪽 줄과 ⋮ 가 없어야 한다", async () => {
    const score = (id, url) => ({
      id,
      title: `곡${id}`,
      week_of: WEEK,
      file_url: url,
      file_uri: null,
      download_url: null,
    });
    await openConti({
      teams: [MEMBER],
      scores: [score("A", "https://cdn.test/A.png"), score("B", null)],
    });

    expect(
      main()
        .getAllByRole("listitem")
        .map((row) => row.textContent)
    ).toEqual(["1곡A", "2곡B악보 없음"]);
    expect(main().getByRole("img", { name: "곡A" }).getAttribute("src")).toBe(
      "https://cdn.test/A.png"
    );
    expect(main().queryByText(/^\d+쪽$/)).toBeNull();
    expect(main().queryAllByRole("button")).toEqual([]);
  });

  it("AC-5 빈 자리와 파일 없는 곡은 악보 자리에 각자의 문구가 보여야 한다", async () => {
    await openConti({ pages: [[blank("A"), noFile("B")]] });

    const group = (name) => within(screen.getByRole("group", { name }));
    expect(group("곡A").getByText("악보 없음")).toBeTruthy();
    expect(group("곡B").getByText("악보 파일이 없습니다.")).toBeTruthy();
    expect(main().queryAllByRole("img")).toEqual([]);
  });
});

describe("곡 메뉴", () => {
  const SPLIT = "이 곡 앞에서 쪽 나누기";
  const JOIN = "앞 쪽에 붙이기";

  it.each([
    ["콘티의 첫 곡", FOUR, "곡A", ["편집", "아래로", "삭제"]],
    ["쪽의 둘째 곡", FOUR, "곡B", ["편집", "위로", "아래로", SPLIT, "삭제"]],
    ["앞 쪽이 찬 첫 곡", FOUR, "곡C", ["편집", "위로", "아래로", "삭제"]],
    ["앞 쪽에 자리가 있는 마지막 곡", FOUR, "곡D", ["편집", "위로", JOIN, "삭제"]],
    ["빈 자리", [[song("A"), blank("B")]], "곡B", ["악보 올리기", "위로", SPLIT, "삭제"]],
    ["파일 없는 곡", [[song("A"), noFile("B")]], "곡B", ["위로", SPLIT, "삭제"]],
  ])(
    "AC-6 AC-7 %s 의 메뉴에는 할 수 있는 것만 순서대로 보여야 한다",
    async (_l, pages, title, expected) => {
      await openConti({ pages });

      fireEvent.click(more(title));

      expect(within(sheet()).getByText(title)).toBeTruthy();
      expect(rows()).toEqual(expected);
    }
  );

  it("다른 것을 할 수 없는 곡의 메뉴에는 삭제만 있어야 한다", async () => {
    await openConti({ pages: [[noFile("A")]] });

    expect(screen.getByRole("group", { name: "곡A" })).toBeTruthy();
    fireEvent.click(more("곡A"));
    expect(rows()).toEqual(["삭제"]);
  });

  it("삭제는 위험 색이고 확인을 거쳐 그 곡만 지워야 한다", async () => {
    await openConti({ pages: FOUR });
    fireEvent.click(more("곡B"));
    expect(within(sheet()).getByRole("button", { name: "삭제" }).className).toContain(
      "text-danger"
    );

    pick("삭제");
    expect(within(sheet()).getByText(/「곡B」.*이 날 콘티에서 삭제할까요\?/)).toBeTruthy();
    expect(writes()).toEqual([]);
    pick("취소");
    expect(sheet()).toBeNull();
    expect(writes()).toEqual([]);

    pickFrom("곡B", "삭제");
    pick("삭제");
    await settle();
    expect(writes()).toMatchObject([{ method: "DELETE", path: "/teams/t1/scores/B" }]);
    expect(sheet()).toBeNull();
  });

  const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
  it.each([
    ["위로", "곡C", () => press("곡C 위로"), ["A", "C", "|B", "|D"]],
    ["아래로", "곡B", () => press("곡B 아래로"), ["A", "C", "|B", "|D"]],
    [SPLIT, "곡B", () => press("곡B 앞에서 나누기"), ["A", "|B", "|C", "|D"]],
    [
      JOIN,
      "곡D",
      () => {
        fireEvent.dragStart(screen.getByRole("group", { name: "곡D" }));
        // The first empty box is the one on page 2.
        fireEvent.drop(screen.getAllByRole("group", { name: "빈 칸" })[0]);
      },
      ["A", "B", "|C", "D"],
    ],
  ])(
    "AC-8 AC-9 %s 은 넓은 화면과 같은 요청을 보내야 한다",
    async (label, title, wideEdit, order) => {
      await openConti({ pages: FOUR });
      pickFrom(title, label);
      await settle();
      const narrow = writes();
      expect(sheet()).toBeNull();
      cleanup();

      setWidth(1024);
      await openConti({ pages: FOUR });
      wideEdit();
      await settle();

      expect(narrow).toHaveLength(1);
      expect(narrow[0].method).toBe("PATCH");
      expect(orderOf(narrow[0])).toEqual(order);
      expect(writes()).toEqual(narrow);
    }
  );

  it("AC-8 편집을 고르면 그 곡의 편집 정보를 요청하고 편집 창이 열려야 한다", async () => {
    await openConti({ pages: FOUR });

    pickFrom("곡B", "편집");
    await settle();

    expect(screen.getByRole("dialog", { name: "곡B 편집 창" })).toBeTruthy();
    expect(calls.at(-1)).toMatchObject({ method: "GET", path: "/teams/t1/scores/B/edit" });
  });

  const PNG = new File(["png"], "a.png", { type: "image/png" });
  const chooseFile = (title) => {
    const group = screen.getByRole("group", { name: title });
    fireEvent.change(group.closest("li").querySelector('input[type="file"]'), {
      target: { files: [PNG] },
    });
  };

  it("AC-8 악보 올리기는 누른 그 순간 파일 창을 열고, 메뉴가 닫힌 뒤 고른 파일을 올려야 한다", async () => {
    const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await openConti({ pages: [[blank("A")]] });

    pickFrom("곡A", "악보 올리기");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened.mock.contexts[0].type).toBe("file");
    expect(opened.mock.contexts[0].isConnected).toBe(true);
    expect(sheet()).toBeNull();
    chooseFile("곡A");
    await settle();

    expect(writes().map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /teams/t1/songs/g-A/file",
      "PUT /put",
      "PATCH /teams/t1/songs/g-A",
    ]);
    expect(writes()[2].body).toEqual({ file_uri: "scores/new.png" });
  });

  it("AC-11 순서를 저장하는 동안 모든 ⋮ 가 잠기고 끝나면 풀려야 한다", async () => {
    let finish;
    await openConti({
      pages: FOUR,
      route: (_path, method) =>
        method === "PATCH" ? new Promise((resolve) => (finish = resolve)) : undefined,
    });
    const locked = () => ["곡A", "곡B", "곡C", "곡D"].map((title) => more(title).disabled);

    pickFrom("곡A", "아래로");
    expect(locked()).toEqual([true, true, true, true]);
    await act(async () =>
      finish(await reply(200, { week_of: WEEK, slot_ratio: 0.75, pages: FOUR }))
    );

    expect(locked()).toEqual([false, false, false, false]);
  });

  it("AC-11 올리는 동안 올리는 곡의 ⋮ 만, 둘을 올리면 둘 다 끝날 때까지 잠겨야 한다", async () => {
    const finish = [];
    await openConti({
      pages: [[blank("A"), blank("B")], [song("C")]],
      route: (path) =>
        path.endsWith("/file") ? new Promise((resolve) => finish.push(resolve)) : undefined,
    });
    const locked = () => ["곡A", "곡B", "곡C"].map((title) => more(title).disabled);

    chooseFile("곡A");
    expect(locked()).toEqual([true, false, false]);
    chooseFile("곡B");
    expect(locked()).toEqual([true, true, false]);
    await act(async () => finish[1](await reply(400, { detail: "안 됨" })));
    await settle();

    expect(locked()).toEqual([true, false, false]);
  });

  it.each([
    ["바깥", () => fireEvent.click(sheet().parentElement)],
    ["Esc", () => fireEvent.keyDown(document.activeElement, { key: "Escape" })],
  ])("AC-12 %s 로 닫히고 포커스가 그 ⋮ 로 돌아와야 한다", async (_label, close) => {
    await openConti({ pages: FOUR });
    fireEvent.click(more("곡B"));
    expect(document.activeElement.textContent).toBe("편집");
    fireEvent.click(within(sheet()).getByText("곡B"));
    expect(sheet()).not.toBeNull();

    close();

    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(more("곡B"));
    expect(writes()).toEqual([]);
  });

  it("저장이 실패하면 알림이 콘티 위에 보이고 순서는 그대로여야 한다", async () => {
    await openConti({
      pages: FOUR,
      route: (_path, method) =>
        method === "PATCH" ? reply(500, { detail: "저장 고장" }) : undefined,
    });

    pickFrom("곡A", "아래로");
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("요청 실패");
    const first = screen.getByRole("region", { name: "1쪽" });
    expect(alert.compareDocumentPosition(first)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(first.textContent).toBe("1쪽1곡A2곡B");
  });

  it("올리기가 실패하면 알림이 보이고 빈 자리가 그대로여야 한다", async () => {
    await openConti({
      pages: [[blank("A")]],
      route: (path) =>
        path.endsWith("/file") ? reply(400, { detail: "이미지만 됩니다." }) : undefined,
    });

    chooseFile("곡A");
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toBe("올리지 못했습니다이미지만 됩니다.");
    expect(screen.getByText("악보 없음")).toBeTruthy();
    expect(more("곡A").disabled).toBe(false);
  });
});

describe("콘티 메뉴", () => {
  const POST = "게시판에 올리기";
  const IMPORT = "다른 교회 콘티 가져오기";
  const PDF = "PDF 내려받기";

  it("AC-13 팀 줄의 ⋮ 에 세 항목이 순서대로 있고 버튼 줄은 없어야 한다", async () => {
    await openConti({ pages: FOUR });

    expect(screen.getAllByRole("banner")[0].contains(contiMenu())).toBe(true);
    for (const name of [PDF, POST, IMPORT]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    fireEvent.click(contiMenu());

    expect(rows()).toEqual([PDF, POST, IMPORT]);
  });

  it("AC-14 PDF 내려받기는 그 주차의 PDF 를 저장해야 한다", async () => {
    await openConti({ pages: FOUR });
    fireEvent.click(contiMenu());

    pick(PDF);

    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalledTimes(1));
    expect(saveBlobAsFile.mock.calls[0][1]).toBe(`conti-${WEEK}.pdf`);
  });

  it("AC-14 게시판에 올리기는 지금의 창을, 가져오기는 이 팀과 주차의 게시판을 열어야 한다", async () => {
    await openConti({ pages: FOUR });

    fireEvent.click(contiMenu());
    pick(POST);
    expect(screen.getByRole("dialog", { name: "콘티 올리기" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(sheet()).toBeNull();

    fireEvent.click(contiMenu());
    pick(IMPORT);
    expect(location()).toBe(`/board?team=t1&week=${WEEK}`);
  });

  it("지난 날짜면 가져오기 항목이 없어야 한다", async () => {
    fakeServer({ pages: FOUR });
    renderAt("/teams/t1/conti/2026-12-19");
    await screen.findByRole("heading", { level: 1 });
    await settle();

    fireEvent.click(contiMenu());

    expect(rows()).toEqual([PDF, POST]);
  });

  it("AC-15 파일 없는 곡이 있으면 PDF 항목 대신 주차 줄 아래에 안내가 보여야 한다", async () => {
    await openConti({ pages: [[song("A"), noFile("B")]] });

    const notice = screen.getByText("악보 파일이 없는 곡이 있어 PDF를 만들 수 없습니다: 곡B");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(contiMenu());
    expect(rows()).toEqual([POST, IMPORT]);
  });

  it("AC-15 곡이 없는 주차에는 PDF 항목도 안내도 없어야 한다", async () => {
    await openConti({ pages: [] });

    fireEvent.click(contiMenu());

    expect(rows()).toEqual([POST, IMPORT]);
    expect(screen.queryByText(/PDF를 만들 수 없습니다/)).toBeNull();
  });

  it("AC-16 PDF 를 만드는 동안에는 만드는 중으로 보이고 눌러도 다시 요청하지 않아야 한다", async () => {
    let finish;
    await openConti({
      pages: FOUR,
      route: (path) =>
        /pdf/.test(path) ? new Promise((resolve) => (finish = resolve)) : undefined,
    });
    const pdfCalls = () => calls.filter(({ path }) => /pdf/.test(path));
    fireEvent.click(contiMenu());
    pick(PDF);
    fireEvent.click(contiMenu());

    expect(rows()).toEqual(["PDF 만드는 중…", POST, IMPORT]);
    const busy = within(sheet()).getByRole("button", { name: "PDF 만드는 중…" });
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(pdfCalls()).toHaveLength(1);

    await act(async () => finish(await reply(200)));
    expect(rows()).toEqual([PDF, POST, IMPORT]);
  });

  it("AC-17 팀원에게는 콘티 메뉴와 버튼 줄이 없어야 한다", async () => {
    await openConti({ teams: [MEMBER] });

    expect(contiMenu()).toBeNull();
    expect(screen.queryByRole("button", { name: POST })).toBeNull();
    expect(screen.queryByRole("button", { name: IMPORT })).toBeNull();
  });

  it("AC-17 팀 목록이 실패하면 PDF 항목만, PDF 도 안 되면 ⋮ 도 없어야 한다", async () => {
    const route = (path) => (path === "/teams" ? reply(500, { detail: "고장" }) : undefined);
    await openConti({ pages: FOUR, route });
    fireEvent.click(contiMenu());
    expect(rows()).toEqual([PDF]);
    cleanup();

    await openConti({ pages: [], route });
    expect(contiMenu()).toBeNull();
  });

  it("주소의 주차가 날짜가 아니면 게시판 두 항목이 없어야 한다", async () => {
    fakeServer({ route: (path) => (/weeks/.test(path) ? reply(422, { detail: "x" }) : undefined) });
    renderAt("/teams/t1/conti/abc");
    await screen.findByRole("heading", { name: "abc 콘티" });
    await settle();

    expect(contiMenu()).toBeNull();
  });
});

describe("주차 줄", () => {
  const line = () => {
    const heading = screen.getByRole("heading", { level: 1 });
    return [...heading.parentElement.children].map(
      (part) => part.getAttribute("aria-label") ?? part.textContent
    );
  };
  const THIS = ["이전 콘티", "12월 27일(일) 콘티", "다음 콘티"];

  it.each([
    ["인도자", LEADER],
    ["팀원", MEMBER],
  ])(
    "AC-18 %s 화면에 이전 콘티 · 제목 · 다음 콘티가 한 줄이고 내년 주차에는 연도가 붙어야 한다",
    async (_l, mine) => {
      await openConti({ teams: [mine], pages: FOUR });
      expect(line()).toEqual(THIS);

      fireEvent.click(screen.getByRole("link", { name: "다음 콘티" }));
      await settle();

      expect(location()).toBe("/teams/t1/conti/2027-01-03");
      expect(line()).toEqual(["이전 콘티", "2027년 1월 3일(일) 콘티", "다음 콘티"]);
    }
  );

  it.each([
    ["불러오는 중", () => new Promise(() => {}), "콘티를 불러오는 중…"],
    ["곡이 없는 주차", () => undefined, "아직 등록된 곡이 없습니다."],
    ["불러오지 못한 주차", () => reply(500, { detail: "고장" }), "요청 실패"],
  ])("AC-19 %s 에도 두 역할 모두 주차 줄이 있어야 한다", async (_label, answer, text) => {
    const route = (path) => (/\/conti$|\/scores$/.test(path) ? answer() : undefined);
    for (const mine of [LEADER, MEMBER]) {
      await openConti({ teams: [mine], route });
      expect(screen.getByText(text)).toBeTruthy();
      expect(line()).toEqual(THIS);
      cleanup();
    }
  });

  it("FR-5 첫 콘티 만들기 카드가 주차 줄 아래에 보여야 한다", async () => {
    await openConti({ pages: [], scores: [] });

    const card = await screen.findByRole("heading", { name: "첫 콘티 만들기" });
    const heading = screen.getByRole("heading", { level: 1 });

    expect(heading.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe("초대 링크", () => {
  const W = () => upcomingSundayOf();
  const join = (status, body, teams = [LEADER, T2]) => {
    localStorage.setItem(LAST_TEAM, "t1");
    fakeServer({
      teams,
      route: (path) => (path === "/teams/join" ? reply(status, body) : undefined),
    });
    renderAt("/join/abcd2345");
  };

  it.each([
    ["새로 합류하면", 201, T2],
    ["이미 속해 있어도", 409, { detail: "이미 속한 팀입니다.", team_id: "t2" }],
  ])("AC-20 %s 그 팀의 이번 주 콘티가 열려야 한다", async (_label, status, body) => {
    join(status, body);

    await waitFor(() => expect(location()).toBe(`/teams/t2/conti/${W()}`));
  });

  it("이미 속한 팀이라는 응답에 팀 번호가 없으면 기억한 팀의 콘티로 가야 한다", async () => {
    // t2 first: falling back to the first team would not pass for t1.
    join(409, { detail: "이미 속한 팀입니다." }, [T2, LEADER]);

    await waitFor(() => expect(location()).toBe(`/teams/t1/conti/${W()}`));
  });

  it("AC-21 넓은 화면에서 합류하면 메인 화면에 머물러야 한다", async () => {
    setWidth(1024);
    join(201, T2);

    expect(await screen.findByRole("heading", { level: 2, name: "새 찬양팀" })).toBeTruthy();
    expect(location()).toBe("/");
  });
});

describe("넓은 화면", () => {
  it("AC-22 폭 768 이면 상자 · 버튼 · 가위 · 버튼 줄 · 제목이 그대로여야 한다", async () => {
    setWidth(768);
    await openConti({ pages: [[song("A"), blank("B")], [breaks(song("C"))]] });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("12월 27일(일) 콘티");
    expect(
      main()
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent)
    ).toEqual([
      "PDF 내려받기",
      "곡A 위로",
      "곡A 아래로",
      "곡A 편집",
      "곡A 삭제",
      "곡B 앞에서 나누기",
      "곡B 위로",
      "곡B 아래로",
      "곡B 악보 올리기",
      "곡B 삭제",
      "곡C 위로",
      "곡C 아래로",
      "곡C 편집",
      "곡C 삭제",
    ]);
    expect(screen.getAllByRole("group", { name: "빈 칸" })).toHaveLength(1);
    expect(screen.getByRole("group", { name: "곡A" }).getAttribute("draggable")).toBe("true");
    expect(screen.getByRole("button", { name: "게시판에 올리기" }).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "다른 교회 콘티 가져오기" }).disabled).toBe(false);
    expect(contiMenu()).toBeNull();
    expect(more("곡A")).toBeNull();
  });

  it("AC-23 편집 창을 연 채 폭이 바뀌어도 같은 창에 쓰던 내용이 남아야 한다", async () => {
    await openConti({ pages: FOUR });
    pickFrom("곡A", "편집");
    const input = screen.getByLabelText("그리던 것");
    fireEvent.change(input, { target: { value: "3부" } });

    for (const width of [1024, 390]) {
      setWidth(width);
      expect(screen.getByLabelText("그리던 것")).toBe(input);
    }
    expect(input.value).toBe("3부");
  });

  it("AC-23 게시판에 올리기 창을 연 채 폭이 바뀌어도 쓰던 제목이 남아야 한다", async () => {
    await openConti({
      pages: FOUR,
      route: (path) => (/nickname|\/me$/.test(path) ? reply(200, { nickname: "진" }) : undefined),
    });
    fireEvent.click(contiMenu());
    pick("게시판에 올리기");
    const input = await screen.findByLabelText("제목");
    fireEvent.change(input, { target: { value: "성탄 콘티" } });

    for (const width of [1024, 390]) {
      setWidth(width);
      expect(screen.getByLabelText("제목")).toBe(input);
    }
    expect(input.value).toBe("성탄 콘티");
  });
});
