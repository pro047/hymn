/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BOARD_CREATE_FAILED,
  BOARD_LIST_FAILED,
  BOARD_POST_FAILED,
  BOARD_REPORT_FAILED,
  createContiPost,
  fetchBoardMonth,
  fetchBoardPost,
  reportContiPost,
} from "./board";
import { API_PATHS } from "./paths";

// fetch is the only fake: apiFetch is the real one.

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const NOT_FOUND_MESSAGE = "게시글을 찾을 수 없습니다.";

function respond(status: number, body?: unknown) {
  const fetchMock = vi.fn<typeof fetch>(() =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
        return body;
      },
    } as Response)
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function failNetwork() {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// The body GET /conti-posts sends (backend schemas/board.py ContiPostListResponse).
const listRow = (overrides: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "성탄 감사 예배",
  worship_date: "2026-12-25",
  season: "christmas",
  author_nickname: "찬양",
  song_count: 5,
  first_song_titles: ["a", "b", "c"],
  is_mine: false,
  created_at: "2026-12-01T09:00:00Z",
  ...overrides,
});

const LIST_BODY = {
  posts: [
    listRow(),
    listRow({
      id: "p2",
      title: "주일 예배",
      worship_date: "2026-12-06",
      season: null,
      author_nickname: null,
      song_count: 0,
      first_song_titles: [],
      is_mine: true,
    }),
  ],
  season_counts: { all: 2, easter: 0, wheat_harvest: 0, thanksgiving: 0, christmas: 1 },
  months_with_posts: [11, 12],
  total: 30,
  years_with_posts: [2025, 2026],
};

