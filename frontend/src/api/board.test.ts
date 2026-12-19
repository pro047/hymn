/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BOARD_CREATE_FAILED,
  BOARD_IMPORT_FAILED,
  BOARD_IMPORT_PLAN_FAILED,
  BOARD_LIST_FAILED,
  BOARD_POST_FAILED,
  BOARD_REPORT_FAILED,
  MY_POSTS_FAILED,
  POST_REMOVE_FAILED,
  createContiPost,
  fetchBoardMonth,
  fetchBoardPost,
  fetchImportPlan,
  fetchMyPosts,
  importContiPost,
  removeContiPost,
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

// The body GET /teams/{t}/conti-posts/{p}/import-plan/{w} sends
// (backend schemas/board.py ImportPlanResponse).
const PLAN_BODY = {
  week_of: "2027-01-03",
  existing: [
    { score_id: "x", title: "X 곡", is_blank: false },
    { score_id: "y", title: "Y 곡", is_blank: true },
  ],
  songs: [
    { order_no: 1, title: "A 곡", status: "library" },
    { order_no: 2, title: "S 곡", status: "skip" },
    { order_no: 3, title: "B 곡", status: "blank" },
  ],
};

describe("fetchImportPlan", () => {
  // AC-27
  it("AC-27 teamContiPostImportPlan 주소로 본문 없는 GET 을 한 번만 보내야 한다", async () => {
    const fetchMock = respond(200, PLAN_BODY);

    await fetchImportPlan("t1", "p1", "2027-01-03");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.teamContiPostImportPlan("t1", "p1", "2027-01-03"));
    expect(String(url)).toMatch(/\/teams\/t1\/conti-posts\/p1\/import-plan\/2027-01-03$/);
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
    expect(init?.body ?? null).toBeNull();
  });

  // AC-27
  it("AC-27 200 이면 ok:true 와 camelCase ImportPlan 을 응답 순서 그대로 돌려줘야 한다", async () => {
    respond(200, PLAN_BODY);

    const outcome = await fetchImportPlan("t1", "p1", "2027-01-03");

    expect(outcome).toStrictEqual({
      ok: true,
      plan: {
        weekOf: "2027-01-03",
        existing: [
          { scoreId: "x", title: "X 곡", isBlank: false },
          { scoreId: "y", title: "Y 곡", isBlank: true },
        ],
        songs: [
          { orderNo: 1, title: "A 곡", status: "library" },
          { orderNo: 2, title: "S 곡", status: "skip" },
          { orderNo: 3, title: "B 곡", status: "blank" },
        ],
      },
    });
  });

  // AC-27 — an empty week is a plan, not a failure.
  it("AC-27 existing 이 빈 배열이어도 ok:true 여야 한다", async () => {
    respond(200, { ...PLAN_BODY, existing: [] });

    const outcome = await fetchImportPlan("t1", "p1", "2027-01-03");

    expect(outcome).toMatchObject({ ok: true, plan: { existing: [] } });
  });

  // AC-27
  it.each([
    ["본문 없음", undefined],
    ["본문이 배열", []],
    ["week_of 가 null", { ...PLAN_BODY, week_of: null }],
    ["existing 없음", { ...PLAN_BODY, existing: undefined }],
    ["songs 없음", { ...PLAN_BODY, songs: undefined }],
    ["기존 곡의 is_blank 없음", { ...PLAN_BODY, existing: [{ score_id: "x", title: "X 곡" }] }],
    [
      "기존 곡의 score_id 가 숫자",
      { ...PLAN_BODY, existing: [{ score_id: 7, title: "X 곡", is_blank: false }] },
    ],
    [
      "곡의 order_no 가 문자열",
      { ...PLAN_BODY, songs: [{ order_no: "1", title: "A 곡", status: "library" }] },
    ],
    [
      "곡의 status 가 모르는 값",
      { ...PLAN_BODY, songs: [{ order_no: 1, title: "A 곡", status: "copy" }] },
    ],
    [
      "곡의 title 이 null",
      { ...PLAN_BODY, songs: [{ order_no: 1, title: null, status: "blank" }] },
    ],
  ])("AC-27 200 이어도 %s 이면 미리보기 실패 문구여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await fetchImportPlan("t1", "p1", "2027-01-03");

    expect(outcome).toMatchObject({ ok: false, error: { formError: BOARD_IMPORT_PLAN_FAILED } });
  });

  // AC-27
  it("AC-27 404 면 status 404 와 서버 detail 문구여야 한다", async () => {
    respond(404, { detail: NOT_FOUND_MESSAGE });

    const outcome = await fetchImportPlan("t1", "missing", "2027-01-03");

    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 404, formError: NOT_FOUND_MESSAGE },
    });
  });

  // AC-27
  it("AC-27 본문 없는 500 이면 미리보기 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await fetchImportPlan("t1", "p1", "2027-01-03");

    expect(BOARD_IMPORT_PLAN_FAILED).toBe("가져올 곡을 확인하지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: BOARD_IMPORT_PLAN_FAILED },
    });
  });

  // AC-27
  it("AC-27 네트워크 예외면 throw 하지 않고 네트워크 문구여야 한다", async () => {
    failNetwork();

    const outcome = await fetchImportPlan("t1", "p1", "2027-01-03");

    expect(outcome).toMatchObject({ ok: false, error: { formError: NETWORK_MESSAGE } });
  });
});

