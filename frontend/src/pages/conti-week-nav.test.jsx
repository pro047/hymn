/**
 * @vitest-environment jsdom
 *
 * Moving between weeks on the conti screen, for the leader and for a member.
 * Every request is answered by hand (see `answer`), because most of what can go
 * wrong here is a reply for one week landing while another is on screen.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";

import MemberContiView from "../features/conti/components/member-conti-view";
import { saveBlobAsFile } from "../lib/download";
import ContiPage from "./conti-page";

vi.mock("../lib/download", () => ({ saveBlobAsFile: vi.fn() }));

const PREV = "2026-12-13";
const WEEK = "2026-12-20";
const NEXT = "2026-12-27";
const TITLES = { [PREV]: "지난주곡", [WEEK]: "이번주곡", [NEXT]: "다음주곡" };

const HEADINGS = { [WEEK]: "12월 20일(일) 콘티", [NEXT]: "12월 27일(일) 콘티" };

const song = (weekOf, extra = {}) => ({
  score_id: `s-${weekOf}`,
  title: TITLES[weekOf],
  starts_new_page: false,
  image_url: `https://cdn.test/${weekOf}.png`,
  ...extra,
});
const SECOND = { ...song(WEEK), score_id: "second", title: "둘째곡" };
const contiOf = (weekOf, songs = [song(weekOf)]) => ({
  week_of: weekOf,
  slot_ratio: 0.75,
  pages: songs.length ? [songs] : [],
});
const SCORES = Object.entries(TITLES).map(([weekOf, title]) => ({
  id: `m-${weekOf}`,
  title,
  week_of: weekOf,
  file_url: `https://cdn.test/${weekOf}.png`,
  file_uri: `scores/${weekOf}.png`,
  download_url: null,
}));

const replyOf = (status, body) => ({
  ok: status < 400,
  status,
  headers: new Headers(),
  json: async () => body,
  blob: async () => new Blob(["%PDF"]),
});

/** Never settles until `resolve` is called. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

/** Lets a late reply run all the way through its handlers. */
const answer = (held, value) =>
  act(async () => {
    held.resolve(value);
    await new Promise((r) => setTimeout(r, 0));
  });

let calls;

/** `route(url, method)` answers first; what it leaves undefined gets the week's own songs. */
function mockApi(route = () => undefined) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      calls.push({ url, method });
      const custom = route(url, method);
      if (custom !== undefined) return Promise.resolve(custom);
      if (url.endsWith("/scores")) return Promise.resolve(replyOf(200, SCORES));
      const weekOf = url.match(/weeks\/([^/]+)\//)?.[1];
      return Promise.resolve(replyOf(200, contiOf(weekOf, TITLES[weekOf] ? undefined : [])));
    })
  );
}

function Probe() {
  const navigate = useNavigate();
  return (
    <>
      <output>{useLocation().pathname}</output>
      <i data-testid="back" onClick={() => navigate(-1)} />
    </>
  );
}

function MemberRoute() {
  const { teamId, week } = useParams();
  return <MemberContiView teamId={teamId} weekOf={week} />;
}

function renderAt(Screen, week, history = []) {
  const entries = [...history, week].map((day) => `/teams/t1/conti/${day}`);
  return render(
    <MemoryRouter initialEntries={entries}>
      <Probe />
      <Routes>
        <Route path="/teams/:teamId/conti/:week" element={<Screen />} />
      </Routes>
    </MemoryRouter>
  );
}

const link = (name) => screen.queryByRole("link", { name });
const hrefs = () =>
  ["이전 콘티", "다음 콘티"].map((name) => link(name)?.getAttribute("href") ?? null);
const pathOf = (week) => `/teams/t1/conti/${week}`;
const go = (name) => fireEvent.click(link(name));
const goBack = () => fireEvent.click(screen.getByTestId("back"));
const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const address = () => screen.getByRole("status").textContent;
const findSong = (weekOf) => screen.findByRole("img", { name: TITLES[weekOf] });
const shownSongs = () => screen.queryAllByRole("img").map((image) => image.getAttribute("alt"));
const button = (name) => screen.getByRole("button", { name });

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
  mockApi();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