// The body GET /conti-posts/{id} sends (backend schemas/board.py ContiPostResponse).
const DETAIL_BODY = {
  id: "p1",
  title: "성탄 감사 예배",
  worship_date: "2026-12-25",
  season: "christmas",
  author_nickname: "찬양",
  songs: [
    { order_no: 3, title: "셋째" },
    { order_no: 1, title: "첫째" },
    { order_no: 2, title: "둘째" },
  ],
  created_at: "2026-12-01T09:00:00Z",
  is_mine: false,
  reported_by_me: false,
};

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "access");
  localStorage.setItem("hymn_refresh_token", "refresh");
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("fetchBoardMonth", () => {
  // AC-504
  it("AC-504 contiPosts 주소로 GET 을 한 번만 보내야 한다", async () => {
    const fetchMock = respond(200, LIST_BODY);

    await fetchBoardMonth({ year: 2026, month: 12, season: "christmas" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.contiPosts(2026, 12, "christmas"));
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
    expect(init?.body ?? null).toBeNull();
  });

  // AC-504
  it("AC-504 절기가 null 이면 season 없는 주소로 보내야 한다", async () => {
    const fetchMock = respond(200, LIST_BODY);

    await fetchBoardMonth({ year: 2026, month: 11, season: null });

    expect(String(fetchMock.mock.calls[0][0])).toBe(API_PATHS.contiPosts(2026, 11));
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("season");
  });

  // AC-504
  it("AC-504 200 정상 본문이면 ok:true 와 camelCase 로 바꾼 값을 돌려줘야 한다", async () => {
    respond(200, LIST_BODY);

    const outcome = await fetchBoardMonth({ year: 2026, month: 12, season: null });

    expect(outcome).toMatchObject({
      ok: true,
      month: {
        posts: [
          {
            id: "p1",
            title: "성탄 감사 예배",
            worshipDate: "2026-12-25",
            season: "christmas",
            authorNickname: "찬양",
            songCount: 5,
            firstSongTitles: ["a", "b", "c"],
            isMine: false,
          },
          {
            id: "p2",
            title: "주일 예배",
            worshipDate: "2026-12-06",
            season: null,
            authorNickname: null,
            songCount: 0,
            firstSongTitles: [],
            isMine: true,
          },
        ],
        seasonCounts: { all: 2, easter: 0, wheat_harvest: 0, thanksgiving: 0, christmas: 1 },
        monthsWithPosts: [11, 12],
        total: 30,
        yearsWithPosts: [2025, 2026],
      },
    });
  });

  // AC-504 — the order is the server's; the client does not re-sort rows.
  it("AC-504 행 순서는 응답 순서 그대로여야 한다", async () => {
    respond(200, {
      ...LIST_BODY,
      posts: [
        listRow({ id: "x", worship_date: "2026-12-06" }),
        listRow({ id: "y", worship_date: "2026-12-27" }),
        listRow({ id: "z", worship_date: "2026-12-13" }),
      ],
    });

    const outcome = await fetchBoardMonth({ year: 2026, month: 12, season: null });

    expect(outcome.ok).toBe(true);
    expect(outcome.ok && outcome.month.posts.map((post) => post.id)).toEqual(["x", "y", "z"]);
  });

  // AC-504 — an empty month is a valid answer, not a failure.
  it("AC-504 posts 가 빈 배열이면 실패가 아니라 빈 달이어야 한다", async () => {
    respond(200, {
      ...LIST_BODY,
      posts: [],
      season_counts: { all: 0, easter: 0, wheat_harvest: 0, thanksgiving: 0, christmas: 0 },
      months_with_posts: [],
    });

    const outcome = await fetchBoardMonth({ year: 2026, month: 12, season: null });

    expect(outcome).toMatchObject({ ok: true, month: { posts: [], monthsWithPosts: [] } });
  });

  // AC-504
  it.each([
    ["본문이 배열", []],
    ["posts 없음", { ...LIST_BODY, posts: undefined }],
    ["행의 season 이 'none'", { ...LIST_BODY, posts: [listRow({ season: "none" })] }],
    ["행의 is_mine 없음", { ...LIST_BODY, posts: [listRow({ is_mine: undefined })] }],
    ["행의 song_count 가 문자열", { ...LIST_BODY, posts: [listRow({ song_count: "5" })] }],
    [
      "행의 first_song_titles 가 문자열",
      { ...LIST_BODY, posts: [listRow({ first_song_titles: "a" })] },
    ],
    ["행의 worship_date 가 null", { ...LIST_BODY, posts: [listRow({ worship_date: null })] }],
    ["행의 author_nickname 이 숫자", { ...LIST_BODY, posts: [listRow({ author_nickname: 7 })] }],
    [
      "season_counts 에 christmas 없음",
      { ...LIST_BODY, season_counts: { all: 1, easter: 0, wheat_harvest: 0, thanksgiving: 0 } },
    ],
    ["total 이 문자열", { ...LIST_BODY, total: "30" }],
    ["years_with_posts 없음", { ...LIST_BODY, years_with_posts: undefined }],
    ["months_with_posts 가 문자열 배열", { ...LIST_BODY, months_with_posts: ["12"] }],
  ])("AC-504 200 이어도 %s 이면 ok:false 와 목록 실패 문구여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await fetchBoardMonth({ year: 2026, month: 12, season: null });

    expect(outcome).toMatchObject({ ok: false, error: { formError: BOARD_LIST_FAILED } });
  });

  // AC-504
  it("AC-504 본문 없는 500 이면 목록 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await fetchBoardMonth({ year: 2026, month: 12, season: null });

    expect(BOARD_LIST_FAILED).toBe("게시글을 불러오지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: BOARD_LIST_FAILED },
    });
  });

  // AC-504
  it("AC-504 네트워크 예외면 throw 하지 않고 네트워크 문구여야 한다", async () => {
    failNetwork();

    const outcome = await fetchBoardMonth({ year: 2026, month: 12, season: null });

    expect(outcome).toMatchObject({ ok: false, error: { formError: NETWORK_MESSAGE } });
  });
});