// The body POST /teams/{t}/conti-posts/{p}/import answers with
// (backend schemas/board.py ImportContiPostResponse).
const IMPORTED_BODY = { week_of: "2027-01-03", imported: 2, skipped: 1, blank: 1 };

const IMPORT_BODY = {
  week_of: "2027-01-03",
  order: [{ score_id: "x" }, { post_order_no: 1 }, { score_id: "y" }, { post_order_no: 3 }],
};

describe("importContiPost", () => {
  // AC-27
  it("AC-27 teamContiPostImport 주소로 JSON 본문을 준 값 그대로 POST 한 번 보내야 한다", async () => {
    const fetchMock = respond(200, IMPORTED_BODY);

    await importContiPost("t1", "p1", IMPORT_BODY);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.teamContiPostImport("t1", "p1"));
    expect(String(url)).toMatch(/\/teams\/t1\/conti-posts\/p1\/import$/);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toStrictEqual(IMPORT_BODY);
  });

  // AC-27 — an empty week sends order: null, not a missing key.
  it("AC-27 order 가 null 이면 null 그대로 보내야 한다", async () => {
    const fetchMock = respond(200, IMPORTED_BODY);

    await importContiPost("t1", "p1", { week_of: "2027-01-10", order: null });

    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toStrictEqual({
      week_of: "2027-01-10",
      order: null,
    });
  });

  // AC-27
  it("AC-27 200 이면 ok:true 와 camelCase ImportResult 를 돌려줘야 한다", async () => {
    respond(200, IMPORTED_BODY);

    const outcome = await importContiPost("t1", "p1", IMPORT_BODY);

    expect(outcome).toStrictEqual({
      ok: true,
      result: { weekOf: "2027-01-03", imported: 2, skipped: 1, blank: 1 },
    });
  });

  // AC-27
  it.each([
    [404, "게시글을 찾을 수 없습니다."],
    [409, "그 사이 주차가 바뀌었습니다. 다시 열어 주세요."],
    [403, "인도자만 할 수 있는 작업입니다."],
    [429, "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요."],
  ])("AC-27 %s 면 status 와 서버 detail '%s' 가 formError 여야 한다", async (status, detail) => {
    respond(status, { detail });

    const outcome = await importContiPost("t1", "p1", IMPORT_BODY);

    expect(outcome).toMatchObject({ ok: false, error: { status, formError: detail } });
  });

  // AC-27
  it("AC-27 본문 없는 500 이면 가져오기 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await importContiPost("t1", "p1", IMPORT_BODY);

    expect(BOARD_IMPORT_FAILED).toBe("가져오지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: BOARD_IMPORT_FAILED },
    });
  });

  // AC-27
  it("AC-27 네트워크 예외면 throw 하지 않고 네트워크 문구여야 한다", async () => {
    failNetwork();

    const outcome = await importContiPost("t1", "p1", IMPORT_BODY);

    expect(outcome).toMatchObject({ ok: false, error: { formError: NETWORK_MESSAGE } });
  });

  // AC-27
  it.each([
    ["본문 없음", undefined],
    ["본문이 배열", []],
    ["imported 없음", { ...IMPORTED_BODY, imported: undefined }],
    ["skipped 가 문자열", { ...IMPORTED_BODY, skipped: "1" }],
    ["blank 가 null", { ...IMPORTED_BODY, blank: null }],
    ["week_of 가 숫자", { ...IMPORTED_BODY, week_of: 20270103 }],
  ])("AC-27 200 이어도 %s 이면 가져오기 실패 문구여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await importContiPost("t1", "p1", IMPORT_BODY);

    expect(outcome).toMatchObject({ ok: false, error: { formError: BOARD_IMPORT_FAILED } });
  });
});

// The body GET /conti-posts/mine sends (backend schemas/board.py MyContiPostsResponse).
const MINE_BODY = {
  posts: [
    listRow({ id: "m1", title: "부활 주일", worship_date: "2026-04-05", season: "easter" }),
    listRow({
      id: "m2",
      title: "대림절 넷째 주일",
      worship_date: "2026-12-20",
      season: null,
      is_mine: true,
    }),
  ],
};

