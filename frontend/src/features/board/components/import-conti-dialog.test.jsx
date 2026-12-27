/** @vitest-environment jsdom */

/**
 * The import dialog both entrances open: the team and week it brings the post
 * into, the preview of which songs come in as ours, as an empty slot or not at
 * all, the order they are placed in among the week's songs, and what success
 * and a refusal leave behind.
 *
 * Only fetch is replaced; the dialog, its hooks and the API wrappers are real.
 * The dialog's own title is not pinned by the design, so it is found as the
 * one dialog on screen.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import ImportContiDialog from "./import-conti-dialog";

const reply = (status, body) =>
  Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  });

function deferred(status, body) {
  let release;
  const promise = new Promise((resolve) => {
    release = () => resolve(reply(status, body));
  });
  return { promise, release };
}

const team = (id, role = "leader") => ({
  id,
  name: `${id} 찬양팀`,
  churchId: "c1",
  churchName: "작은샘골사랑의교회",
  role,
});

// Distinct titles, none a substring of another, so a row is known by its text.
const EXISTING = [
  { score_id: "x", title: "기존 하나", is_blank: false },
  { score_id: "y", title: "기존 둘", is_blank: false },
];
const SONGS = [
  { order_no: 1, title: "새 은혜", status: "library" },
  { order_no: 2, title: "겹친 노래", status: "skip" },
  { order_no: 3, title: "새 평안", status: "blank" },
];
const TITLES = ["기존 하나", "기존 둘", "새 은혜", "겹친 노래", "새 평안"];

// GET /teams/{t}/conti-posts/{p}/import-plan/{w} (schemas/board.py ImportPlanResponse).
const planBody = (weekOf, { existing = EXISTING, songs = SONGS } = {}) => ({
  week_of: weekOf,
  existing,
  songs,
});

const importedBody = (weekOf, overrides = {}) => ({
  week_of: weekOf,
  imported: 2,
  skipped: 1,
  blank: 1,
  ...overrides,
});

/**
 * plan(teamId, postId, weekOf) answers the preview GET,
 * importPost(teamId, postId, body) answers the import POST.
 */
function importServer({
  plan = (_t, _p, weekOf) => reply(200, planBody(weekOf)),
  importPost = (_t, _p, body) => reply(200, importedBody(body.week_of)),
} = {}) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    const method = (init?.method ?? "GET").toUpperCase();
    const preview = url.pathname.match(
      /\/teams\/([^/]+)\/conti-posts\/([^/]+)\/import-plan\/([^/]+)$/
    );
    if (preview && method === "GET") {
      return plan(
        decodeURIComponent(preview[1]),
        decodeURIComponent(preview[2]),
        decodeURIComponent(preview[3])
      );
    }
    const doImport = url.pathname.match(/\/teams\/([^/]+)\/conti-posts\/([^/]+)\/import$/);
    if (doImport && method === "POST") {
      return importPost(
        decodeURIComponent(doImport[1]),
        decodeURIComponent(doImport[2]),
        JSON.parse(String(init.body))
      );
    }
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const requestsOf = (fetchMock) =>
  fetchMock.mock.calls.map(([input, init]) => ({
    method: (init?.method ?? "GET").toUpperCase(),
    path: decodeURIComponent(new URL(String(input), "http://test").pathname),
    body: init?.body ? JSON.parse(String(init.body)) : null,
  }));

// "t1|p1|2026-12-20" for every preview GET, in order.
const planRequests = (fetchMock) =>
  requestsOf(fetchMock)
    .map((request) =>
      request.path.match(/\/teams\/([^/]+)\/conti-posts\/([^/]+)\/import-plan\/([^/]+)$/)
    )
    .filter(Boolean)
    .map(([, teamId, postId, weekOf]) => `${teamId}|${postId}|${weekOf}`);

const importRequests = (fetchMock) =>
  requestsOf(fetchMock).filter(
    (request) => request.method === "POST" && /\/import$/.test(request.path)
  );

const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function renderDialog({
  postId = "p1",
  teams = [team("t1")],
  initialWeekOf = "2026-12-20",
  fixed = null,
  onClose = vi.fn(),
  onImported = vi.fn(),
} = {}) {
  render(
    <MemoryRouter>
      <ImportContiDialog
        postId={postId}
        teams={teams}
        initialWeekOf={initialWeekOf}
        fixed={fixed}
        onClose={onClose}
        onImported={onImported}
      />
    </MemoryRouter>
  );
  return { onClose, onImported };
}

const dialog = () => screen.getByRole("dialog");
const inDialog = () => within(dialog());
const orderList = () => inDialog().getByRole("list", { name: "가져올 순서" });
const orderRows = () => within(orderList()).getAllByRole("listitem");
const titleOf = (row) => TITLES.find((title) => row.textContent.includes(title)) ?? null;
const rowTitles = () => orderRows().map(titleOf);
const rowOf = (title) => orderRows().find((row) => titleOf(row) === title);
const importButton = () => inDialog().getByRole("button", { name: "가져오기" });

