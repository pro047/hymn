/** @vitest-environment jsdom */

/**
 * The post dialog both entrances open: the nickname gate, the team and week
 * it copies, the preview of that week's songs, the worship date, title and
 * season it sends, and what a refusal leaves on screen.
 *
 * Only fetch is replaced; the dialog, its hooks and the API wrappers are real.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import PostContiDialog from "./post-conti-dialog";

const NO_NICKNAME = "게시판에 글을 올리려면 먼저 닉네임을 정해 주세요.";
const EMPTY_WEEK = "그 날짜에 등록된 곡이 없습니다.";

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

// GET /teams/{t}/weeks/{w}/conti: pages of slots, each slot one song.
const contiBody = (weekOf, pages) => ({
  week_of: weekOf,
  slot_ratio: 0.75,
  pages: pages.map((titles) =>
    titles.map((title, index) => ({
      score_id: `${weekOf}-${title}-${index}`,
      title,
      starts_new_page: index === 0,
      image_url: `https://files.example.com/${encodeURIComponent(title)}.png`,
    }))
  ),
});

const createdBody = (overrides = {}) => ({
  id: "new-1",
  title: "12월 20일 주일 콘티",
  worship_date: "2026-12-20",
  season: null,
  author_nickname: "찬양",
  songs: [{ order_no: 1, title: "은혜" }],
  created_at: "2026-12-16T09:00:00Z",
  ...overrides,
});

/**
 * nickname() answers GET /auth/nickname, conti(teamId, weekOf) answers
 * GET /teams/{t}/weeks/{w}/conti, post(teamId, body) answers the POST.
 */