describe("fetchMyPosts", () => {
  // AC-102
  it("AC-102 contiPostsMine 주소로 본문 없는 GET 을 한 번만 보내야 한다", async () => {
    const fetchMock = respond(200, MINE_BODY);

    await fetchMyPosts();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.contiPostsMine);
    expect(String(url)).toMatch(/\/conti-posts\/mine$/);
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
    expect(init?.body ?? null).toBeNull();
  });

  // AC-102 — the server's order is kept even when it is not sorted by date.
  it("AC-102 200 이면 posts 를 받은 순서 그대로 camelCase 로 돌려줘야 한다", async () => {
    respond(200, MINE_BODY);

    const outcome = await fetchMyPosts();

    expect(outcome).toStrictEqual({
      ok: true,
      posts: [
        {
          id: "m1",
          title: "부활 주일",
          worshipDate: "2026-04-05",
          season: "easter",
          authorNickname: "찬양",
          songCount: 5,
          firstSongTitles: ["a", "b", "c"],
          isMine: false,
        },
        {
          id: "m2",
          title: "대림절 넷째 주일",
          worshipDate: "2026-12-20",
          season: null,
          authorNickname: "찬양",
          songCount: 5,
          firstSongTitles: ["a", "b", "c"],
          isMine: true,
        },
      ],
    });
  });

  // AC-102 — no posts is a valid answer.
  it("AC-102 posts 가 빈 배열이면 실패가 아니라 빈 목록이어야 한다", async () => {
    respond(200, { posts: [] });

    const outcome = await fetchMyPosts();

    expect(outcome).toStrictEqual({ ok: true, posts: [] });
  });

  // AC-103
  it("AC-103 500 에 detail 이 있으면 status 500 과 그 문구여야 한다", async () => {
    respond(500, { detail: "서버 오류가 났습니다." });

    const outcome = await fetchMyPosts();

    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: "서버 오류가 났습니다." },
    });
  });

  // AC-103
  it("AC-103 본문 없는 500 이면 내 글 실패 문구여야 한다", async () => {
    respond(500);

    const outcome = await fetchMyPosts();

    expect(MY_POSTS_FAILED).toBe("내 글을 불러오지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: MY_POSTS_FAILED },
    });
  });

  // AC-103
  it.each([
    ["본문 없음", undefined],
    ["본문이 배열", []],
    ["posts 없음", {}],
    ["posts 가 객체", { posts: {} }],
    ["행 하나의 is_mine 없음", { posts: [listRow(), listRow({ id: "p2", is_mine: undefined })] }],
    ["행 하나의 worship_date 가 null", { posts: [listRow({ worship_date: null })] }],
    ["행이 문자열", { posts: ["p1"] }],
  ])("AC-103 200 이어도 %s 이면 내 글 실패 문구여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await fetchMyPosts();

    expect(outcome).toMatchObject({ ok: false, error: { formError: MY_POSTS_FAILED } });
  });

  // AC-103
  it("AC-103 네트워크 예외면 throw 하지 않고 네트워크 문구와 status 0 이어야 한다", async () => {
    failNetwork();

    const outcome = await fetchMyPosts();

    expect(outcome).toMatchObject({ ok: false, error: { status: 0, formError: NETWORK_MESSAGE } });
  });
});

describe("removeContiPost", () => {
  // AC-104
  it("AC-104 글 id 를 인코딩한 contiPost 주소로 DELETE 를 한 번만 보내야 한다", async () => {
    const fetchMock = respond(204);

    await removeContiPost("a/b");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.contiPost("a/b"));
    expect(String(url)).toMatch(/\/conti-posts\/a%2Fb$/);
    expect((init?.method ?? "GET").toUpperCase()).toBe("DELETE");
  });

  // AC-104 — respond(204) throws if the body is read.
  it("AC-104 204 면 본문을 읽지 않고 ok:true 여야 한다", async () => {
    respond(204);

    const outcome = await removeContiPost("p1");

    expect(outcome).toStrictEqual({ ok: true });
  });

  // AC-105
  it("AC-105 404 면 status 404 와 서버 detail 문구여야 한다", async () => {
    respond(404, { detail: NOT_FOUND_MESSAGE });

    const outcome = await removeContiPost("p1");

    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 404, formError: NOT_FOUND_MESSAGE },
    });
  });

  // AC-105 · AC-130
  it("AC-105 본문 없는 500 이면 삭제 실패 문구와 status 500 이어야 한다", async () => {
    respond(500);

    const outcome = await removeContiPost("p1");

    expect(POST_REMOVE_FAILED).toBe("글을 삭제하지 못했습니다.");
    expect(outcome).toMatchObject({
      ok: false,
      error: { status: 500, formError: POST_REMOVE_FAILED },
    });
  });

  // AC-105
  it("AC-105 네트워크 예외면 throw 하지 않고 네트워크 문구와 status 0 이어야 한다", async () => {
    failNetwork();

    const outcome = await removeContiPost("p1");

    expect(outcome).toMatchObject({ ok: false, error: { status: 0, formError: NETWORK_MESSAGE } });
  });
});
