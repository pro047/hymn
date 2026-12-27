/**
 * @vitest-environment jsdom
 *
 * The conti screen exists to be trusted: what it shows is what the PDF will
 * print. So the assertions here pin *values* the server sent — the page split,
 * the slot aspect ratio, the exact PATCH body — rather than shapes. A preview
 * that re-paginates in the browser, or a reorder that swaps instead of
 * inserting, still renders "two boxes with songs in them".
 *
 * fireEvent rather than user-event: the package is not a dependency, and native
 * HTML5 drag events have no user-event equivalent anyway.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";

import ContiPage from "./conti-page";
import { API_PATHS } from "../api/paths";
import { saveBlobAsFile } from "../lib/download";

// Mocked so the page test never touches jsdom's unimplemented navigation; what
// the download *does* is pinned in lib/download.test.ts instead.
vi.mock("../lib/download", () => ({ saveBlobAsFile: vi.fn() }));

const A = {
  score_id: "a",
  title: "은혜",
  starts_new_page: false,
  image_url: "https://cdn.test/a.png",
};
const B = {
  score_id: "b",
  title: "믿음",
  starts_new_page: false,
  image_url: "https://cdn.test/b.png",
};
// starts_new_page true and no file: the two values that must survive a round
// trip untouched — the break is relayed, the missing image gets a sentence.
const C = { score_id: "c", title: "소망", starts_new_page: true, image_url: null };

const contiOf = (pages, weekOf = "2026-09-13") => ({ week_of: weekOf, slot_ratio: 0.75, pages });

const THREE_SONGS = contiOf([[A, B], [C]]);

// C has no file on purpose (the "악보 파일이 없습니다." case), and the PDF
// endpoint refuses a whole week that contains such a song — so the download
// tests need a week where every song has one.
const C_WITH_FILE = { ...C, image_url: "https://cdn.test/c.png" };
const THREE_SONGS_ALL_WITH_FILES = contiOf([[A, B], [C_WITH_FILE]]);

// Two songs filled page 1 and 소망 spilled over: the split nobody asked for,
// so no song carries a break. Dropping into page 2's blank is what turns one
// on, and this is the layout that has one to turn on.
const C_BREAK_OFF = { ...C_WITH_FILE, starts_new_page: false };
const THREE_SONGS_NO_BREAK = contiOf([[A, B], [C_BREAK_OFF]]);

// The mirror image: page 1 was cut short on purpose, so 믿음 carries the break
// that made page 2 start. Dragging it back into page 1's blank is what clears
// that break — there is no button for it any more.
const B_BREAK_ON = { ...B, starts_new_page: true };
const SPLIT_AFTER_FIRST = contiOf([[A], [B_BREAK_ON, C_BREAK_OFF]]);

// An even song count, which is the case dragging alone cannot edit: every page
// is full, so padSlots emits no blank anywhere and there is no box to drop
// into. The scissors is the only way to split this week.
const D = {
  score_id: "d",
  title: "사랑",
  starts_new_page: false,
  image_url: "https://cdn.test/d.png",
};
const FOUR_SONGS = contiOf([
  [A, B],
  [C_BREAK_OFF, D],
]);

const PDF_BLOB = new Blob(["%PDF-1.4"], { type: "application/pdf" });

function replyOf(reply) {
  const status = reply.status ?? 200;
  // headers included because the PDF filename is read from
  // Content-Disposition first; without them the code under test cannot tell
  // "the server named this file" from "fall back to state".
  const headers = new Headers(reply.headers ?? {});
  return Promise.resolve({
    ok: status < 400,
    status,
    headers,
    json: async () => reply.body ?? {},
    blob: async () => reply.blob ?? PDF_BLOB,
  });
}

/**
 * Routes by URL and method, which is enough: the page speaks to exactly three
 * endpoints. `order` may be a list, consumed one reply per PATCH, so a test can
 * make the server answer with an order the client never sent.
 * Returns the call log — url, method and the parsed body.
 */
function mockApi({ conti = { body: THREE_SONGS }, order = { body: THREE_SONGS }, pdf = {} } = {}) {
  const calls = [];
  const orderReplies = Array.isArray(order) ? [...order] : null;

  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });

      let reply;
      if (url.endsWith("/pdf")) reply = pdf;
      else if (method === "PATCH") {
        // The last reply repeats, so an unexpected extra PATCH fails on the
        // call-count assertion rather than on a crash inside the page.
        reply = orderReplies
          ? orderReplies.length > 1
            ? orderReplies.shift()
            : orderReplies[0]
          : order;
      } else reply = conti;

      // A request that never settles — the only way to observe the "in flight"
      // UI, which is otherwise gone by the time an assertion runs.
      if (reply.pending) return new Promise(() => {});
      return replyOf(reply);
    })
  );
  return calls;
}

const renderConti = (path = "/teams/t1/conti/2026-09-13") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/teams/:teamId/conti/:week" element={<ContiPage />} />
      </Routes>
    </MemoryRouter>
  );

/** Moves the route to another week from inside the router, as a link would. */
function WeekNav({ to }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(`/teams/t1/conti/${to}`)}>
      주차이동
    </button>
  );
}