describe("fetchBoardPost", () => {
  // AC-505
  it("AC-505 contiPost 주소로 GET 을 한 번만 보내야 한다", async () => {
    const fetchMock = respond(200, DETAIL_BODY);

    await fetchBoardPost("p1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.contiPost("p1"));
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
  });

  // AC-505
  it("AC-505 200 이면 ok:true 이고 songs 를 order_no 오름차순으로 돌려줘야 한다", async () => {
    respond(200, DETAIL_BODY);

    const outcome = await fetchBoardPost("p1");

    expect(outcome).toMatchObject({
      ok: true,
      post: {
        id: "p1",
        title: "성탄 감사 예배",
        worshipDate: "2026-12-25",
        season: "christmas",
        authorNickname: "찬양",
        songs: [
          { orderNo: 1, title: "첫째" },
          { orderNo: 2, title: "둘째" },
          { orderNo: 3, title: "셋째" },
        ],
      },
    });
  });

  // AC-505
  it("AC-505 절기·작성자가 null 이고 곡이 없어도 ok:true 여야 한다", async () => {
    respond(200, { ...DETAIL_BODY, season: null, author_nickname: null, songs: [] });

    const outcome = await fetchBoardPost("p1");

    expect(outcome).toMatchObject({
      ok: true,
      post: { season: null, authorNickname: null, songs: [] },
    });
  });

  // AC-505
  it("AC-505 404 면 status 404 와 서버 detail 문구여야 한다", async () => {
    respond(404, { detail: NOT_FOUND_MESSAGE });

    const outcome = await fetchBoardPost("missing");

    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 404, formError: NOT_FOUND_MESSAGE },
    });
  });

  // AC-505
  it("AC-505 본문 없는 500 이면 상세 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await fetchBoardPost("p1");

    expect(BOARD_POST_FAILED).toBe("글을 불러오지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: BOARD_POST_FAILED },
    });
  });

  // AC-505
  it.each([
    ["본문이 배열", []],
    ["songs 없음", { ...DETAIL_BODY, songs: undefined }],
    ["곡의 order_no 가 문자열", { ...DETAIL_BODY, songs: [{ order_no: "1", title: "첫째" }] }],
    ["곡의 title 이 null", { ...DETAIL_BODY, songs: [{ order_no: 1, title: null }] }],
    ["season 이 'none'", { ...DETAIL_BODY, season: "none" }],
    ["title 없음", { ...DETAIL_BODY, title: undefined }],
  ])("AC-505 200 이어도 %s 이면 상세 실패 문구여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await fetchBoardPost("p1");

    expect(outcome).toMatchObject({ ok: false, error: { formError: BOARD_POST_FAILED } });
  });

  // AC-505
  it("AC-505 네트워크 예외면 throw 하지 않고 네트워크 문구여야 한다", async () => {
    failNetwork();

    const outcome = await fetchBoardPost("p1");

    expect(outcome).toMatchObject({ ok: false, error: { formError: NETWORK_MESSAGE } });
  });
});

// The body POST /teams/{t}/conti-posts answers with (backend schemas/board.py ContiPostResponse).
const CREATED_BODY = {
  id: "new-1",
  title: "1월 3일 주일 콘티",
  worship_date: "2027-01-03",
  season: null,
  author_nickname: "찬양",
  songs: [{ order_no: 1, title: "첫째" }],
  created_at: "2026-12-16T09:00:00Z",
};

const CREATE_BODY = {
  title: "1월 3일 주일 콘티",
  worship_date: "2027-01-03",
  week_of: "2027-01-03",
};

describe("createContiPost", () => {
  // AC-611
  it("AC-611 팀의 conti-posts 주소로 JSON 본문을 준 값 그대로 POST 한 번 보내야 한다", async () => {
    const fetchMock = respond(201, CREATED_BODY);

    await createContiPost("t1", { ...CREATE_BODY, season: "christmas" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.teamContiPosts("t1"));
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toStrictEqual({ ...CREATE_BODY, season: "christmas" });
  });

  // AC-611 — no season chosen: the body carries no season key at all.
  it("AC-611 season 이 없는 본문은 season 키 없이 보내야 한다", async () => {
    const fetchMock = respond(201, CREATED_BODY);

    await createContiPost("t1", CREATE_BODY);

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(Object.keys(body).sort()).toEqual(["title", "week_of", "worship_date"]);
  });

  // AC-611
  it("AC-611 201 이면 ok:true 와 새 글의 id·예배일을 돌려줘야 한다", async () => {
    respond(201, CREATED_BODY);

    const outcome = await createContiPost("t1", CREATE_BODY);

    expect(outcome).toStrictEqual({ ok: true, post: { id: "new-1", worshipDate: "2027-01-03" } });
  });

  // AC-611
  it.each([
    ["그 주차에 등록된 곡이 없습니다."],
    ["게시판에 글을 올리려면 먼저 닉네임을 정해 주세요."],
  ])("AC-611 409 면 서버 detail '%s' 가 formError 여야 한다", async (detail) => {
    respond(409, { detail });

    const outcome = await createContiPost("t1", CREATE_BODY);

    expect(outcome).toMatchObject({ ok: false, error: { status: 409, formError: detail } });
  });

  // AC-611
  it("AC-611 429 면 서버 detail 이 formError 여야 한다", async () => {
    respond(429, { detail: "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요." });

    const outcome = await createContiPost("t1", CREATE_BODY);

    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 429, formError: "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요." },
    });
  });

  // AC-611
  it("AC-611 본문 없는 500 이면 게시 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await createContiPost("t1", CREATE_BODY);

    expect(BOARD_CREATE_FAILED).toBe("글을 올리지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: BOARD_CREATE_FAILED },
    });
  });

  // AC-611
  it("AC-611 네트워크 예외면 throw 하지 않고 네트워크 문구여야 한다", async () => {
    failNetwork();

    const outcome = await createContiPost("t1", CREATE_BODY);

    expect(outcome).toMatchObject({ ok: false, error: { formError: NETWORK_MESSAGE } });
  });

  // AC-611
  it.each([
    ["본문 없음", undefined],
    ["본문이 배열", []],
    ["id 없음", { ...CREATED_BODY, id: undefined }],
    ["id 가 숫자", { ...CREATED_BODY, id: 7 }],
    ["worship_date 가 null", { ...CREATED_BODY, worship_date: null }],
  ])("AC-611 2xx 여도 %s 이면 게시 실패 문구여야 한다", async (_label, body) => {
    respond(201, body);

    const outcome = await createContiPost("t1", CREATE_BODY);

    expect(outcome).toMatchObject({ ok: false, error: { formError: BOARD_CREATE_FAILED } });
  });
});