function dialogServer({
  nickname = () => reply(200, { nickname: "찬양" }),
  conti = (_teamId, weekOf) => reply(200, contiBody(weekOf, [["은혜", "평안"], ["소망"]])),
  post = () => reply(201, createdBody()),
  filed = [],
} = {}) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/auth/nickname")) return nickname();
    if (url.pathname.endsWith("/scores")) {
      return reply(
        200,
        filed.map((week_of) => ({ week_of }))
      );
    }
    const week = url.pathname.match(/\/teams\/([^/]+)\/weeks\/([^/]+)\/conti$/);
    if (week && method === "GET") {
      return conti(decodeURIComponent(week[1]), decodeURIComponent(week[2]));
    }
    const create = url.pathname.match(/\/teams\/([^/]+)\/conti-posts$/);
    if (create && method === "POST") {
      return post(decodeURIComponent(create[1]), JSON.parse(String(init.body)));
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

// "t1|2026-12-20" for every GET of a week's conti, in order.
const contiRequests = (fetchMock) =>
  requestsOf(fetchMock)
    .map((request) => request.path.match(/\/teams\/([^/]+)\/weeks\/([^/]+)\/conti$/))
    .filter(Boolean)
    .map(([, teamId, weekOf]) => `${teamId}|${weekOf}`);

const postRequests = (fetchMock) =>
  requestsOf(fetchMock).filter(
    (request) => request.method === "POST" && /\/conti-posts$/.test(request.path)
  );

const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function renderDialog({
  teams = [team("t1")],
  initialWeekOf = "2026-12-20",
  fixed = null,
  onClose = vi.fn(),
  onPosted = vi.fn(),
} = {}) {
  render(
    <MemoryRouter>
      <PostContiDialog
        teams={teams}
        initialWeekOf={initialWeekOf}
        fixed={fixed}
        onClose={onClose}
        onPosted={onPosted}
      />
    </MemoryRouter>
  );
  return { onClose, onPosted };
}

const dialog = () => screen.getByRole("dialog", { name: "콘티 올리기" });
const inDialog = () => within(dialog());
const titleInput = () => inDialog().getByRole("textbox", { name: "제목" });
const dateInput = () => inDialog().getByLabelText("예배일");
const submitButton = () => inDialog().getByRole("button", { name: "올리기" });
const songTitles = () =>
  within(inDialog().getByRole("list", { name: "곡" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent.trim());

// The form is drawn once the nickname has been read.
const formReady = () => screen.findByRole("textbox", { name: "제목" });

async function songsShown(titles) {
  await vi.waitFor(() => expect(songTitles()).toEqual(titles));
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

describe("닉네임", () => {
  // AC-612
  it("AC-612 닉네임이 null 이면 안내와 마이페이지 링크만 보이고 입력 칸·콘티 요청이 없어야 한다", async () => {
    const fetchMock = dialogServer({ nickname: () => reply(200, { nickname: null }) });

    renderDialog();

    await vi.waitFor(() => expect(dialog().textContent).toContain(NO_NICKNAME));
    expect(inDialog().getByRole("link", { name: "마이페이지" }).getAttribute("href")).toBe(
      "/account"
    );
    await settle();
    expect(inDialog().queryByRole("textbox", { name: "제목" })).toBeNull();
    expect(inDialog().queryByRole("button", { name: "올리기" })).toBeNull();
    expect(contiRequests(fetchMock)).toEqual([]);
    expect(postRequests(fetchMock)).toEqual([]);
  });

  // AC-612 — a failed read shows why and draws no form either.
  it("AC-612 닉네임을 읽지 못하면 실패 문구만 보이고 입력 칸이 없어야 한다", async () => {
    const fetchMock = dialogServer({ nickname: () => reply(500) });

    renderDialog();

    await vi.waitFor(() => expect(dialog().textContent).toContain("닉네임을 불러오지 못했습니다."));
    await settle();
    expect(inDialog().queryByRole("textbox", { name: "제목" })).toBeNull();
    expect(inDialog().queryByRole("button", { name: "올리기" })).toBeNull();
    expect(contiRequests(fetchMock)).toEqual([]);
  });

  // AC-612 — the nickname is asked for once per opening.
  it("AC-612 닉네임이 있으면 입력 칸을 그리고 닉네임은 한 번만 요청해야 한다", async () => {
    const fetchMock = dialogServer();

    renderDialog();

    await formReady();
    await settle();
    expect(requestsOf(fetchMock).filter((r) => r.path.endsWith("/auth/nickname"))).toHaveLength(1);
    expect(screen.queryByText(NO_NICKNAME)).toBeNull();
  });
});

describe("팀", () => {
  // AC-613
  it("AC-613 인도자 팀이 2개면 팀 선택 칸에 그 2개가 '팀 · 교회' 로 나와야 한다", async () => {
    dialogServer();

    renderDialog({ teams: [team("A"), team("B")] });

    await formReady();
    const select = inDialog().getByRole("combobox", { name: "팀" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual(["A 찬양팀 · 작은샘골사랑의교회", "B 찬양팀 · 작은샘골사랑의교회"]);
  });

  // AC-613
  it("AC-613 인도자 팀이 1개면 선택 칸 없이 팀 이름만 보여야 한다", async () => {
    dialogServer();

    renderDialog({ teams: [team("A")] });

    await formReady();
    expect(inDialog().queryByRole("combobox", { name: "팀" })).toBeNull();
    expect(dialog().textContent).toContain("A 찬양팀");
  });
});

describe("주차와 곡 미리보기", () => {
  // AC-614
  it("AC-614 처음엔 initialWeekOf 주차를 읽어 곡 제목을 여러 페이지에 걸쳐 순서대로 보여야 한다", async () => {
    const fetchMock = dialogServer({
      conti: (_t, weekOf) => reply(200, contiBody(weekOf, [["셋째", "첫째"], ["둘째"], ["넷째"]])),
    });

    renderDialog({ initialWeekOf: "2026-12-20" });

    await formReady();
    await songsShown(["셋째", "첫째", "둘째", "넷째"]);
    expect(contiRequests(fetchMock)).toEqual(["t1|2026-12-20"]);
    expect(dialog().textContent).toContain("12월 20일");
  });

  // AC-614
  it("AC-614 [다음 콘티]·[이전 콘티] 로 주차가 바뀌면 그 주차를 다시 요청해 곡을 바꿔야 한다", async () => {
    const fetchMock = dialogServer({
      conti: (_t, weekOf) => reply(200, contiBody(weekOf, [[`${weekOf} 곡`]])),
    });
    renderDialog({ initialWeekOf: "2026-12-27" });
    await formReady();
    await songsShown(["2026-12-27 곡"]);

    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await songsShown(["2027-01-03 곡"]);
    fireEvent.click(inDialog().getByRole("button", { name: "이전 콘티" }));
    fireEvent.click(inDialog().getByRole("button", { name: "이전 콘티" }));
    await songsShown(["2026-12-20 곡"]);

    expect(contiRequests(fetchMock).at(0)).toBe("t1|2026-12-27");
    expect(contiRequests(fetchMock)).toContain("t1|2027-01-03");
    expect(contiRequests(fetchMock).at(-1)).toBe("t1|2026-12-20");
    expect(dialog().textContent).toContain("12월 20일");
  });

  // AC-614
  it("AC-614 팀을 바꾸면 그 팀의 가장 가까운 예배를 다시 요청해 곡을 바꿔야 한다", async () => {
    const fetchMock = dialogServer({
      conti: (teamId, weekOf) => reply(200, contiBody(weekOf, [[`${teamId} 곡`]])),
    });
    renderDialog({ teams: [team("A"), team("B")] });
    await formReady();
    await songsShown(["A 곡"]);
    const select = inDialog().getByRole("combobox", { name: "팀" });
    const optionB = within(select)
      .getAllByRole("option")
      .find((option) => option.textContent.startsWith("B 찬양팀"));

    changeValue(select, optionB.value);

    await songsShown(["B 곡"]);
    expect(contiRequests(fetchMock)).toEqual(["A|2026-12-20", "B|2026-12-20"]);
  });

  // weekday-conti AC-17
  it("앞뒤 이동은 곡이 있는 평일에도 멈춰야 한다", async () => {
    const fetchMock = dialogServer({ filed: ["2026-12-23", "2026-12-23", "2026-12-20"] });
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();
    await settle();

    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await vi.waitFor(() => expect(dateInput().value).toBe("2026-12-23"));
    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await vi.waitFor(() => expect(dateInput().value).toBe("2026-12-27"));
    fireEvent.click(inDialog().getByRole("button", { name: "이전 콘티" }));

    await vi.waitFor(() => expect(contiRequests(fetchMock).at(-1)).toBe("t1|2026-12-23"));
    expect(titleInput().value).toBe("12월 23일 수요일 콘티");
  });

  // weekday-conti D:4
  it("팀을 바꾸면 그 팀의 곡 있는 평일로 옮기고 예배일도 따라가야 한다", async () => {
    const fetchMock = dialogServer();
    renderDialog({
      teams: [team("A"), { ...team("B"), nextContiDate: "2026-12-18" }],
      initialWeekOf: "2026-12-27",
    });
    await formReady();
    changeValue(dateInput(), "2026-12-25");

    changeValue(inDialog().getByRole("combobox", { name: "팀" }), "B");

    await vi.waitFor(() => expect(contiRequests(fetchMock).at(-1)).toBe("B|2026-12-18"));
    expect(dateInput().value).toBe("2026-12-18");
  });

  // AC-614 — an answer that arrives after the week moved on is dropped.
  it("AC-614 늦게 온 이전 주차의 응답은 무시해야 한다", async () => {
    const slow = deferred(200, contiBody("2026-12-20", [["옛 곡"]]));
    dialogServer({
      conti: (_t, weekOf) =>
        weekOf === "2026-12-20" ? slow.promise : reply(200, contiBody(weekOf, [["새 곡"]])),
    });
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();

    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await songsShown(["새 곡"]);
    await act(async () => slow.release());
    await settle();

    expect(songTitles()).toEqual(["새 곡"]);
  });
});

describe("예배일", () => {
  // AC-615
  it("AC-615 예배일 처음 값은 주차의 일요일이고 다른 날로 바꿀 수 있어야 한다", async () => {
    dialogServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();

    expect(dateInput().value).toBe("2026-12-20");
    expect(dateInput().getAttribute("type")).toBe("date");
    changeValue(dateInput(), "2026-12-24");

    expect(dateInput().value).toBe("2026-12-24");
  });

  // AC-615 — moving the week overwrites even a date the user picked.
  it("AC-615 주차를 바꾸면 사용자가 바꾼 예배일도 새 주차의 일요일로 돌아가야 한다", async () => {
    dialogServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();
    changeValue(dateInput(), "2026-12-24");

    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));

    await vi.waitFor(() => expect(dateInput().value).toBe("2026-12-27"));
    fireEvent.click(inDialog().getByRole("button", { name: "이전 콘티" }));
    fireEvent.click(inDialog().getByRole("button", { name: "이전 콘티" }));
    await vi.waitFor(() => expect(dateInput().value).toBe("2026-12-13"));
  });
});

describe("제목", () => {
  // AC-616
  it("AC-616 제목 칸은 'M월 D일 주일 콘티' 로 채워져 있고 고치기 전에는 예배일을 따라가야 한다", async () => {
    dialogServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();

    expect(titleInput().value).toBe("12월 20일 주일 콘티");
    changeValue(dateInput(), "2026-12-24");
    expect(titleInput().value).toBe("12월 24일 목요일 콘티");
    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await vi.waitFor(() => expect(titleInput().value).toBe("12월 27일 주일 콘티"));
  });

  // AC-616
  it("AC-616 사용자가 고친 제목은 예배일·주차가 바뀌어도 그대로여야 한다", async () => {
    dialogServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();

    changeValue(titleInput(), "성탄 감사 예배");
    changeValue(dateInput(), "2026-12-25");
    expect(titleInput().value).toBe("성탄 감사 예배");
    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await vi.waitFor(() => expect(dateInput().value).toBe("2026-12-27"));

    expect(titleInput().value).toBe("성탄 감사 예배");
  });

  // AC-616
  it("AC-616 제목을 비우거나 공백뿐이거나 101자면 [올리기] 가 비활성, 100자면 활성이어야 한다", async () => {
    dialogServer();
    renderDialog();
    await formReady();
    await songsShown(["은혜", "평안", "소망"]);
    expect(submitButton().disabled).toBe(false);

    changeValue(titleInput(), "");
    expect(submitButton().disabled).toBe(true);
    changeValue(titleInput(), "   ");
    expect(submitButton().disabled).toBe(true);
    changeValue(titleInput(), "가".repeat(101));
    expect(submitButton().disabled).toBe(true);
    changeValue(titleInput(), "가".repeat(100));
    expect(submitButton().disabled).toBe(false);
  });
});

describe("절기", () => {
  // AC-617
  it("AC-617 절기 라디오 5개가 이 순서로 있고 처음엔 '없음' 만 골라져 있어야 한다", async () => {
    dialogServer();
    renderDialog();
    await formReady();

    const group = inDialog().getByRole("radiogroup", { name: "절기" });
    const radios = within(group).getAllByRole("radio");
    const names = ["없음", "부활절", "맥추감사절", "추수감사절", "성탄절"];
    expect(radios).toHaveLength(5);
    names.forEach((name, index) =>
      expect(within(group).getByRole("radio", { name })).toBe(radios[index])
    );
    expect(within(group).getByRole("radio", { name: "없음" }).checked).toBe(true);
    expect(radios.filter((radio) => radio.checked)).toHaveLength(1);
  });
});

describe("올리기", () => {
  // AC-618
  it("AC-618 고른 팀·주차·예배일·제목(공백 제거)·절기로 POST 를 정확히 한 번 보내야 한다", async () => {
    // Changing the team opens on its coming Sunday, the 13th; the arrow then moves on.
    vi.setSystemTime(new Date(2026, 11, 9, 12));
    const pending = deferred(201, createdBody());
    const fetchMock = dialogServer({ post: () => pending.promise });
    renderDialog({ teams: [team("A"), team("B")], initialWeekOf: "2026-12-13" });
    await formReady();
    const select = inDialog().getByRole("combobox", { name: "팀" });
    const optionB = within(select)
      .getAllByRole("option")
      .find((option) => option.textContent.startsWith("B 찬양팀"));
    changeValue(select, optionB.value);
    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));
    await vi.waitFor(() => expect(contiRequests(fetchMock).at(-1)).toBe("B|2026-12-20"));
    await songsShown(["은혜", "평안", "소망"]);
    changeValue(dateInput(), "2026-12-24");
    changeValue(titleInput(), "  성탄 감사 예배  ");
    fireEvent.click(inDialog().getByRole("radio", { name: "성탄절" }));
    const button = submitButton();

    fireEvent.click(button);
    fireEvent.click(button);
    await settle();

    expect(button.disabled).toBe(true);
    expect(postRequests(fetchMock)).toEqual([
      {
        method: "POST",
        path: expect.stringMatching(/\/teams\/B\/conti-posts$/),
        body: {
          title: "성탄 감사 예배",
          worship_date: "2026-12-24",
          week_of: "2026-12-20",
          season: "christmas",
        },
      },
    ]);
    await act(async () => pending.release());
  });

  // AC-618 — "없음" sends no season key, and no song list is ever sent.
  it("AC-618 절기가 '없음' 이면 season 키 없이 보내고 곡 목록 키는 없어야 한다", async () => {
    const fetchMock = dialogServer();
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();
    await songsShown(["은혜", "평안", "소망"]);

    fireEvent.click(submitButton());

    await vi.waitFor(() => expect(postRequests(fetchMock)).toHaveLength(1));
    const [{ path, body }] = postRequests(fetchMock);
    expect(path).toMatch(/\/teams\/t1\/conti-posts$/);
    expect(body).toStrictEqual({
      title: "12월 20일 주일 콘티",
      worship_date: "2026-12-20",
      week_of: "2026-12-20",
    });
  });

  // AC-618 — while waiting, the button says so.
  it("AC-618 요청 중에는 버튼이 '올리는 중…' 이고 비활성이어야 한다", async () => {
    const pending = deferred(201, createdBody());
    dialogServer({ post: () => pending.promise });
    renderDialog();
    await formReady();
    await songsShown(["은혜", "평안", "소망"]);

    fireEvent.click(submitButton());

    const busy = await inDialog().findByRole("button", { name: "올리는 중…" });
    expect(busy.disabled).toBe(true);
    await act(async () => pending.release());
  });

  // AC-621
  it("AC-621 201 이면 onPosted 를 새 글 id 와 예배일로 한 번 불러야 한다", async () => {
    dialogServer({
      post: () => reply(201, createdBody({ id: "new-7", worship_date: "2026-12-24" })),
    });
    const { onPosted, onClose } = renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();
    await songsShown(["은혜", "평안", "소망"]);
    changeValue(dateInput(), "2026-12-24");

    fireEvent.click(submitButton());

    await vi.waitFor(() => expect(onPosted).toHaveBeenCalledTimes(1));
    expect(onPosted).toHaveBeenCalledWith({ id: "new-7", worshipDate: "2026-12-24" });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("올릴 수 없는 주차", () => {
  // AC-619
  it("AC-619 곡이 0개인 주차면 빈 주차 문구가 보이고 [올리기] 가 비활성이어야 한다", async () => {
    const fetchMock = dialogServer({ conti: (_t, weekOf) => reply(200, contiBody(weekOf, [])) });
    renderDialog();
    await formReady();

    expect(await inDialog().findByText(EMPTY_WEEK)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    fireEvent.click(submitButton());
    await settle();
    expect(postRequests(fetchMock)).toEqual([]);
  });

  // AC-619 — moving to a week with songs lifts the block.
  it("AC-619 빈 주차에서 곡이 있는 주차로 옮기면 [올리기] 가 활성이어야 한다", async () => {
    dialogServer({
      conti: (_t, weekOf) =>
        reply(200, contiBody(weekOf, weekOf === "2026-12-20" ? [] : [["은혜"]])),
    });
    renderDialog({ initialWeekOf: "2026-12-20" });
    await formReady();
    await inDialog().findByText(EMPTY_WEEK);

    fireEvent.click(inDialog().getByRole("button", { name: "다음 콘티" }));

    await songsShown(["은혜"]);
    expect(inDialog().queryByText(EMPTY_WEEK)).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  // AC-619 — a preview that failed to load is not a reason to send.
  it("AC-619 곡을 읽지 못하면 [올리기] 가 비활성이어야 한다", async () => {
    dialogServer({ conti: () => reply(500) });
    renderDialog();
    await formReady();
    await settle();

    expect(submitButton().disabled).toBe(true);
  });
});

describe("서버가 거절하면", () => {
  // AC-620
  it.each([
    [409, "그 날짜에 등록된 곡이 없습니다."],
    [409, "게시판에 글을 올리려면 먼저 닉네임을 정해 주세요."],
    [403, "인도자만 할 수 있는 작업입니다."],
    [429, "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요."],
  ])(
    "AC-620 %s '%s' 면 그 문구를 대화상자 안에 보이고 입력을 그대로 둬야 한다",
    async (status, detail) => {
      dialogServer({ post: () => reply(status, { detail }) });
      const { onPosted, onClose } = renderDialog({ initialWeekOf: "2026-12-20" });
      await formReady();
      await songsShown(["은혜", "평안", "소망"]);
      changeValue(dateInput(), "2026-12-25");
      changeValue(titleInput(), "성탄 감사 예배");
      fireEvent.click(inDialog().getByRole("radio", { name: "성탄절" }));

      fireEvent.click(submitButton());

      const alert = await inDialog().findByRole("alert");
      expect(alert.textContent).toContain(detail);
      expect(titleInput().value).toBe("성탄 감사 예배");
      expect(dateInput().value).toBe("2026-12-25");
      expect(inDialog().getByRole("radio", { name: "성탄절" }).checked).toBe(true);
      expect(onPosted).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(submitButton().disabled).toBe(false);
    }
  );
});

describe("고정 입구", () => {
  // AC-622
  it("AC-622 fixed 로 열면 팀 선택·주차 이동이 없고 고정 팀·주차를 읽고 보내야 한다", async () => {
    const fetchMock = dialogServer();
    const { onPosted } = renderDialog({
      teams: [team("t9")],
      initialWeekOf: "2026-12-20",
      fixed: { teamId: "t9", weekOf: "2026-12-13" },
    });
    await formReady();
    await songsShown(["은혜", "평안", "소망"]);

    expect(inDialog().queryByRole("combobox", { name: "팀" })).toBeNull();
    expect(inDialog().queryByRole("button", { name: "이전 콘티" })).toBeNull();
    expect(inDialog().queryByRole("button", { name: "다음 콘티" })).toBeNull();
    expect(dialog().textContent).toContain("12월 13일");
    expect(dateInput().value).toBe("2026-12-13");
    expect(titleInput().value).toBe("12월 13일 주일 콘티");

    fireEvent.click(submitButton());

    await vi.waitFor(() => expect(onPosted).toHaveBeenCalledTimes(1));
    expect(contiRequests(fetchMock)).toEqual(["t9|2026-12-13"]);
    const [{ path, body }] = postRequests(fetchMock);
    expect(path).toMatch(/\/teams\/t9\/conti-posts$/);
    expect(body.week_of).toBe("2026-12-13");
  });
});

describe("닫기", () => {
  // AC-623
  it("AC-623 [닫기] 를 누르면 확인 없이 onClose 를 한 번 불러야 한다", async () => {
    dialogServer();
    const confirmSpy = vi.spyOn(window, "confirm");
    const { onClose } = renderDialog();
    await formReady();
    changeValue(titleInput(), "입력한 제목");

    fireEvent.click(inDialog().getByRole("button", { name: "닫기" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  // AC-623
  it("AC-623 Esc 를 누르면 onClose 를 불러야 한다", async () => {
    dialogServer();
    const { onClose } = renderDialog();
    await formReady();

    fireEvent.keyDown(dialog(), { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // AC-623
  it("AC-623 요청 중에는 [닫기]·Esc 로 onClose 가 불리지 않아야 한다", async () => {
    const pending = deferred(201, createdBody());
    dialogServer({ post: () => pending.promise });
    const { onClose } = renderDialog();
    await formReady();
    await songsShown(["은혜", "평안", "소망"]);
    fireEvent.click(submitButton());
    await inDialog().findByRole("button", { name: "올리는 중…" });

    fireEvent.click(inDialog().getByRole("button", { name: "닫기" }));
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await settle();

    expect(onClose).not.toHaveBeenCalled();
    await act(async () => pending.release());
  });
});