const renderContiWithWeekNav = (to) =>
  render(
    <MemoryRouter initialEntries={["/teams/t1/conti/2026-09-13"]}>
      <Routes>
        <Route
          path="/teams/:teamId/conti/:week"
          element={
            <>
              <WeekNav to={to} />
              <ContiPage />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );

const slot = (name) => screen.getByRole("group", { name });
const slotNames = () =>
  screen.getAllByRole("group").map((element) => element.getAttribute("aria-label"));
const patchCalls = (calls) => calls.filter((call) => call.method === "PATCH");

/** Resolves once the first load has painted, so no test asserts on the spinner. */
const waitForLoaded = () => screen.findByRole("group", { name: "은혜" });

beforeEach(() => {
  // apiFetch sends no Authorization header without this, and every stub answers
  // 200 regardless — but a 401 would take the refresh path and endSession(),
  // which is a failure mode worth keeping out of these tests entirely.
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("미리보기", () => {
  it("서버가 나눈 페이지 수만큼 쪽 상자를 그려야 한다", async () => {
    // Arrange & Act — 3 songs over 2 pages. A browser that re-chunked by
    // twos would still make 2 boxes, so the split itself is checked below.
    mockApi();
    renderConti();
    await waitForLoaded();

    // Assert
    expect(
      screen.getAllByRole("region").map((element) => element.getAttribute("aria-label"))
    ).toEqual(["1쪽", "2쪽"]);
  });

  it("곡이 모자란 쪽은 빈 칸으로 채워야 한다", async () => {
    // Arrange & Act
    mockApi();
    renderConti();
    await waitForLoaded();

    // Assert — page 2 holds 소망 alone because its starts_new_page broke there;
    // the second slot is blank, not the next song pulled forward.
    const second = within(screen.getByRole("region", { name: "2쪽" }));
    expect(second.getAllByRole("group").map((el) => el.getAttribute("aria-label"))).toEqual([
      "소망",
      "빈 칸",
    ]);
    const first = within(screen.getByRole("region", { name: "1쪽" }));
    expect(first.getAllByRole("group").map((el) => el.getAttribute("aria-label"))).toEqual([
      "은혜",
      "믿음",
    ]);
  });

  it("칸마다 그 곡의 악보 이미지를 보여줘야 한다", async () => {
    // Arrange & Act
    mockApi();
    renderConti();
    await waitForLoaded();

    // Assert
    const image = within(slot("은혜")).getByRole("img");
    expect([image.getAttribute("src"), image.getAttribute("alt")]).toEqual([
      "https://cdn.test/a.png",
      "은혜",
    ]);
    expect(within(slot("믿음")).getByRole("img").getAttribute("src")).toBe(
      "https://cdn.test/b.png"
    );
  });

  it("칸 비율은 응답의 slot_ratio를 그대로 써야 한다", async () => {
    // Arrange & Act — 0.75 is not the production ratio; a CSS file or a
    // Tailwind class with a hard-coded number cannot make this pass.
    mockApi();
    renderConti();
    await waitForLoaded();

    // Assert — the blank slot is measured too: a page whose only song is short
    // must still reserve a full-size second slot, or the preview lies about
    // where the printed song sits.
    expect(slot("은혜").style.getPropertyValue("--conti-slot-ratio")).toBe("0.75");
    expect(slot("빈 칸").style.getPropertyValue("--conti-slot-ratio")).toBe("0.75");
  });

  it("악보 파일이 없는 곡은 없다고 알려야 한다", async () => {
    // Arrange & Act
    mockApi();
    renderConti();
    await waitForLoaded();

    // Assert
    expect(within(slot("소망")).queryByRole("img")).toBeNull();
    expect(within(slot("소망")).getByText("악보 파일이 없습니다.")).toBeTruthy();
  });
});

describe("순서 변경", () => {
  it("첫 곡은 위로, 마지막 곡은 아래로가 잠겨야 한다", async () => {
    // Arrange & Act
    mockApi();
    renderConti();
    await waitForLoaded();

    // Assert — the ends are locked, the middle is not. Locking everything
    // would also pass a "first is disabled" check on its own.
    expect(screen.getByRole("button", { name: "은혜 위로" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "소망 아래로" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "은혜 아래로" }).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "소망 위로" }).disabled).toBe(false);
  });

  it("곡이 하나뿐이면 위아래가 모두 잠기고 화면은 멀쩡해야 한다", async () => {
    // Arrange & Act
    mockApi({ conti: { body: contiOf([[A]]) } });
    renderConti();
    await waitForLoaded();

    // Assert
    expect(screen.getByRole("button", { name: "은혜 위로" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "은혜 아래로" }).disabled).toBe(true);
    expect(slotNames()).toEqual(["은혜", "빈 칸"]);
  });

  it("아래로는 빈 칸을 건너뛰고 다음 곡과 맞바꿔야 한다", async () => {
    // Arrange — page 1 holds 은혜 alone, so the box right after it is a blank.
    // Stepping into that blank would put 은혜 back where it already is: a
    // button that looks available and sends nothing.
    const calls = mockApi({ conti: { body: SPLIT_AFTER_FIRST } });
    renderConti();
    await waitForLoaded();
    expect(slotNames()).toEqual(["은혜", "빈 칸", "믿음", "소망"]);

    // Act
    fireEvent.click(screen.getByRole("button", { name: "은혜 아래로" }));

    // Assert — 은혜 and 믿음 traded boxes, so 은혜 now starts page 2.
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({
      items: [
        { score_id: "b", starts_new_page: false },
        { score_id: "a", starts_new_page: true },
        { score_id: "c", starts_new_page: false },
      ],
    });
  });

  it("아래로를 누르면 그 주차 곡 전체를 바뀐 순서로 보내야 한다", async () => {
    // Arrange
    const calls = mockApi();
    renderConti();
    await waitForLoaded();

    // Act — 믿음 sits in page 1 slot 2; the song after it is 소망, alone on
    // page 2. The two trade boxes.
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));

    // Assert — every song exactly once, and the breaks are recomputed from
    // where the songs ended up: 소망 joined page 1 so its break is gone, and
    // 믿음 now starts page 2 so it has one. A partial list is a 400 from the
    // server (ContiOrderMismatch).
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    const [patch] = patchCalls(calls);
    expect(patch.url.endsWith("/weeks/2026-09-13/conti/order")).toBe(true);
    expect(patch.body).toEqual({
      items: [
        { score_id: "a", starts_new_page: false },
        { score_id: "c", starts_new_page: false },
        { score_id: "b", starts_new_page: true },
      ],
    });
  });

  it("응답 순서가 보낸 순서와 달라도 화면은 응답을 따라야 한다", async () => {
    // Arrange — the client asks for [a, c, b]; the server answers [c, a, b].
    // Only a screen drawn from the response can show 소망 first.
    const calls = mockApi({ order: { body: contiOf([[C, A], [B]]) } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));

    // Assert
    await waitFor(() => expect(slotNames()).toEqual(["소망", "은혜", "믿음", "빈 칸"]));
    expect(patchCalls(calls)[0].body.items.map((item) => item.score_id)).toEqual(["a", "c", "b"]);
  });

  it("연속으로 옮기면 두 번째 요청은 첫 응답의 순서를 기준으로 해야 한다", async () => {
    // Arrange — the server answers the first move with [은혜, 소망, 믿음].
    const calls = mockApi({ order: [{ body: contiOf([[A, C], [B]]) }, { body: THREE_SONGS }] });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));
    await waitFor(() => expect(slotNames()).toEqual(["은혜", "소망", "믿음", "빈 칸"]));
    fireEvent.click(screen.getByRole("button", { name: "소망 위로" }));

    // Assert — a handler still closed over the *first* order would read index 1
    // as 믿음 and send [b, a, c].
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(2));
    expect(patchCalls(calls)[1].body.items.map((item) => item.score_id)).toEqual(["c", "a", "b"]);
  });

  it("곡 위에 끌어다 놓으면 자리를 맞바꿔야 한다", async () => {
    // Arrange — 은혜 and 믿음 fill page 1; 소망 is alone on page 2.
    const calls = mockApi();
    renderConti();
    await waitForLoaded();

    // Act — drag 소망 onto 은혜
    fireEvent.dragStart(slot("소망"));
    fireEvent.dragOver(slot("은혜"));
    fireEvent.drop(slot("은혜"));

    // Assert — an insert would send [c, a, b] and push 믿음 onto page 2,
    // moving a song nobody dragged. The swap leaves 믿음 where it was, so
    // both pages keep their size and the layout stays reproducible.
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body.items.map((item) => item.score_id)).toEqual(["c", "b", "a"]);
  });

  it("빈 칸에 끌어다 놓으면 그 쪽으로 옮기고 나누기를 켜야 한다", async () => {
    // Arrange — the automatic split: 은혜·믿음 on page 1, 소망 spilled onto
    // page 2, nobody carrying a break.
    const calls = mockApi({ conti: { body: THREE_SONGS_NO_BREAK } });
    renderConti();
    await waitForLoaded();

    // Act — drop 믿음 into page 2's blank
    fireEvent.dragStart(slot("믿음"));
    fireEvent.dragOver(slot("빈 칸"));
    fireEvent.drop(slot("빈 칸"));

    // Assert — [은혜] [소망, 믿음]. Only a break on 소망 reproduces a page
    // holding one song, and chunk_pages would otherwise glue 은혜 and 소망
    // back together — so this flag is the whole reason the layout survives.
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({
      items: [
        { score_id: "a", starts_new_page: false },
        { score_id: "c", starts_new_page: true },
        { score_id: "b", starts_new_page: false },
      ],
    });
  });

  it("앞 쪽 빈 칸으로 끌어오면 나누기가 꺼져야 한다", async () => {
    // Arrange — page 1 was cut short on purpose, so 믿음 carries the break.
    // There is no button to clear it; dragging is the only way.
    const calls = mockApi({ conti: { body: SPLIT_AFTER_FIRST } });
    renderConti();
    await waitForLoaded();

    // Act — drop 믿음 into page 1's blank
    fireEvent.dragStart(slot("믿음"));
    fireEvent.dragOver(slot("빈 칸"));
    fireEvent.drop(slot("빈 칸"));

    // Assert — [은혜, 믿음] [소망]: 믿음 stopped starting a page, so its break
    // is gone, and 소망 now starts one. A relayed flag would send true for
    // 믿음 and split the page the leader just closed.
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({
      items: [
        { score_id: "a", starts_new_page: false },
        { score_id: "b", starts_new_page: false },
        { score_id: "c", starts_new_page: true },
      ],
    });
  });

  it("자기 쪽의 빈 칸에 놓으면 아무 요청도 보내지 않아야 한다", async () => {
    // Arrange — 소망 is alone on page 2, and the blank beside it is its own
    // page's. Moving there changes neither the order nor the pages.
    const calls = mockApi();
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.dragStart(slot("소망"));
    fireEvent.dragOver(slot("빈 칸"));
    fireEvent.drop(slot("빈 칸"));

    // Assert — synchronous on purpose: apiFetch calls fetch before its first
    // await, so a request, if sent, would already be in the log.
    expect(patchCalls(calls)).toHaveLength(0);
  });

  it("같은 이동이면 드래그와 버튼이 같은 요청을 보내야 한다", async () => {
    // Arrange & Act — move 믿음 down one, by button
    const buttonCalls = mockApi();
    renderConti();
    await waitForLoaded();
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));
    await waitFor(() => expect(patchCalls(buttonCalls)).toHaveLength(1));

    cleanup();
    vi.unstubAllGlobals();

    // Act — the same move, by drag
    const dragCalls = mockApi();
    renderConti();
    await waitForLoaded();
    fireEvent.dragStart(slot("믿음"));
    fireEvent.dragOver(slot("소망"));
    fireEvent.drop(slot("소망"));
    await waitFor(() => expect(patchCalls(dragCalls)).toHaveLength(1));

    // Assert — two ways in, one reorder function. A second copy of the logic
    // behind the drag path would drift from the buttons here.
    expect(patchCalls(dragCalls)[0].body).toEqual(patchCalls(buttonCalls)[0].body);
  });

  it("제자리에 놓으면 아무 요청도 보내지 않아야 한다", async () => {
    // Arrange
    const calls = mockApi();
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.dragStart(slot("믿음"));
    fireEvent.dragOver(slot("믿음"));
    fireEvent.drop(slot("믿음"));

    // Assert — synchronous on purpose: apiFetch calls fetch before its first
    // await, so a request, if sent, would already be in the log.
    expect(patchCalls(calls)).toHaveLength(0);
  });

  it("끌기 없이 놓기만 일어나면 아무 요청도 보내지 않아야 한다", async () => {
    // Arrange — a drop whose drag started outside the preview (or a second drop
    // after the position was consumed) has no source box to move.
    const calls = mockApi();
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.drop(slot("은혜"));
    fireEvent.dragStart(slot("소망"));
    fireEvent.drop(slot("은혜"));
    fireEvent.drop(slot("믿음"));

    // Assert — exactly one move: the third drop finds the ref already cleared.
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body.items.map((item) => item.score_id)).toEqual(["c", "b", "a"]);
  });

  it("저장에 실패하면 서버 문구를 보이고 순서는 그대로여야 한다", async () => {
    // Arrange
    const calls = mockApi({
      order: { status: 400, body: { detail: "콘티에 있는 모든 곡을 보내야 합니다." } },
    });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));

    // Assert — no optimistic update to roll back, so the screen never moved.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("콘티에 있는 모든 곡을 보내야 합니다.");
    expect(slotNames()).toEqual(["은혜", "믿음", "소망", "빈 칸"]);
    // And the screen is usable again — a stuck isSaving would lock every move.
    expect(screen.getByRole("button", { name: "믿음 아래로" }).disabled).toBe(false);
    expect(patchCalls(calls)).toHaveLength(1);
  });

  it("실패한 뒤 성공하면 이전 오류 문구가 사라져야 한다", async () => {
    // Arrange — the first PATCH is rejected, the second is accepted. One alert
    // slot is shared by load/save/PDF, so a stale message left behind would
    // read as if the move that just worked had failed.
    mockApi({
      order: [
        { status: 400, body: { detail: "콘티에 있는 모든 곡을 보내야 합니다." } },
        { body: contiOf([[C, A], [B]]) },
      ],
    });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));

    // Assert
    await waitFor(() => expect(slotNames()).toEqual(["소망", "은혜", "믿음", "빈 칸"]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("저장하는 동안 순서 버튼이 잠겨야 한다", async () => {
    // Arrange
    mockApi({ order: { pending: true } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));

    // Assert — the two that were enabled before the click are now locked, so a
    // second reorder cannot race the first.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "은혜 아래로" }).disabled).toBe(true)
    );
    expect(screen.getByRole("button", { name: "소망 위로" }).disabled).toBe(true);
  });
});