async function rowsShown(titles) {
  await vi.waitFor(() => expect(rowTitles()).toEqual(titles));
}

const changeValue = (element, value) => fireEvent.change(element, { target: { value } });

beforeEach(() => {
  // A Wednesday: the coming Sunday is 2026-12-20.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 16, 12) });
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

describe("입구 ① — 팀과 주차를 고른다", () => {
  // AC-30
  it("AC-30 인도자 팀이 2개면 팀 선택칸에 그 2개가 있고 첫 미리보기는 첫 팀 · initialWeekOf 여야 한다", async () => {
    const fetchMock = importServer();

    renderDialog({ teams: [team("A"), team("B")], initialWeekOf: "2026-12-20" });

    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);
    const select = inDialog().getByRole("combobox", { name: "팀" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent.slice(0, "A 찬양팀".length))
    ).toEqual(["A 찬양팀", "B 찬양팀"]);
    expect(planRequests(fetchMock)).toEqual(["A|p1|2026-12-20"]);
  });

  // AC-30
  it("AC-30 [다음 콘티] 를 누르면 다음 주로 미리보기를 다시 요청하고 그 주차의 곡을 보여야 한다", async () => {
    const fetchMock = importServer({
      plan: (_t, _p, weekOf) =>
        reply(
          200,
          planBody(weekOf, {
            existing: weekOf === "2026-12-27" ? [] : EXISTING,
          })
        ),
    });
    renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));

    await rowsShown(["새 은혜", "새 평안"]);
    expect(planRequests(fetchMock)).toEqual(["t1|p1|2026-12-20", "t1|p1|2026-12-27"]);
  });

  // AC-30
  it("AC-30 [이전 콘티] 를 누르면 지난 주로 미리보기를 다시 요청해야 한다", async () => {
    const fetchMock = importServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    fireEvent.click(inDialog().getByRole("button", { name: "이전 콘티" }));

    await vi.waitFor(() => expect(planRequests(fetchMock).at(-1)).toBe("t1|p1|2026-12-13"));
    expect(planRequests(fetchMock)).toEqual(["t1|p1|2026-12-20", "t1|p1|2026-12-13"]);
  });

  // AC-30
  it("AC-30 팀을 바꾸면 그 팀의 가장 가까운 예배로 미리보기를 다시 요청해야 한다", async () => {
    const fetchMock = importServer();
    renderDialog({ teams: [team("A"), team("B")] });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);
    const select = inDialog().getByRole("combobox", { name: "팀" });
    const optionB = within(select)
      .getAllByRole("option")
      .find((option) => option.textContent.startsWith("B 찬양팀"));

    changeValue(select, optionB.value);

    await vi.waitFor(() => expect(planRequests(fetchMock)).toHaveLength(2));
    expect(planRequests(fetchMock)).toEqual(["A|p1|2026-12-20", "B|p1|2026-12-20"]);
  });

  // AC-30 — one team: nothing to choose.
  it("AC-30 인도자 팀이 1개면 팀 선택칸이 없어야 한다", async () => {
    importServer();

    renderDialog({ teams: [team("A")] });

    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);
    expect(inDialog().queryByRole("combobox", { name: "팀" })).toBeNull();
  });
});