describe.each([
  ["인도자", ContiPage],
  ["팀원", MemberRoute],
])("%s 화면의 주차 이동", (role, Screen) => {
  it("제목 왼쪽에 이전 콘티, 오른쪽에 다음 콘티 링크가 있어야 한다 AC-1 AC-2", async () => {
    // Arrange & Act
    renderAt(Screen, WEEK);
    await findSong(WEEK);

    // Assert
    expect(hrefs()).toEqual([pathOf(PREV), pathOf(NEXT)]);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe(HEADINGS[WEEK]);
    expect(heading.previousElementSibling).toBe(link("이전 콘티"));
    expect(heading.nextElementSibling).toBe(link("다음 콘티"));
    if (role === "팀원") expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it.each([
    ["2026-12-27", "2026-12-20", "2027-01-03"],
    ["2027-01-03", "2026-12-27", "2027-01-10"],
    ["2026-12-23", "2026-12-20", "2026-12-27"],
  ])("주소가 %s 이면 앞뒤 주는 %s · %s 여야 한다 AC-3 AC-5", async (week, prev, next) => {
    // Arrange & Act
    renderAt(Screen, week);
    await waitFor(() => expect(screen.queryByText("콘티를 불러오는 중…")).toBeNull());

    // Assert
    expect(hrefs()).toEqual([pathOf(prev), pathOf(next)]);
  });

  it("링크를 누르면 그 주차로, 뒤로 가면 앞 주차로 바뀌어야 한다 AC-4", async () => {
    // Arrange
    renderAt(Screen, WEEK);
    await findSong(WEEK);

    // Act & Assert
    go("다음 콘티");
    await findSong(NEXT);
    expect([address(), title(), shownSongs()]).toEqual([
      pathOf(NEXT),
      HEADINGS[NEXT],
      [TITLES[NEXT]],
    ]);

    goBack();
    await findSong(WEEK);
    expect([address(), title(), shownSongs()]).toEqual([
      pathOf(WEEK),
      HEADINGS[WEEK],
      [TITLES[WEEK]],
    ]);
  });

  it("주차를 옮겨도 누른 링크에 포커스가 남아야 한다", async () => {
    // Arrange
    renderAt(Screen, WEEK);
    await findSong(WEEK);
    link("다음 콘티").focus();

    // Act
    go("다음 콘티");
    await findSong(NEXT);

    // Assert
    expect(document.activeElement).toBe(link("다음 콘티"));
  });

  it.each(["abc", "2026-02-30"])(
    "주소가 %s 이면 링크 없이 제목만 보여야 한다 AC-6",
    async (week) => {
      // Arrange — the server refuses such a week; the list a member reads does not.
      mockApi((url) =>
        url.includes("/weeks/") ? replyOf(422, { detail: "날짜가 올바르지 않습니다." }) : undefined
      );

      // Act
      renderAt(Screen, week);
      await waitFor(() => expect(screen.queryByText("콘티를 불러오는 중…")).toBeNull());

      // Assert
      expect(title()).toBe(`${week} 콘티`);
      expect(hrefs()).toEqual([null, null]);
    }
  );

  it("곡이 없는 주차에도 두 링크가 있어야 한다 AC-7", async () => {
    // Arrange & Act
    renderAt(Screen, "2026-12-06");
    await screen.findByText("아직 등록된 곡이 없습니다.");

    // Assert
    expect(hrefs()).toEqual([pathOf("2026-11-29"), pathOf(PREV)]);
  });

  it("불러오는 중에도 두 링크가 있어야 한다 AC-7", () => {
    // Arrange & Act
    mockApi(() => new Promise(() => {}));
    renderAt(Screen, WEEK);

    // Assert
    expect(screen.getByText("콘티를 불러오는 중…")).toBeTruthy();
    expect(hrefs()).toEqual([pathOf(PREV), pathOf(NEXT)]);
  });

  it("불러오지 못했을 때도 두 링크가 있어야 한다 AC-7", async () => {
    // Arrange & Act
    mockApi(() => replyOf(500, { detail: "서버 오류" }));
    renderAt(Screen, WEEK);
    await screen.findByRole("alert");

    // Assert
    expect(hrefs()).toEqual([pathOf(PREV), pathOf(NEXT)]);
  });
});

describe("늦게 온 앞 주차 응답", () => {
  it("인도자가 연속으로 옮기면 마지막 주차의 곡만 보여야 한다 AC-8", async () => {
    // Arrange — both earlier weeks are held.
    const held = { [PREV]: deferred(), [WEEK]: deferred() };
    mockApi((url) => held[url.match(/weeks\/([^/]+)\//)[1]]?.promise);
    renderAt(ContiPage, PREV);

    // Act
    go("다음 콘티");
    go("다음 콘티");
    await findSong(NEXT);
    await answer(held[WEEK], replyOf(200, contiOf(WEEK)));
    await answer(held[PREV], replyOf(200, contiOf(PREV)));

    // Assert
    expect([title(), shownSongs()]).toEqual([HEADINGS[NEXT], [TITLES[NEXT]]]);
  });

  it("응답 본문을 읽는 사이에 옮겨도 앞 주차의 곡을 그리지 않아야 한다 AC-8", async () => {
    // Arrange — the headers of WEEK's answer arrive before the move, the body after.
    const body = deferred();
    const json = vi.fn(() => body.promise);
    mockApi((url) => (url.includes(WEEK) ? { ...replyOf(200), json } : undefined));
    renderAt(ContiPage, WEEK);
    await waitFor(() => expect(json).toHaveBeenCalled());

    // Act
    go("다음 콘티");
    await findSong(NEXT);
    await answer(body, contiOf(WEEK));

    // Assert
    expect([title(), shownSongs()]).toEqual([HEADINGS[NEXT], [TITLES[NEXT]]]);
  });

  it("팀원이 연속으로 옮기면 마지막 주차의 곡만 보여야 한다 AC-8", async () => {
    // Arrange — the member's URL is the same for every week, so hold by order.
    const held = [deferred(), deferred(), deferred()];
    let count = 0;
    mockApi(() => held[count++].promise);
    renderAt(MemberRoute, PREV);

    // Act
    go("다음 콘티");
    go("다음 콘티");
    await answer(held[2], replyOf(200, SCORES));
    await answer(held[1], replyOf(200, SCORES));
    await answer(held[0], replyOf(200, SCORES));

    // Assert
    expect(count).toBe(3);
    expect([title(), shownSongs()]).toEqual([HEADINGS[NEXT], [TITLES[NEXT]]]);
  });
});

describe("악보 올리기 오류", () => {
  const BLANK = song(WEEK, { image_url: null, is_blank: true, song_id: "g1" });
  const REFUSED = replyOf(400, { detail: "이미지 파일만 올릴 수 있습니다." });

  const pickFile = async (container) => {
    await screen.findByRole("button", { name: `${BLANK.title} 악보 올리기` });
    fireEvent.change(container.querySelector('input[type="file"]'), {
      target: { files: [new File(["x"], "a.png", { type: "image/png" })] },
    });
  };
  const mockUpload = (sign) =>
    mockApi((url, method) => {
      if (method === "POST") return sign;
      return url.includes(WEEK) ? replyOf(200, contiOf(WEEK, [BLANK])) : undefined;
    });

  it("오류가 보일 때 주차를 옮기면 사라지고 돌아와도 없어야 한다 AC-9", async () => {
    // Arrange
    mockUpload(REFUSED);
    const { container } = renderAt(ContiPage, WEEK);
    await pickFile(container);
    expect((await screen.findByRole("alert")).textContent).toContain("이미지 파일만");

    // Act & Assert
    go("다음 콘티");
    await findSong(NEXT);
    expect(screen.queryByRole("alert")).toBeNull();
    goBack();
    await screen.findByRole("button", { name: `${BLANK.title} 악보 올리기` });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("옮긴 뒤 앞 주차의 올리기가 실패해도 오류가 보이지 않아야 한다 AC-9", async () => {
    // Arrange
    const sign = deferred();
    mockUpload(sign.promise);
    const { container } = renderAt(ContiPage, WEEK);
    await pickFile(container);
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));

    // Act
    go("다음 콘티");
    await findSong(NEXT);
    await answer(sign, REFUSED);

    // Assert
    expect(screen.queryByRole("alert")).toBeNull();
    expect(shownSongs()).toEqual([TITLES[NEXT]]);
  });
});

describe("PDF 를 만드는 중에 옮기기", () => {
  async function moveWhileDownloading() {
    const pdf = deferred();
    mockApi((url) => (url.endsWith(`${WEEK}/pdf`) ? pdf.promise : undefined));
    renderAt(ContiPage, WEEK);
    await findSong(WEEK);
    fireEvent.click(button("PDF 내려받기"));
    expect(button("PDF 만드는 중…").disabled).toBe(true);
    go("다음 콘티");
    await findSong(NEXT);
    return pdf;
  }

  it("앞 주차의 PDF 가 오류 응답을 받아도 새 주차에 보이지 않아야 한다 AC-10", async () => {
    const pdf = await moveWhileDownloading();
    await answer(pdf, replyOf(502, { detail: "PDF를 만들지 못했습니다." }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("앞 주차의 PDF 요청이 네트워크 오류로 끝나도 새 주차에 보이지 않아야 한다 AC-10", async () => {
    const pdf = await moveWhileDownloading();
    await answer(pdf, Promise.reject(new TypeError("Failed to fetch")));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("앞 주차의 PDF 가 성공하면 그 주차 이름으로 저장해야 한다 AC-10", async () => {
    const pdf = await moveWhileDownloading();
    await answer(pdf, replyOf(200));
    expect(saveBlobAsFile.mock.calls.map((call) => call[1])).toEqual([`conti-${WEEK}.pdf`]);
  });

  // D:4
  it("새 주차의 PDF 버튼은 열려 있고 앞 주차로 돌아가면 잠겨 있어야 한다", async () => {
    await moveWhileDownloading();
    expect(button("PDF 내려받기").disabled).toBe(false);

    goBack();
    await findSong(WEEK);
    expect(button("PDF 만드는 중…").disabled).toBe(true);
  });
});

describe("순서를 저장하는 중에 옮기기", () => {
  // D:5
  it("새 주차의 순서는 바로 바꿀 수 있고, 앞 주차 저장이 끝나도 새 주차의 잠금은 안 풀려야 한다", async () => {
    // Arrange — each week has two songs and its own held PATCH.
    const held = { [WEEK]: deferred(), [NEXT]: deferred() };
    mockApi((url, method) => {
      const weekOf = url.match(/weeks\/([^/]+)\//)[1];
      if (method === "PATCH") return held[weekOf].promise;
      return replyOf(200, contiOf(weekOf, [song(weekOf), SECOND]));
    });
    renderAt(ContiPage, WEEK);
    await findSong(WEEK);
    fireEvent.click(button(`${TITLES[WEEK]} 아래로`));
    expect(button(`${TITLES[WEEK]} 아래로`).disabled).toBe(true);

    // Act
    go("다음 콘티");
    await findSong(NEXT);
    expect(button(`${TITLES[NEXT]} 아래로`).disabled).toBe(false);
    fireEvent.click(button(`${TITLES[NEXT]} 아래로`));
    await answer(held[WEEK], replyOf(400, { detail: "순서를 저장하지 못했습니다." }));

    // Assert
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2);
    expect(button(`${TITLES[NEXT]} 아래로`).disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    await answer(held[NEXT], replyOf(200, contiOf(NEXT, [SECOND, song(NEXT)])));
    expect(shownSongs()).toEqual(["둘째곡", TITLES[NEXT]]);
    expect(button("둘째곡 아래로").disabled).toBe(false);
  });
});

describe("편집 창을 연 채 옮기기", () => {
  // D:3
  it("뒤로 가기로 주차가 바뀌면 편집 창이 닫혀야 한다", async () => {
    // Arrange — the sheet never loads, so no canvas is needed here.
    mockApi((url) => (url.endsWith("/edit") ? new Promise(() => {}) : undefined));
    renderAt(ContiPage, WEEK, [PREV]);
    await findSong(WEEK);
    fireEvent.click(button(`${TITLES[WEEK]} 편집`));
    expect(button("닫기")).toBeTruthy();

    // Act
    goBack();
    await findSong(PREV);

    // Assert
    expect(address()).toBe(pathOf(PREV));
    expect(screen.queryByRole("button", { name: "닫기" })).toBeNull();
  });
});