describe("빈 주차", () => {
  it("곡이 없으면 안내만 보이고 오류로 다루지 않아야 한다", async () => {
    // Arrange & Act — the server answers 200 with pages: [], not 404.
    mockApi({ conti: { body: contiOf([]) } });
    renderConti();

    // Assert
    expect(await screen.findByText("아직 등록된 곡이 없습니다.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("곡이 없으면 PDF 버튼을 그리지 않아야 한다", async () => {
    // Arrange & Act — GET /weeks/{week}/pdf answers 404 for an empty week, so
    // an offered button could only turn "no songs yet" into a failure message.
    mockApi({ conti: { body: contiOf([]) } });
    renderConti();
    await screen.findByText("아직 등록된 곡이 없습니다.");

    // Assert
    expect(screen.queryByRole("button", { name: "PDF 내려받기" })).toBeNull();
  });
});

describe("PDF 내려받기", () => {
  it("그 주차의 PDF를 요청해야 한다", async () => {
    // Arrange
    const calls = mockApi({ conti: { body: THREE_SONGS_ALL_WITH_FILES } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/pdf"))).toBe(true));
    const pdfCall = calls.find((call) => call.url.endsWith("/pdf"));
    expect(pdfCall.url.endsWith("/weeks/2026-09-13/pdf")).toBe(true);
    expect(pdfCall.method).toBe("GET");
  });

  it("받은 내용을 주차 이름의 파일로 저장해야 한다", async () => {
    // Arrange
    mockApi({ conti: { body: THREE_SONGS_ALL_WITH_FILES }, pdf: { blob: PDF_BLOB } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalled());
    expect(saveBlobAsFile.mock.calls).toEqual([[PDF_BLOB, "conti-2026-09-13.pdf"]]);
  });

  it("주소가 평일이면 제목 · 요청 · 파일명이 모두 그 날이어야 한다", async () => {
    // Arrange — 2026-09-09 is a Wednesday with a conti of its own. The clock is
    // pinned because the title names the year once it is not this year.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 9, 12) });
    const calls = mockApi({ conti: { body: contiOf([[A, B], [C_WITH_FILE]], "2026-09-09") } });
    renderConti("/teams/t1/conti/2026-09-09");
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalled());
    expect(saveBlobAsFile.mock.calls[0][1]).toBe("conti-2026-09-09.pdf");
    expect(calls.find((call) => call.url.endsWith("/pdf")).url).toContain("/weeks/2026-09-09/pdf");
    expect(screen.getByRole("heading", { name: "9월 9일(수) 콘티" })).toBeTruthy();
  });

  it("만드는 동안 버튼이 잠기고 진행 중임을 알려야 한다", async () => {
    // Arrange — the PDF takes seconds to render; without this the leader
    // cannot tell a slow request from a dead button and clicks again.
    mockApi({ conti: { body: THREE_SONGS_ALL_WITH_FILES }, pdf: { pending: true } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    const button = await screen.findByRole("button", { name: "PDF 만드는 중…" });
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "PDF 내려받기" })).toBeNull();
  });

  it("PDF가 실패하면 문구를 보이고 진행 표시를 풀어야 한다", async () => {
    // Arrange
    mockApi({
      conti: { body: THREE_SONGS_ALL_WITH_FILES },
      pdf: { status: 502, body: { detail: "PDF를 만들지 못했습니다." } },
    });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("PDF를 만들지 못했습니다.");
    const button = screen.getByRole("button", { name: "PDF 내려받기" });
    expect(button.disabled).toBe(false);
    expect(saveBlobAsFile).not.toHaveBeenCalled();
  });
});

describe("첫 로드", () => {
  it("아직 응답이 없으면 불러오는 중임을 알려야 한다", () => {
    // Arrange & Act — the request never settles, which is the only way to hold
    // the screen in its first-load state long enough to look at it.
    mockApi({ conti: { pending: true } });
    renderConti();

    // Assert — and specifically not the empty-week notice: pages is null, not
    // [], and a screen that treated the two the same would tell the leader
    // there are no songs every time the network is slow.
    expect(screen.getByText("콘티를 불러오는 중…")).toBeTruthy();
    expect(screen.queryByText("아직 등록된 곡이 없습니다.")).toBeNull();
    expect(screen.queryByRole("button", { name: "PDF 내려받기" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("불러오기 실패", () => {
  it("콘티를 못 불러오면 서버 문구를 보여줘야 한다", async () => {
    // Arrange & Act
    mockApi({ conti: { status: 500, body: { detail: "콘티를 불러오지 못했습니다." } } });
    renderConti();

    // Assert — and nothing that would imply an answer arrived.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("콘티를 불러오지 못했습니다.");
    expect(screen.queryAllByRole("region")).toEqual([]);
    expect(screen.queryByText("아직 등록된 곡이 없습니다.")).toBeNull();
  });

  it("요청 자체가 실패하면 네트워크 오류를 알려야 한다", async () => {
    // Arrange — fetch rejects: no status, no body, nothing readApiError can read.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
    );

    // Act
    renderConti();

    // Assert
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("네트워크 오류로 요청에 실패했습니다.");
  });
});

// --- code review 2026-09-07: findings pinned here --------------------------

describe("코드리뷰 반영", () => {
  it("악보 파일이 없는 곡이 있으면 PDF 버튼 대신 이유를 보여야 한다", async () => {
    // Arrange — build_week_conti_pdf refuses the whole week with 502 when any
    // song has no file, so a button here could only ever fail.
    mockApi({ conti: { body: THREE_SONGS } }); // C has image_url: null
    renderConti();
    await waitForLoaded();

    // Act & Assert
    expect(screen.queryByRole("button", { name: "PDF 내려받기" })).toBeNull();
    // Named in the notice, not just counted: the leader has to know which song
    // to re-upload. "소망" also labels its own slot, so the assertion reads the
    // notice's own text rather than searching the page for the title.
    const notice = screen.getByText(/악보 파일이 없는 곡이 있어/);
    expect(notice.textContent).toContain("소망");
  });

  it("저장 중에는 곡을 끌 수 없어야 한다", async () => {
    // Arrange — gating only the buttons left the drag path open, so a second
    // reorder could be computed from the pre-move list and land last.
    let releaseOrder;
    mockApi({
      conti: { body: THREE_SONGS_ALL_WITH_FILES },
      order: { body: THREE_SONGS_ALL_WITH_FILES, wait: new Promise((r) => (releaseOrder = r)) },
    });
    renderConti();
    await waitForLoaded();

    // Act — start a save and look at the slot while it is in flight
    fireEvent.click(screen.getByRole("button", { name: "은혜 아래로" }));

    // Assert
    await waitFor(() => expect(slot("은혜").getAttribute("draggable")).toBe("false"));
    releaseOrder?.();
  });

  it("PDF 파일명은 서버가 붙인 이름을 따라야 한다", async () => {
    // Arrange — the header names a week the client never holds, so this fails
    // for any implementation that builds the name from its own state.
    //
    // ASCII on purpose: Headers rejects non-ISO-8859-1 values with a
    // TypeError, which downloadPdf's catch would report as a network error.
    //
    // The real hazard it guards is narrower: `weekOf` starts as the URL param
    // and is only corrected by a successful conti GET, so a name from state
    // could label a Sunday file with a Wednesday. That exact sequence is not
    // reachable through the screen today (a failed GET renders no button), so
    // the fixture makes the two sources disagree on purpose rather than
    // reproducing it.
    mockApi({
      conti: { body: THREE_SONGS_ALL_WITH_FILES },
      pdf: {
        headers: { "Content-Disposition": 'attachment; filename="conti-named-by-server.pdf"' },
      },
    });
    renderConti("/teams/t1/conti/2026-09-09");
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalled());
    expect(saveBlobAsFile.mock.calls[0][1]).toBe("conti-named-by-server.pdf");
  });

  it("가위는 쪽 안의 곡 사이에만 있고 쪽 사이·첫 곡 앞에는 없어야 한다", async () => {
    // Arrange — [은혜, 믿음] [소망]. The only seam inside a page is 은혜|믿음.
    // 소망 opens page 2, so there is nothing to cut in front of it; closing
    // that split back up is what dragging it into page 1's blank does.
    mockApi({ conti: { body: THREE_SONGS_NO_BREAK } });
    renderConti();
    await waitForLoaded();

    // Act & Assert
    expect(
      screen.getAllByRole("button", { name: /나누기/ }).map((b) => b.getAttribute("aria-label"))
    ).toEqual(["믿음 앞에서 나누기"]);
    expect(screen.queryByRole("button", { name: /은혜 앞/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /소망 앞/ })).toBeNull();
  });

  it("쪽이 전부 꽉 찬 주차도 가위로 나눌 수 있어야 한다", async () => {
    // Arrange — 4 songs, so every page is full and padSlots emits no blank at
    // all. Dragging can only swap here; without the scissors this week could
    // never be split. This is the case the code review found unreachable.
    const calls = mockApi({ conti: { body: FOUR_SONGS } });
    renderConti();
    await waitForLoaded();
    expect(screen.queryAllByRole("group", { name: "빈 칸" })).toEqual([]);

    // Act — cut in front of 믿음
    fireEvent.click(screen.getByRole("button", { name: "믿음 앞에서 나누기" }));

    // Assert — one seam added, the running order untouched. 소망's flag stays
    // false: page 2 started there because page 1 filled up, not because anyone
    // asked, and freezing that in would answer [은혜][믿음][소망,사랑] — two
    // cuts for one click.
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({
      items: [
        { score_id: "a", starts_new_page: false },
        { score_id: "b", starts_new_page: true },
        { score_id: "c", starts_new_page: false },
        { score_id: "d", starts_new_page: false },
      ],
    });
  });

  it("주차를 옮긴 뒤 도착한 이전 주차의 응답을 그리지 않아야 한다", async () => {
    // Arrange — the PATCH for week A is held open, the route moves to week B,
    // B's GET lands first, and only then does A's PATCH answer. Without a
    // guard that late response repaints week A's conti under week B's URL,
    // and the next drag would PATCH B with A's score_ids for a 400.
    let answerPatch;
    const heldPatch = new Promise((resolve) => {
      answerPatch = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((input, init = {}) => {
        const url = String(input);
        if ((init.method ?? "GET") === "PATCH") return heldPatch;
        if (url.includes("2026-09-20")) return replyOf({ body: contiOf([[D]], "2026-09-20") });
        return replyOf({ body: THREE_SONGS });
      })
    );
    renderContiWithWeekNav("2026-09-20");
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));
    fireEvent.click(screen.getByRole("button", { name: "주차이동" }));
    await screen.findByRole("group", { name: "사랑" });
    answerPatch(await replyOf({ body: THREE_SONGS }));

    // Assert — week B stays on screen. 은혜 belongs to week A and must not
    // come back.
    await waitFor(() => expect(slotNames()).toEqual(["사랑", "빈 칸"]));
    expect(screen.queryByRole("group", { name: "은혜" })).toBeNull();
  });

  it("저장 중에는 가위가 잠겨야 한다", async () => {
    // Arrange
    mockApi({ conti: { body: FOUR_SONGS }, order: { pending: true } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "은혜 아래로" }));

    // Assert
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /나누기/ }).every((b) => b.disabled)).toBe(true)
    );
  });

  it("저장 중에는 빈 칸이 드롭을 받지 않아야 한다", async () => {
    // Arrange — the buttons are disabled during a save, and the drop path has
    // to close with them: a second edit computed from the pre-save layout
    // would land after the first response and win.
    const calls = mockApi({
      conti: { body: THREE_SONGS_NO_BREAK },
      order: { pending: true },
    });
    renderConti();
    await waitForLoaded();

    // Act — start a save, then try to drop into the blank while it is in
    // flight. dragStart is fired first so the source is set either way.
    fireEvent.dragStart(slot("믿음"));
    fireEvent.click(screen.getByRole("button", { name: "은혜 아래로" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "은혜 아래로" }).disabled).toBe(true)
    );
    fireEvent.drop(slot("빈 칸"));

    // Assert — still just the one PATCH the button started.
    expect(patchCalls(calls)).toHaveLength(1);
  });
});

// AC-413: the page sits under a team's address, and every request it makes
// names that team — a request to the old unprefixed /weeks/... would reach
// whichever team the server picked, or a 409 for an account in two.
describe("팀 주소", () => {
  const TEAM_WEEK = /\/teams\/t1\/weeks\/2026-09-13\//;

  // AC-413
  it("그 팀 주차의 콘티를 팀 주소로 읽어야 한다", async () => {
    // Arrange
    const calls = mockApi();

    // Act
    renderConti();
    await waitForLoaded();

    // Assert
    const reads = calls.filter((call) => call.method === "GET");
    expect(reads).toHaveLength(1);
    expect(reads[0].url).toMatch(/\/teams\/t1\/weeks\/2026-09-13\/conti$/);
  });

  // AC-413
  it("순서를 바꾸면 그 팀 주차의 순서 주소로 보내야 한다", async () => {
    // Arrange
    const calls = mockApi();
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "믿음 아래로" }));

    // Assert
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].url).toMatch(/\/teams\/t1\/weeks\/2026-09-13\/conti\/order$/);
    expect(calls.every((call) => TEAM_WEEK.test(call.url))).toBe(true);
  });

  // AC-413
  it("PDF는 그 팀 주차의 PDF 주소로 받아야 한다", async () => {
    // Arrange
    const calls = mockApi({ conti: { body: THREE_SONGS_ALL_WITH_FILES } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "PDF 내려받기" }));

    // Assert
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/pdf"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/pdf")).url).toMatch(
      /\/teams\/t1\/weeks\/2026-09-13\/pdf$/
    );
    expect(calls.every((call) => TEAM_WEEK.test(call.url))).toBe(true);
  });

  // AC-413
  it("속하지 않은 팀이라 404를 받으면 팀 화면 거부 안내만 보여줘야 한다", async () => {
    // Arrange
    mockApi({ conti: { status: 404, body: { detail: "팀을 찾을 수 없습니다." } } });

    // Act
    renderConti();

    // Assert — the denial and a way back, and not one slot drawn.
    expect(await screen.findByText(/이 팀의 화면을 볼 수 없습니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "메인으로" }).getAttribute("href")).toBe("/");
    expect(screen.queryAllByRole("group")).toHaveLength(0);
  });
});