describe("fetchBoardPost — is_mine · reported_by_me", () => {
  // AC-32
  it.each([
    [false, false],
    [true, false],
    [false, true],
  ])(
    "AC-32 is_mine %s · reported_by_me %s 를 isMine · reportedByMe 로 옮겨야 한다",
    async (isMine, reportedByMe) => {
      respond(200, { ...DETAIL_BODY, is_mine: isMine, reported_by_me: reportedByMe });

      const outcome = await fetchBoardPost("p1");

      expect(outcome.ok).toBe(true);
      expect(outcome.ok && [outcome.post.isMine, outcome.post.reportedByMe]).toEqual([
        isMine,
        reportedByMe,
      ]);
    }
  );

  // AC-32
  it.each([
    ["is_mine 없음", { ...DETAIL_BODY, is_mine: undefined }],
    ["reported_by_me 없음", { ...DETAIL_BODY, reported_by_me: undefined }],
    ["is_mine 이 문자열", { ...DETAIL_BODY, is_mine: "false" }],
    ["reported_by_me 가 null", { ...DETAIL_BODY, reported_by_me: null }],
    ["reported_by_me 가 숫자", { ...DETAIL_BODY, reported_by_me: 1 }],
  ])("AC-32 200 이어도 %s 이면 상세 실패 문구여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await fetchBoardPost("p1");

    expect(outcome).toMatchObject({ ok: false, error: { formError: BOARD_POST_FAILED } });
  });
});

describe("reportContiPost", () => {
  // AC-31
  it("AC-31 contiPostReports 주소로 JSON 본문 {reason} 을 POST 한 번 보내야 한다", async () => {
    const fetchMock = respond(204);

    await reportContiPost("p1", "abuse");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.contiPostReports("p1"));
    expect(String(url)).toMatch(/\/conti-posts\/p1\/reports$/);
    expect((init?.method ?? "GET").toUpperCase()).toBe("POST");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({ reason: "abuse" });
  });

  // AC-31
  it.each(["ad", "abuse", "personal_info", "other"] as const)(
    "AC-31 사유 %s 를 그대로 보내야 한다",
    async (reason) => {
      const fetchMock = respond(204);

      await reportContiPost("p1", reason);

      expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ reason });
    }
  );

  // AC-31
  it("AC-31 204 면 본문을 읽지 않고 ok:true 여야 한다", async () => {
    respond(204);

    const outcome = await reportContiPost("p1", "ad");

    expect(outcome).toEqual({ ok: true });
  });

  // AC-31
  it.each([
    [404, "게시글을 찾을 수 없습니다."],
    [409, "내 글은 신고할 수 없습니다."],
    [409, "이미 신고한 글입니다."],
    [429, "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요."],
  ])("AC-31 %s 면 status 와 서버 detail '%s' 가 formError 여야 한다", async (status, detail) => {
    respond(status, { detail });

    const outcome = await reportContiPost("p1", "ad");

    expect(outcome).toMatchObject({ ok: false, error: { status, formError: detail } });
  });

  // AC-31
  it("AC-31 본문 없는 500 이면 신고 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await reportContiPost("p1", "ad");

    expect(BOARD_REPORT_FAILED).toBe("신고하지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: BOARD_REPORT_FAILED },
    });
  });

  // AC-31
  it("AC-31 네트워크 예외면 throw 하지 않고 네트워크 문구여야 한다", async () => {
    failNetwork();

    const outcome = await reportContiPost("p1", "ad");

    expect(outcome).toMatchObject({ ok: false, error: { formError: NETWORK_MESSAGE } });
  });
});