// weekday-conti AC-16, D:4
describe("평일 고르기", () => {
  const openCalendar = (label) => {
    // The popover measures itself, which jsdom cannot.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    fireEvent.click(inDialog().getByRole("button", { name: label }));
  };
  // The open calendar is a dialog too.
  const importForm = () => within(screen.getByRole("dialog", { name: "콘티 가져오기" }));
  const day = (name) => screen.getByRole("button", { name });

  it("콘티가 없는 평일을 달력에서 골라 그 날로 가져올 수 있고 오늘 전은 막혀야 한다", async () => {
    const fetchMock = importServer();
    const { onImported } = renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    openCalendar("2026년 12월 20일(일)");
    expect(day(/12월 15일/).disabled).toBe(true);
    expect(day(/12월 16일/).disabled).toBe(false);
    fireEvent.click(day(/12월 23일/));

    await vi.waitFor(() => expect(planRequests(fetchMock).at(-1)).toBe("t1|p1|2026-12-23"));
    const submit = () => importForm().getByRole("button", { name: "가져오기" });
    await vi.waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(importRequests(fetchMock)[0].body.week_of).toBe("2026-12-23");
    expect(onImported.mock.calls[0][0].weekOf).toBe("2026-12-23");
  });

  it("고른 날을 다시 눌러도 날짜가 비지 않고, Esc 는 달력만 닫아야 한다", async () => {
    const fetchMock = importServer();
    const { onClose } = renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    openCalendar("2026년 12월 20일(일)");
    fireEvent.click(day(/12월 20일.*선택됨/));
    expect(screen.queryByRole("grid")).toBeNull();
    openCalendar("2026년 12월 20일(일)");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    expect(screen.queryByRole("grid")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(planRequests(fetchMock)).toEqual(["t1|p1|2026-12-20"]);
  });

  it("팀을 바꾸면 그 팀의 곡 있는 평일로 미리보기를 요청해야 한다", async () => {
    const fetchMock = importServer();
    renderDialog({ teams: [team("A"), { ...team("B"), nextContiDate: "2026-12-18" }] });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    changeValue(inDialog().getByRole("combobox", { name: "팀" }), "B");

    await vi.waitFor(() => expect(planRequests(fetchMock).at(-1)).toBe("B|p1|2026-12-18"));
  });
});

describe("입구 ② — 고정", () => {
  // AC-31
  it("AC-31 fixed 로 열면 팀 선택칸·주차 이동 버튼이 없고 미리보기·가져오기가 고정 팀·주차로 나가야 한다", async () => {
    const fetchMock = importServer();
    const { onImported } = renderDialog({
      teams: [team("t9")],
      initialWeekOf: "2026-12-20",
      fixed: { teamId: "t9", weekOf: "2026-12-13" },
    });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    expect(inDialog().queryByRole("combobox", { name: "팀" })).toBeNull();
    expect(inDialog().queryByRole("button", { name: "이전 콘티" })).toBeNull();
    expect(inDialog().queryByRole("button", { name: "다음 콘티" })).toBeNull();

    fireEvent.click(importButton());

    await vi.waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(planRequests(fetchMock)).toEqual(["t9|p1|2026-12-13"]);
    const [sent] = importRequests(fetchMock);
    expect(sent.path).toMatch(/\/teams\/t9\/conti-posts\/p1\/import$/);
    expect(sent.body.week_of).toBe("2026-12-13");
  });
});

describe("미리보기와 순서", () => {
  // AC-32
  it("AC-32 곡마다 우리 악보 / 빈 자리 가 붙고 건너뛸 곡은 순서 목록 밖에 '이미 있어 건너뜀 1곡' 으로 보여야 한다", async () => {
    importServer();
    renderDialog();
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    expect(rowOf("새 은혜").textContent).toContain("우리 악보");
    expect(rowOf("새 은혜").textContent).not.toContain("빈 자리");
    expect(rowOf("새 평안").textContent).toContain("빈 자리");
    expect(rowOf("새 평안").textContent).not.toContain("우리 악보");
    expect(dialog().textContent).toContain("이미 있어 건너뜀 1곡");
    expect(dialog().textContent).toContain("겹친 노래");
    expect(orderList().textContent).not.toContain("겹친 노래");
  });

  // AC-32 — the week's songs are in the same list but cannot be moved.
  it("AC-32 기존 곡 행에는 [위로]/[아래로] 가 없고 가져올 곡 행에는 있어야 한다", async () => {
    importServer();
    renderDialog();
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    for (const title of ["기존 하나", "기존 둘"]) {
      expect(within(rowOf(title)).queryAllByRole("button", { name: /위로|아래로/ })).toEqual([]);
    }
    // The accessible name carries the song's title (design 2-9).
    for (const title of ["새 은혜", "새 평안"]) {
      for (const move of ["위로", "아래로"]) {
        const named = (name) => name.includes(title) && name.includes(move);
        expect(within(rowOf(title)).getAllByRole("button", { name: named })).toHaveLength(1);
      }
    }
  });

  // AC-32
  it("AC-32 [위로] 로 기존 곡 사이에 옮긴 순서가 POST 본문 order 에 그대로 실려야 한다", async () => {
    const fetchMock = importServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    fireEvent.click(within(rowOf("새 은혜")).getByRole("button", { name: /위로/ }));
    await rowsShown(["기존 하나", "새 은혜", "기존 둘", "새 평안"]);
    fireEvent.click(importButton());

    await vi.waitFor(() => expect(importRequests(fetchMock)).toHaveLength(1));
    const [sent] = importRequests(fetchMock);
    expect(sent.path).toMatch(/\/teams\/t1\/conti-posts\/p1\/import$/);
    expect(sent.body).toStrictEqual({
      week_of: "2026-12-20",
      order: [{ score_id: "x" }, { post_order_no: 1 }, { score_id: "y" }, { post_order_no: 3 }],
    });
  });

  // AC-32
  it("AC-32 [아래로] 로 가져올 곡끼리 바꾼 순서가 POST 본문 order 에 그대로 실려야 한다", async () => {
    const fetchMock = importServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    fireEvent.click(within(rowOf("새 은혜")).getByRole("button", { name: /아래로/ }));
    await rowsShown(["기존 하나", "기존 둘", "새 평안", "새 은혜"]);
    fireEvent.click(importButton());

    await vi.waitFor(() => expect(importRequests(fetchMock)).toHaveLength(1));
    expect(importRequests(fetchMock)[0].body).toStrictEqual({
      week_of: "2026-12-20",
      order: [{ score_id: "x" }, { score_id: "y" }, { post_order_no: 3 }, { post_order_no: 1 }],
    });
  });

  // AC-32 — an empty week still sends the order the dialog shows (운영 2026-12-18: null dropped a drag).
  it("AC-32 빈 주차에서 [아래로] 로 바꾼 순서가 POST 본문 order 에 그대로 실려야 한다", async () => {
    // Arrange
    const fetchMock = importServer({
      plan: (_t, _p, weekOf) => reply(200, planBody(weekOf, { existing: [] })),
    });
    renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["새 은혜", "새 평안"]);

    // Act
    fireEvent.click(within(rowOf("새 은혜")).getByRole("button", { name: /아래로/ }));
    await rowsShown(["새 평안", "새 은혜"]);
    fireEvent.click(importButton());

    // Assert
    await vi.waitFor(() => expect(importRequests(fetchMock)).toHaveLength(1));
    expect(importRequests(fetchMock)[0].body).toStrictEqual({
      week_of: "2026-12-20",
      order: [{ post_order_no: 3 }, { post_order_no: 1 }],
    });
  });

  // AC-32 — 확정 A.
  it("AC-32 가져올 곡이 0곡이면 [가져오기] 가 비활성이고 눌러도 POST 가 없어야 한다", async () => {
    const fetchMock = importServer({
      plan: (_t, _p, weekOf) =>
        reply(
          200,
          planBody(weekOf, {
            songs: [
              { order_no: 1, title: "새 은혜", status: "skip" },
              { order_no: 2, title: "겹친 노래", status: "skip" },
            ],
          })
        ),
    });
    renderDialog();
    await vi.waitFor(() => expect(dialog().textContent).toContain("이미 있어 건너뜀 2곡"));

    expect(importButton().disabled).toBe(true);
    fireEvent.click(importButton());
    await settle();
    expect(importRequests(fetchMock)).toEqual([]);
  });

  // AC-32 — a preview that failed to load is not a reason to send.
  it("AC-32 미리보기를 읽지 못하면 [가져오기] 가 비활성이어야 한다", async () => {
    const fetchMock = importServer({ plan: () => reply(500) });
    renderDialog();
    await settle();

    expect(importButton().disabled).toBe(true);
    expect(importRequests(fetchMock)).toEqual([]);
  });
});