// M9 9.2: a blank slot is a song placed in the week with no sheet yet
// (is_blank true, image_url null). It is not a missing file — the PDF prints it
// as an empty bordered box — so it must not block the PDF button the way a
// broken file does, and it gets its own [악보 올리기] (DESIGN.md 2-9 · 2-10).
const A_LINKED = { ...A, song_id: "ga", is_blank: false };
const B_LINKED = { ...B, song_id: "gb", is_blank: false };
const BLANK_G = {
  score_id: "g-row",
  title: "주의 은혜라",
  starts_new_page: false,
  image_url: null,
  song_id: "g1",
  is_blank: true,
};
// The song behind this row was deleted from the library, so song_id is null
// and only the week's own score routes can fill it ([결정] 1 = 예).
const ORPHAN_BLANK = {
  score_id: "o1",
  title: "나의 하나님",
  starts_new_page: false,
  image_url: null,
  song_id: null,
  is_blank: true,
};

const WEEK = "2026-09-13";
const SIGNED = { upload_url: "https://s3.example.com/put?sig=1", s3_key: "scores/t1/new.png" };

const pngFile = () => new File(["png-bytes"], "sheet.png", { type: "image/png" });

/**
 * The upload path speaks to three more endpoints than mockApi knows, and one
 * of them (the S3 PUT) carries a File, which mockApi's JSON.parse cannot read.
 * `conti` is a list of GET replies, one per read, the last one repeating — so a
 * test can tell the first load from the re-read after the PATCH.
 */
function mockUploadApi({ conti, sign = { body: SIGNED }, put = {}, patch = { body: {} } }) {
  const calls = [];
  const contiReplies = [...conti];
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      const body = typeof init.body === "string" ? JSON.parse(init.body) : (init.body ?? null);
      calls.push({ url, method, body });

      let reply;
      if (method === "POST") reply = sign;
      else if (method === "PUT") reply = put;
      else if (method === "PATCH") reply = patch;
      else reply = contiReplies.length > 1 ? contiReplies.shift() : contiReplies[0];

      if (reply.pending) return new Promise(() => {});
      return replyOf(reply);
    })
  );
  return calls;
}

const requestLine = (calls) => calls.map((call) => [call.method, call.url]);
const uploadButton = (title) => screen.queryByRole("button", { name: `${title} 악보 올리기` });
const fileInputOf = (title) => slot(title).querySelector('input[type="file"]');

describe("빈 자리 PDF·순서", () => {
  // AC-23
  it("빈 자리와 악보 곡만 있는 주차면 PDF 내려받기 버튼이 보여야 한다 AC-23", async () => {
    // Arrange & Act
    mockApi({ conti: { body: contiOf([[A_LINKED, BLANK_G]]) } });
    renderConti();
    await waitForLoaded();

    // Assert
    expect(screen.getByRole("button", { name: "PDF 내려받기" }).disabled).toBe(false);
    expect(screen.queryByText(/악보 파일이 없는 곡이 있어/)).toBeNull();
  });

  // AC-23: the old "no file" case keeps its sentence, and a blank slot next to
  // it is not listed as one of the songs without a file.
  it("빈 자리가 아닌 image_url null 곡이 있으면 그 곡만 안내문에 들어가야 한다 AC-23", async () => {
    // Arrange & Act
    mockApi({ conti: { body: contiOf([[A_LINKED, BLANK_G], [C]]) } });
    renderConti();
    await waitForLoaded();

    // Assert
    expect(screen.queryByRole("button", { name: "PDF 내려받기" })).toBeNull();
    expect(
      screen.getByText("악보 파일이 없는 곡이 있어 PDF를 만들 수 없습니다: 소망")
    ).toBeTruthy();
  });

  // AC-23 · AC-22
  it("빈 자리 칸은 화면에서 '악보 없음' 으로 보이고 이미지가 없어야 한다 AC-23", async () => {
    // Arrange & Act
    mockApi({ conti: { body: contiOf([[A_LINKED, BLANK_G]]) } });
    renderConti();
    await waitForLoaded();

    // Assert
    expect(within(slot("주의 은혜라")).getByText("악보 없음")).toBeTruthy();
    expect(within(slot("주의 은혜라")).queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button", { name: "주의 은혜라 편집" })).toBeNull();
  });

  // AC-23: the new keys on the item (song_id, is_blank) must not leak into the
  // order body — the server's schema takes score_id and starts_new_page only.
  it("빈 자리가 섞인 주차에서 옮기면 순서 PATCH 본문이 지금과 같은 모양이어야 한다 AC-23", async () => {
    // Arrange
    const calls = mockApi({ conti: { body: contiOf([[A_LINKED, BLANK_G], [B_LINKED]]) } });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "은혜 아래로" }));

    // Assert
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    const [patch] = patchCalls(calls);
    expect(patch.url).toBe(API_PATHS.teamWeekContiOrder("t1", WEEK));
    expect(patch.body).toEqual({
      items: [
        { score_id: "g-row", starts_new_page: false },
        { score_id: "a", starts_new_page: false },
        { score_id: "b", starts_new_page: true },
      ],
    });
  });
});