describe("가져오기 결과", () => {
  // AC-33
  it("AC-33 성공하면 onImported 를 팀 · 주차 · 결과로 한 번 불러야 한다", async () => {
    importServer({
      importPost: (_t, _p, body) =>
        reply(200, importedBody(body.week_of, { imported: 2, skipped: 1, blank: 1 })),
    });
    const { onImported, onClose } = renderDialog({ initialWeekOf: "2026-12-20" });
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

    fireEvent.click(importButton());

    await vi.waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(onImported).toHaveBeenCalledWith({
      teamId: "t1",
      weekOf: "2026-12-20",
      result: { weekOf: "2026-12-20", imported: 2, skipped: 1, blank: 1 },
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-33 — a second press while waiting does not import twice.
  it("AC-33 요청 중에 [가져오기] 를 다시 눌러도 POST 는 한 번이어야 한다", async () => {
    const pending = deferred(200, importedBody("2026-12-20"));
    const fetchMock = importServer({ importPost: () => pending.promise });
    renderDialog();
    await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);
    const button = importButton();

    fireEvent.click(button);
    fireEvent.click(button);
    await settle();

    expect(importRequests(fetchMock)).toHaveLength(1);
    await act(async () => pending.release());
  });

  // AC-33
  it.each([
    [409, "그 사이 날짜가 바뀌었습니다. 다시 열어 주세요."],
    [404, "게시글을 찾을 수 없습니다."],
    [429, "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요."],
  ])(
    "AC-33 %s '%s' 면 그 문구를 대화상자 안에 보이고 닫히지 않아야 한다",
    async (status, detail) => {
      importServer({ importPost: () => reply(status, { detail }) });
      const { onImported, onClose } = renderDialog();
      await rowsShown(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);

      fireEvent.click(importButton());

      const alert = await inDialog().findByRole("alert");
      expect(alert.textContent).toContain(detail);
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(rowTitles()).toEqual(["기존 하나", "기존 둘", "새 은혜", "새 평안"]);
      expect(onImported).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    }
  );
});