describe("빈 자리 악보 올리기", () => {
  // AC-36
  it("빈 자리 칸에만 '<제목> 악보 올리기' 가 있고 다른 칸에는 없어야 한다 AC-36", async () => {
    // Arrange & Act
    mockUploadApi({ conti: [{ body: contiOf([[A_LINKED, BLANK_G], [C]]) }] });
    renderConti();
    await waitForLoaded();

    // Assert
    expect(uploadButton("주의 은혜라").disabled).toBe(false);
    expect(uploadButton("은혜")).toBeNull();
    expect(uploadButton("소망")).toBeNull();
    expect(screen.getAllByRole("button", { name: / 악보 올리기$/ })).toHaveLength(1);
  });

  // AC-36
  it("곡이 있는 빈 자리에 파일을 고르면 곡 서명 → PUT → 곡 PATCH → 콘티 다시 읽기 순서여야 한다 AC-36", async () => {
    // Arrange — the re-read answers with the slot filled, which is what the
    // backend's fill_blank_song leaves behind.
    const filled = { ...BLANK_G, image_url: "https://cdn.test/g1.png", is_blank: false };
    const calls = mockUploadApi({
      conti: [{ body: contiOf([[A_LINKED, BLANK_G]]) }, { body: contiOf([[A_LINKED, filled]]) }],
    });
    renderConti();
    await waitForLoaded();
    const file = pngFile();

    // Act
    fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [file] } });

    // Assert
    await waitFor(() =>
      expect(within(slot("주의 은혜라")).getByRole("img").getAttribute("src")).toBe(
        "https://cdn.test/g1.png"
      )
    );
    expect(requestLine(calls)).toEqual([
      ["GET", API_PATHS.teamWeekConti("t1", WEEK)],
      ["POST", API_PATHS.teamSongFile("t1", "g1")],
      ["PUT", SIGNED.upload_url],
      ["PATCH", API_PATHS.teamSong("t1", "g1")],
      ["GET", API_PATHS.teamWeekConti("t1", WEEK)],
    ]);
    expect(calls[1].body).toEqual({ filename: "sheet.png", content_type: "image/png", size: 9 });
    expect(calls[2].body).toBe(file);
    expect(calls[3].body).toEqual({ file_uri: "scores/t1/new.png" });
    expect(uploadButton("주의 은혜라")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // AC-37
  it("곡이 지워진 빈 자리에 파일을 고르면 score 서명 → PUT → score PATCH → 다시 읽기 순서여야 한다 AC-37", async () => {
    // Arrange
    const calls = mockUploadApi({ conti: [{ body: contiOf([[A_LINKED, ORPHAN_BLANK]]) }] });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.change(fileInputOf("나의 하나님"), { target: { files: [pngFile()] } });

    // Assert
    await waitFor(() => expect(calls).toHaveLength(5));
    expect(requestLine(calls)).toEqual([
      ["GET", API_PATHS.teamWeekConti("t1", WEEK)],
      ["POST", API_PATHS.teamScoreFile("t1", "o1")],
      ["PUT", SIGNED.upload_url],
      ["PATCH", API_PATHS.teamScore("t1", "o1")],
      ["GET", API_PATHS.teamWeekConti("t1", WEEK)],
    ]);
    expect(calls[1].body).toEqual({ filename: "sheet.png", content_type: "image/png", size: 9 });
    expect(calls[3].body).toEqual({ file_uri: "scores/t1/new.png" });
  });

  // AC-38
  it("서명 응답이 4xx 면 서버 detail 을 페이지 Alert 에 보이고 PUT·PATCH 를 보내지 않아야 한다 AC-38", async () => {
    // Arrange
    const calls = mockUploadApi({
      conti: [{ body: contiOf([[A_LINKED, BLANK_G]]) }],
      sign: { status: 400, body: { detail: "이미지 파일만 올릴 수 있습니다." } },
    });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [pngFile()] } });

    // Assert
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("이미지 파일만 올릴 수 있습니다.");
    expect(requestLine(calls)).toEqual([
      ["GET", API_PATHS.teamWeekConti("t1", WEEK)],
      ["POST", API_PATHS.teamSongFile("t1", "g1")],
    ]);
    // Usable again: a stuck uploadingId would leave the button locked.
    expect(uploadButton("주의 은혜라").disabled).toBe(false);
  });

  // AC-38
  it("크기 제한을 넘는 파일이면 요청 없이 크기 문구를 보여야 한다 AC-38", async () => {
    // Arrange
    const calls = mockUploadApi({ conti: [{ body: contiOf([[A_LINKED, BLANK_G]]) }] });
    renderConti();
    await waitForLoaded();
    const file = pngFile();
    Object.defineProperty(file, "size", { value: 20 * 1024 * 1024 + 1 });

    // Act
    fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [file] } });

    // Assert
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("파일은 20MB 이하만 올릴 수 있습니다.");
    expect(requestLine(calls)).toEqual([["GET", API_PATHS.teamWeekConti("t1", WEEK)]]);
  });

  // AC-38
  it("PUT 이 실패하면 업로드 실패 문구를 보이고 PATCH 를 보내지 않아야 한다 AC-38", async () => {
    // Arrange
    const calls = mockUploadApi({
      conti: [{ body: contiOf([[A_LINKED, BLANK_G]]) }],
      put: { status: 403 },
    });
    renderConti();
    await waitForLoaded();

    // Act
    fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [pngFile()] } });

    // Assert
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("파일을 올리지 못했습니다. 다시 시도해 주세요.");
    expect(requestLine(calls)).toEqual([
      ["GET", API_PATHS.teamWeekConti("t1", WEEK)],
      ["POST", API_PATHS.teamSongFile("t1", "g1")],
      ["PUT", SIGNED.upload_url],
    ]);
  });

  // AC-38
  it("올리는 동안 그 칸의 올리기 버튼이 잠겨야 한다 AC-38", async () => {
    // Arrange
    mockUploadApi({
      conti: [{ body: contiOf([[A_LINKED, BLANK_G]]) }],
      sign: { pending: true },
    });
    renderConti();
    await waitForLoaded();
    expect(uploadButton("주의 은혜라").disabled).toBe(false);

    // Act
    fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [pngFile()] } });

    // Assert
    await waitFor(() => expect(uploadButton("주의 은혜라").disabled).toBe(true));
  });
});

describe("곡 삭제", () => {
  /** A week whose DELETE is answered by `remove`; the conti reads change after it succeeds. */
  function mockRemoval({ remove = { status: 204 }, after = contiOf([[B, C]]) } = {}) {
    const calls = [];
    let removed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((input, init = {}) => {
        const url = String(input);
        const method = init.method ?? "GET";
        calls.push({ url, method });
        if (method === "DELETE") {
          if (remove.pending) return new Promise(() => {});
          if ((remove.status ?? 200) < 400) removed = true;
          return replyOf(remove);
        }
        if (removed && after === null) return replyOf({ status: 500 });
        return replyOf({ body: removed ? after : THREE_SONGS });
      })
    );
    return calls;
  }
  const deletes = (calls) => calls.filter((call) => call.method === "DELETE");
  const askToRemove = async () => {
    renderConti();
    await waitForLoaded();
    fireEvent.click(screen.getByRole("button", { name: "은혜 삭제" }));
    return within(screen.getByRole("dialog"));
  };

  it("삭제를 누르면 묻기만 하고 아직 지우지 않아야 한다", async () => {
    const calls = mockRemoval();

    const dialog = await askToRemove();

    expect(dialog.getByText(/「은혜」.*이 날 콘티에서 삭제할까요\?/)).toBeTruthy();
    expect(deletes(calls)).toEqual([]);
  });

  it("취소하면 요청 없이 곡이 그대로 남아야 한다", async () => {
    const calls = mockRemoval();

    const dialog = await askToRemove();
    fireEvent.click(dialog.getByRole("button", { name: "취소" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(slot("은혜")).toBeTruthy();
    expect(deletes(calls)).toEqual([]);
  });

  it("확인하면 그 곡만 지우고 서버가 다시 나눈 쪽을 그려야 한다", async () => {
    const calls = mockRemoval();

    const dialog = await askToRemove();
    fireEvent.click(dialog.getByRole("button", { name: "삭제" }));

    await waitFor(() => expect(slotNames()).toEqual(["믿음", "소망"]));
    expect(deletes(calls).map((call) => call.url)).toEqual([API_PATHS.teamScore("t1", "a")]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("마지막 곡을 지우면 빈 주차 안내가 보여야 한다", async () => {
    mockRemoval({ after: contiOf([]) });

    const dialog = await askToRemove();
    fireEvent.click(dialog.getByRole("button", { name: "삭제" }));

    expect(await screen.findByText("아직 등록된 곡이 없습니다.")).toBeTruthy();
  });

  it("실패하면 서버 문구를 보이고 곡은 남아야 한다", async () => {
    mockRemoval({ remove: { status: 403, body: { detail: "인도자만 할 수 있습니다." } } });

    const dialog = await askToRemove();
    fireEvent.click(dialog.getByRole("button", { name: "삭제" }));

    expect(await screen.findByText("인도자만 할 수 있습니다.")).toBeTruthy();
    expect(slot("은혜")).toBeTruthy();
    expect(screen.getByRole("button", { name: "은혜 삭제" }).disabled).toBe(false);
  });

  it("지운 뒤 콘티를 다시 읽지 못하면 알려야 한다", async () => {
    mockRemoval({ after: null });

    const dialog = await askToRemove();
    fireEvent.click(dialog.getByRole("button", { name: "삭제" }));

    expect(
      await screen.findByText("삭제했지만 콘티를 다시 불러오지 못했습니다. 새로고침해주세요.")
    ).toBeTruthy();
  });

  it("지우는 동안 다른 편집과 삭제가 잠겨야 한다", async () => {
    const calls = mockRemoval({ remove: { pending: true } });

    const dialog = await askToRemove();
    fireEvent.click(dialog.getByRole("button", { name: "삭제" }));

    expect(screen.getByRole("button", { name: "은혜 삭제" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "믿음 삭제" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "은혜 아래로" }).disabled).toBe(true);
    expect(deletes(calls)).toHaveLength(1);
  });

  it("묻는 창을 연 채 주차를 옮기면 창이 닫혀야 한다", async () => {
    mockRemoval();
    renderContiWithWeekNav("2026-09-20");
    await waitForLoaded();
    fireEvent.click(screen.getByRole("button", { name: "은혜 삭제" }));

    fireEvent.click(screen.getByRole("button", { name: "주차이동" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("저장한 뒤 콘티를 다시 읽지 못하면", () => {
  it("악보는 올렸지만 화면을 새로 불러오지 못했다고 알려야 한다", async () => {
    mockUploadApi({ conti: [{ body: contiOf([[A_LINKED, BLANK_G]]) }, { status: 500 }] });
    renderConti();
    await waitForLoaded();

    fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [pngFile()] } });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("저장했지만 화면을 새로 불러오지 못했습니다.");
    expect(alert.textContent).not.toContain("올리지 못했습니다");
  });
});

it("빈 칸 두 개를 함께 올리면 두 칸의 올리기 버튼이 모두 잠겨야 한다", async () => {
  mockUploadApi({
    conti: [{ body: contiOf([[A_LINKED, BLANK_G], [ORPHAN_BLANK]]) }],
    sign: { pending: true },
  });
  renderConti();
  await waitForLoaded();

  fireEvent.change(fileInputOf("주의 은혜라"), { target: { files: [pngFile()] } });
  fireEvent.change(fileInputOf("나의 하나님"), { target: { files: [pngFile()] } });

  await waitFor(() => expect(uploadButton("나의 하나님").disabled).toBe(true));
  expect(uploadButton("주의 은혜라").disabled).toBe(true);
});

describe("지난 날짜의 곡 삭제 확인", () => {
  const PAST = "지난 날짜라 다시 넣을 수 없습니다.";
  // A Wednesday: this week opened on Sunday 2026-12-20.
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) }));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["2026-12-19", true],
    ["2026-12-20", false],
    ["2026-12-22", false],
    ["2026-12-27", false],
  ])("%s 이면 다시 넣을 수 없다는 말이 %s 여야 한다", async (day, warned) => {
    mockApi();
    renderConti(`/teams/t1/conti/${day}`);
    await waitForLoaded();

    fireEvent.click(screen.getByRole("button", { name: "은혜 삭제" }));

    const question =
      "「은혜」 곡을 이 날 콘티에서 삭제할까요? 이 날에 그린 표시도 함께 지워집니다.";
    expect(screen.getByRole("dialog").querySelector("p").textContent).toBe(
      warned ? `${question} ${PAST}` : question
    );
  });
});
