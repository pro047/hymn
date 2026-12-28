/** @vitest-environment jsdom */

/**
 * Pins the order of the three calls a file replacement makes.
 *
 * Sign, upload, then PATCH. The order is the whole safety property: the row
 * moves onto the new key only after the bytes are in the bucket, so an upload
 * that dies leaves the score pointing at the file it already had. Reversed, a
 * failed PUT would leave a score whose image 404s.
 *
 * A title-only edit must skip the first two entirely — asking for an upload URL
 * it never uses would litter the bucket with keys nothing references.
 */

import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { useScores } from "./use-scores";

vi.mock("../../../api/client", () => ({ apiFetch: vi.fn() }));
vi.mock("../../../lib/auth-storage", () => ({ isAuthenticated: () => true }));

const ok = (body) => ({ ok: true, json: async () => body });

const SIGNED = { upload_url: "https://s3.example.com/put?sig=1", s3_key: "scores/c1/new.png" };
const IMAGE = () => new File(["x"], "rescan.png", { type: "image/png" });

/** Records every call as "METHOD path" so order can be asserted in one array. */
let calls;

function trace(method, url) {
  calls.push(`${method} ${String(url).replace(/^.*?(?=\/scores|\/songs|https:)/, "")}`);
}

const isScoreListRequest = (url, options = {}) =>
  String(url).endsWith("/scores") && (options.method ?? "GET") === "GET";

/** The default apiFetch, with the score list answering `items`. */
function apiFetchListing(items) {
  return async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    if (String(url).endsWith("/file")) return ok(SIGNED);
    // The mount fetches both lists through apiFetch, and the hook keeps
    // whatever comes back: the score list is mapped over on every render, the
    // library is what the library tab and the dialog draw.
    if (isScoreListRequest(url, options)) return ok(items);
    if (String(url).endsWith("/songs") && (options.method ?? "GET") === "GET") return ok([]);
    return ok({ id: "score-1" });
  };
}

/** The body of the PATCH, wherever it falls among the calls around it. */
function patchBody() {
  const patch = apiFetch.mock.calls.find(([, options]) => options?.method === "PATCH");
  return JSON.parse(patch[1].body);
}

beforeEach(() => {
  calls = [];
  apiFetch.mockReset();
  apiFetch.mockImplementation(apiFetchListing([]));
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return ok([]);
  });
});

async function mountedHook() {
  const { result } = renderHook(() => useScores({ teamId: "t1" }));
  await waitFor(() => expect(calls).toEqual(expect.arrayContaining(["GET /scores", "GET /songs"])));
  calls = [];
  return result;
}

it("마운트하면 악보 목록을 토큰을 싣는 apiFetch로 불러야 한다", async () => {
  // Arrange & Act — the bare fetch sent no token, so the server could only
  // answer with every church's list.
  renderHook(() => useScores({ teamId: "t1" }));
  await waitFor(() => expect(calls).toContain("GET /songs"));

  // Assert
  const listRequests = apiFetch.mock.calls.filter(([url, options]) =>
    isScoreListRequest(url, options)
  );
  // AC-426: the list is the team's, read under the team id the hook was given.
  expect(listRequests.map(([url]) => url)).toEqual([API_PATHS.teamScores("t1")]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

// AC-426
it("마운트하면 두 목록 모두 받은 팀 id의 주소로 불러야 한다", async () => {
  // Arrange & Act
  renderHook(() => useScores({ teamId: "t1" }));
  await waitFor(() => expect(calls).toContain("GET /songs"));

  // Assert — the library too, and no request left on the old unprefixed path.
  const urls = apiFetch.mock.calls.map(([url]) => String(url));
  expect(urls).toContain(API_PATHS.teamSongs("t1"));
  expect(urls.every((url) => url.includes("/teams/t1/"))).toBe(true);
});

it("수정한 뒤 목록을 다시 부를 때도 apiFetch를 써야 한다", async () => {
  // Arrange
  const result = await mountedHook();

  // Act
  await act(async () => {
    await result.current.updateScore({ scoreId: "score-1", title: "새 제목" });
  });

  // Assert
  expect(calls).toEqual(["PATCH /scores/score-1", "GET /scores"]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("삭제한 뒤 목록을 다시 부를 때도 apiFetch를 써야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  vi.spyOn(window, "confirm").mockReturnValue(true);

  // Act
  await act(async () => {
    await result.current.deleteScore("score-1");
  });

  // Assert
  expect(calls).toEqual(["DELETE /scores/score-1", "GET /scores"]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("파일 없이 수정하면 업로드 주소를 요청하지 않아야 한다", async () => {
  // Arrange
  const result = await mountedHook();

  // Act
  await act(async () => {
    await result.current.updateScore({ scoreId: "score-1", title: "새 제목" });
  });

  // Assert
  expect(calls.filter((call) => call.includes("/file"))).toEqual([]);
  expect(calls[0]).toBe("PATCH /scores/score-1");
  // The body must not carry file_uri at all: null would blank the column.
  expect(patchBody()).toEqual({ title: "새 제목" });
});

it("파일을 바꾸면 서명·업로드·PATCH 순서로 호출해야 한다", async () => {
  // Arrange
  const result = await mountedHook();

  // Act
  await act(async () => {
    await result.current.updateScore({ scoreId: "score-1", title: "은혜", file: IMAGE() });
  });

  // Assert
  expect(calls.slice(0, 3)).toEqual([
    "POST /scores/score-1/file",
    `PUT ${SIGNED.upload_url}`,
    "PATCH /scores/score-1",
  ]);
  expect(patchBody()).toEqual({ title: "은혜", file_uri: SIGNED.s3_key });
});

it("S3 업로드가 실패하면 악보를 새 파일로 옮기지 않아야 한다", async () => {
  // Arrange — the bucket refuses the PUT; the row must keep its current file.
  const result = await mountedHook();
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return { ok: false, json: async () => ({}) };
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.updateScore({
      scoreId: "score-1",
      title: "은혜",
      file: IMAGE(),
    });
  });

  // Assert — the message rides back on the result as well as landing in
  // `error`, because the dialog's backdrop covers the page's alert.
  expect(outcome).toEqual({ ok: false, message: "파일을 올리지 못했습니다. 다시 시도해 주세요." });
  expect(calls.some((call) => call.startsWith("PATCH"))).toBe(false);
  await waitFor(() =>
    expect(result.current.error).toBe("파일을 올리지 못했습니다. 다시 시도해 주세요.")
  );
});

it("서명 발급이 실패하면 업로드를 시도하지 않아야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    if (String(url).endsWith("/file")) return { ok: false, json: async () => ({}) };
    return ok({});
  });

  // Act
  await act(async () => {
    await result.current.updateScore({ scoreId: "score-1", title: "은혜", file: IMAGE() });
  });

  // Assert
  expect(calls).toEqual(["POST /scores/score-1/file"]);
});

it("로그인 상태면 마운트할 때 보관함 목록도 불러야 한다", async () => {
  // Arrange & Act — the library tab and the upload dialog both draw this list.
  renderHook(() => useScores({ teamId: "t1" }));
  await waitFor(() => expect(calls).toContain("GET /songs"));

  // Assert
  expect(calls.some((call) => call.includes("/scores"))).toBe(true);
});

/** The two mount reads: the weekly scores and the library, each its own list. */
function apiFetchLists({ scores, library }) {
  return async (url, options = {}) =>
    ok(isScoreListRequest(url, options) ? scores : String(url).endsWith("/songs") ? library : {});
}

it("총 곡 수는 콘티에 넣은 적 없는 곡까지 보관함의 곡을 모두 세어야 한다", async () => {
  // Arrange — two usages of one song; the library holds two more never placed
  const scores = [
    { id: "u1", song_id: "s1", title: "A" },
    { id: "u2", song_id: "s1", title: "A" },
  ];
  const library = ["s1", "s2", "s3"].map((id) => ({ song_id: id, title: id, use_count: 0 }));
  apiFetch.mockImplementation(apiFetchLists({ scores, library }));

  // Act
  const { result } = renderHook(() => useScores({ teamId: "t1" }));

  // Assert
  await waitFor(() => expect(result.current.scores.length).toBe(2));
  await waitFor(() => expect(result.current.totalSongs).toBe(3));
});

it("총 곡 수는 보관함에서 지웠지만 콘티에 남은 곡을 세지 않아야 한다", async () => {
  // Arrange — B was deleted: its weeks stay with song_id null
  const scores = [
    { id: "u1", song_id: "s1", title: "A" },
    { id: "u2", song_id: null, title: "B" },
  ];
  const library = [{ song_id: "s1", title: "A", use_count: 1 }];
  apiFetch.mockImplementation(apiFetchLists({ scores, library }));

  // Act
  const { result } = renderHook(() => useScores({ teamId: "t1" }));

  // Assert
  await waitFor(() => expect(result.current.scores.length).toBe(2));
  await waitFor(() => expect(result.current.totalSongs).toBe(1));
});

it("업로드 409의 서버 detail을 메시지로 올려야 한다", async () => {
  // Arrange — the title is already in the library. The Korean detail must
  // reach the caller instead of being flattened to the generic failure message.
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return {
      ok: false,
      status: 409,
      json: async () => ({ detail: "이미 보관함에 있는 곡입니다. 보관함에서 골라 배치해 주세요." }),
    };
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.uploadSong({ title: "은혜", file: IMAGE() });
  });

  // Assert
  expect(outcome).toEqual({
    ok: false,
    message: "이미 보관함에 있는 곡입니다. 보관함에서 골라 배치해 주세요.",
  });
  expect(calls.some((call) => call.startsWith("PUT"))).toBe(false);
});

it("제목 충돌 409의 서버 detail을 수정 실패 메시지로 올려야 한다", async () => {
  // Arrange — D8: the rename collision message is server-authored; the dialog
  // renders result.message, so flattening it here hides the reason on screen.
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return {
      ok: false,
      status: 409,
      json: async () => ({ detail: "같은 제목의 곡이 이미 있습니다." }),
    };
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.updateScore({ scoreId: "score-1", title: "겹치는 제목" });
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "같은 제목의 곡이 이미 있습니다." });
});

it("등록 422의 배열 detail을 읽을 수 있는 문장으로 올려야 한다", async () => {
  // Arrange — FastAPI's `detail` is a string for HTTPException but an array of
  // items for a 422, and Error(array) renders "[object Object]" in the dialog's
  // alert. uploadSong has no client-side length guard (updateScore
  // does), so an over-long title is exactly how a real user reaches this.
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return {
      ok: false,
      status: 422,
      json: async () => ({
        detail: [
          {
            type: "string_too_long",
            loc: ["body", "title"],
            msg: "String should have at most 255 characters",
            ctx: { max_length: 255 },
          },
        ],
      }),
    };
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.uploadSong({ title: "가".repeat(256), file: IMAGE() });
  });

  // Assert — the field is labelled because the dialog shows nothing inline
  expect(outcome).toEqual({
    ok: false,
    message: "제목: 최대 255자까지 입력할 수 있습니다.",
  });
  expect(calls.some((call) => call.startsWith("PUT"))).toBe(false);
});

it("제목이 255자를 넘으면 아무 요청도 보내지 않아야 한다", async () => {
  // Arrange — the column is varchar(255); the server's 422 body is not readable.
  const result = await mountedHook();

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.updateScore({ scoreId: "score-1", title: "가".repeat(256) });
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "제목은 255자 이내로 입력해주세요." });
  expect(calls).toEqual([]);
});

it("보관함 적용 409의 서버 detail을 메시지로 올려야 한다", async () => {
  // Arrange — the song is already on that week. The generic failure text told
  // the leader nothing they could act on; the detail names the week clash.
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return {
      ok: false,
      status: 409,
      json: async () => ({ detail: "이 곡은 이미 그 날짜에 등록되어 있습니다." }),
    };
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.placeSongOnWeek({
      songId: "song-1",
      weekOf: "2026-10-04",
    });
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "이 곡은 이미 그 날짜에 등록되어 있습니다." });
});

it("배치는 곡의 usages로 보내고 악보 목록과 보관함을 다시 불러야 한다", async () => {
  // Arrange
  const result = await mountedHook();

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.placeSongOnWeek({ songId: "song-1", weekOf: "2026-10-04" });
  });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(calls[0]).toBe("POST /songs/song-1/usages");
  expect(calls).toEqual(expect.arrayContaining(["GET /scores", "GET /songs"]));
});

it("보관함 업로드는 곡만 만들고 받은 주소로 파일을 올려야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    if ((options.method ?? "GET") === "POST") {
      return ok({ song_id: "song-9", upload_url: "https://s3.example.com/put?sig=9" });
    }
    return ok([]);
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.uploadSong({ title: "새 곡", file: IMAGE() });
  });

  // Assert
  expect(outcome).toEqual({ ok: true, songId: "song-9" });
  expect(calls.slice(0, 2)).toEqual(["POST /songs", "PUT https://s3.example.com/put?sig=9"]);
});

// --- reorderWeek: the home card's drag ------------------------------------

const WEEK_OF = "2026-11-22";
const LISTED = [
  { id: "u1", song_id: "s1", title: "A", week_of: WEEK_OF },
  { id: "u2", song_id: "s2", title: "B", week_of: WEEK_OF },
];
const MISMATCH = "그 날짜의 곡 전체를 한 번씩 보내야 합니다.";
const SAVED_NOT_REREAD = "순서는 저장했지만 목록을 다시 불러오지 못했습니다.";

const isOrderPatch = (url, options = {}) =>
  String(url) === API_PATHS.teamWeekContiOrder("t1", WEEK_OF) && options.method === "PATCH";

/** apiFetch with the order PATCH and the score list answered by the test. */
function apiFetchReorder({ patch, listing = async () => ok(LISTED) }) {
  return async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    if (isOrderPatch(url, options)) return patch();
    if (isScoreListRequest(url, options)) return listing();
    return ok([]);
  };
}

async function mountedWithList() {
  apiFetch.mockImplementation(apiFetchListing(LISTED));
  const result = await mountedHook();
  await waitFor(() => expect(result.current.scores).toEqual(LISTED));
  return result;
}

// AC-21
it("순서 저장은 주차 순서 PATCH 를 score_id 만 실어 보내고 목록을 다시 불러야 한다", async () => {
  // Arrange
  const result = await mountedWithList();
  apiFetch.mockImplementation(apiFetchReorder({ patch: async () => ok({ pages: [] }) }));

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.reorderWeek({ weekOf: WEEK_OF, scoreIds: ["u2", "u1"] });
  });

  // Assert — PATCH first, then the re-read
  expect(outcome).toEqual({ ok: true, saved: true });
  expect(calls).toHaveLength(2);
  expect(calls[0].startsWith("PATCH ")).toBe(true);
  expect(calls[1]).toBe("GET /scores");
  const [url, options] = apiFetch.mock.calls.find(([, init]) => init?.method === "PATCH");
  expect(url).toBe(API_PATHS.teamWeekContiOrder("t1", WEEK_OF));
  expect(options.headers).toEqual({ "Content-Type": "application/json" });
  const body = JSON.parse(options.body);
  expect(body).toEqual({ items: [{ score_id: "u2" }, { score_id: "u1" }] });
  body.items.forEach((item) => expect(Object.keys(item)).toEqual(["score_id"]));
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

// AC-21
it("순서 저장과 재조회가 되면 새 목록으로 바꾸고 오류를 지워야 한다", async () => {
  // Arrange
  const result = await mountedWithList();
  const reread = [LISTED[1], LISTED[0]];
  apiFetch.mockImplementation(
    apiFetchReorder({ patch: async () => ok({ pages: [] }), listing: async () => ok(reread) })
  );

  // Act
  await act(async () => {
    await result.current.reorderWeek({ weekOf: WEEK_OF, scoreIds: ["u2", "u1"] });
  });

  // Assert
  expect(result.current.scores).toEqual(reread);
  expect(result.current.error).toBe("");
});

// AC-22
it("순서 저장이 거절되면 목록을 다시 읽고 서버 detail 을 오류로 남겨야 한다", async () => {
  // Arrange — another device added a song, so the set no longer matches
  const result = await mountedWithList();
  apiFetch.mockImplementation(
    apiFetchReorder({
      patch: async () => ({ ok: false, status: 400, json: async () => ({ detail: MISMATCH }) }),
    })
  );

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.reorderWeek({ weekOf: WEEK_OF, scoreIds: ["u2", "u1"] });
  });

  // Assert — the re-read's own setError("") must not wipe the reason
  expect(outcome).toEqual({ ok: false, saved: false, message: MISMATCH });
  expect(calls[0].startsWith("PATCH ")).toBe(true);
  expect(calls).toContain("GET /scores");
  await waitFor(() => expect(result.current.error).toBe(MISMATCH));
});

// AC-22
it("순서 저장 요청이 네트워크에서 끊기면 저장 실패로 알리고 목록을 다시 읽어야 한다", async () => {
  // Arrange
  const result = await mountedWithList();
  apiFetch.mockImplementation(
    apiFetchReorder({
      patch: async () => {
        throw new TypeError("Failed to fetch");
      },
    })
  );

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.reorderWeek({ weekOf: WEEK_OF, scoreIds: ["u2", "u1"] });
  });

  // Assert
  expect(outcome).toEqual({ ok: false, saved: false, message: "순서를 저장하지 못했습니다." });
  expect(calls).toContain("GET /scores");
  await waitFor(() => expect(result.current.error).toBe("순서를 저장하지 못했습니다."));
});

// AC-27
it("순서는 저장됐는데 재조회가 실패하면 saved 로 알리고 이전 목록을 지켜야 한다", async () => {
  // Arrange
  const result = await mountedWithList();
  apiFetch.mockImplementation(
    apiFetchReorder({
      patch: async () => ok({ pages: [] }),
      listing: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
  );

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.reorderWeek({ weekOf: WEEK_OF, scoreIds: ["u2", "u1"] });
  });

  // Assert — not "ok": the list on screen is the old one
  expect(outcome).toEqual({ ok: false, saved: true, message: SAVED_NOT_REREAD });
  await waitFor(() => expect(result.current.error).toBe(SAVED_NOT_REREAD));
  expect(result.current.scores).toEqual(LISTED);
});

// AC-23
it.each([
  ["성공", { patch: async () => ok({ pages: [] }) }],
  [
    "거절",
    {
      patch: async () => ({ ok: false, status: 400, json: async () => ({ detail: MISMATCH }) }),
    },
  ],
  [
    "재조회 실패",
    {
      patch: async () => ok({ pages: [] }),
      listing: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    },
  ],
])("순서 저장 중에는 isReordering 이 참이고 끝나면(%s) 거짓이어야 한다", async (_, answers) => {
  // Arrange — the PATCH is held open until the test lets it go
  const result = await mountedWithList();
  expect(result.current.isReordering).toBe(false);
  let release;
  const gate = new Promise((settle) => {
    release = settle;
  });
  apiFetch.mockImplementation(
    apiFetchReorder({
      ...answers,
      patch: async () => {
        await gate;
        return answers.patch();
      },
    })
  );

  // Act
  let running;
  act(() => {
    running = result.current.reorderWeek({ weekOf: WEEK_OF, scoreIds: ["u2", "u1"] });
  });

  // Assert
  await waitFor(() => expect(result.current.isReordering).toBe(true));
  await act(async () => {
    release();
    await running;
  });
  expect(result.current.isReordering).toBe(false);
});

// --- updateSong: the library card's edit ----------------------------------

const SONG_ID = "song-1";
const RENAMED = [{ song_id: SONG_ID, title: "새 제목", file_url: "f", use_count: 1 }];

/** apiFetch answering the song PATCH, its signing and the library re-read. */
function apiFetchSongEdit({ patch = async () => ok(RENAMED[0]), library = RENAMED } = {}) {
  return async (url, options = {}) => {
    const method = options.method ?? "GET";
    trace(method, url);
    if (String(url).endsWith("/file")) return ok(SIGNED);
    if (method === "PATCH") return patch();
    if (String(url).endsWith("/songs") && method === "GET") return ok(library);
    return ok([]);
  };
}

async function updateSongWith(result, args) {
  let outcome;
  await act(async () => {
    outcome = await result.current.updateSong(args);
  });
  return outcome;
}

// AC-304
it("곡 제목만 바꾸면 곡 PATCH 에 title 만 싣고 보관함만 다시 불러야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "새 제목",
    file: null,
    currentTitle: "옛 제목",
  });

  // Assert — no signing, no PUT, and the week list is not re-read
  expect(outcome).toEqual({ ok: true });
  expect(calls).toEqual(["PATCH /songs/song-1", "GET /songs"]);
  const [url, options] = apiFetch.mock.calls.find(([, init]) => init?.method === "PATCH");
  expect(url).toBe(API_PATHS.teamSong("t1", SONG_ID));
  expect(options.headers).toEqual({ "Content-Type": "application/json" });
  expect(patchBody()).toEqual({ title: "새 제목" });
  expect(calls).not.toContain("GET /scores");
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

// AC-305
it("곡 파일만 바꾸면 곡 서명·업로드·PATCH 순서로 file_uri 만 보내야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "은혜",
    file: IMAGE(),
    currentTitle: "은혜",
  });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(calls.slice(0, 3)).toEqual([
    "POST /songs/song-1/file",
    `PUT ${SIGNED.upload_url}`,
    "PATCH /songs/song-1",
  ]);
  const [signUrl, signOptions] = apiFetch.mock.calls.find(([, init]) => init?.method === "POST");
  expect(signUrl).toBe(API_PATHS.teamSongFile("t1", SONG_ID));
  expect(JSON.parse(signOptions.body)).toEqual({
    filename: "rescan.png",
    content_type: "image/png",
    // AC-9: the signing body carries the file's byte size (IMAGE() holds "x").
    size: 1,
  });
  // A same title must not ride along: it says nothing changed about the name.
  expect(patchBody()).toEqual({ file_uri: SIGNED.s3_key });
  expect(calls).not.toContain("GET /scores");
  expect(calls.some((call) => call.includes("/scores/"))).toBe(false);
});

// AC-306
it("곡 파일과 제목을 함께 바꾸면 PATCH 에 title 과 file_uri 를 함께 실어야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "새 제목",
    file: IMAGE(),
    currentTitle: "옛 제목",
  });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(calls).toEqual([
    "POST /songs/song-1/file",
    `PUT ${SIGNED.upload_url}`,
    "PATCH /songs/song-1",
    "GET /songs",
  ]);
  expect(patchBody()).toEqual({ title: "새 제목", file_uri: SIGNED.s3_key });
});

// AC-307
it("곡 파일의 S3 업로드가 실패하면 곡 PATCH 를 보내지 않고 실패 문구를 돌려줘야 한다", async () => {
  // Arrange — the bucket refuses the PUT; the song must keep its current file.
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    return { ok: false, json: async () => ({}) };
  });

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "새 제목",
    file: IMAGE(),
    currentTitle: "옛 제목",
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "파일을 올리지 못했습니다. 다시 시도해 주세요." });
  expect(calls).toEqual(["POST /songs/song-1/file", `PUT ${SIGNED.upload_url}`]);
  await waitFor(() =>
    expect(result.current.error).toBe("파일을 올리지 못했습니다. 다시 시도해 주세요.")
  );
  expect(result.current.isUpdating).toBe(false);
});

// AC-307
it("곡 파일 서명이 실패하면 업로드도 PATCH 도 하지 않아야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    if (String(url).endsWith("/file")) return { ok: false, json: async () => ({}) };
    return ok({});
  });

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "새 제목",
    file: IMAGE(),
    currentTitle: "옛 제목",
  });

  // Assert
  expect(calls).toEqual(["POST /songs/song-1/file"]);
  expect(outcome).toEqual({ ok: false, message: "업로드 주소를 받지 못했습니다." });
});

// AC-308
it("곡 PATCH 가 제목 충돌 409 면 서버 detail 을 메시지로 돌려줘야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(
    apiFetchSongEdit({
      patch: async () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: "같은 제목의 곡이 이미 있습니다." }),
      }),
    })
  );

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "겹치는 제목",
    file: null,
    currentTitle: "옛 제목",
  });

  // Assert — nothing was saved, so nothing is re-read
  expect(outcome).toEqual({ ok: false, message: "같은 제목의 곡이 이미 있습니다." });
  expect(calls).toEqual(["PATCH /songs/song-1"]);
  await waitFor(() => expect(result.current.error).toBe("같은 제목의 곡이 이미 있습니다."));
});

it("곡 PATCH 가 detail 없이 실패하면 곡 수정 실패 문구를 돌려줘야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(
    apiFetchSongEdit({ patch: async () => ({ ok: false, status: 500, json: async () => ({}) }) })
  );

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "새 제목",
    currentTitle: "옛 제목",
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "곡 수정에 실패했습니다." });
});

// AC-309
it("곡 수정이 되면 다시 불러온 보관함 목록으로 librarySongs 를 바꿔야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  expect(result.current.librarySongs).toEqual([]);
  apiFetch.mockImplementation(apiFetchSongEdit({ library: RENAMED }));

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "새 제목",
    file: null,
    currentTitle: "옛 제목",
  });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(result.current.librarySongs).toEqual(RENAMED);
  expect(result.current.isUpdating).toBe(false);
});

// AC-310
it("곡 제목이 255자를 넘으면 아무 요청도 보내지 않아야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "가".repeat(256),
    file: IMAGE(),
    currentTitle: "옛 제목",
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "제목은 255자 이내로 입력해주세요." });
  expect(calls).toEqual([]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

// AC-310 — the boundary itself is allowed: the column is varchar(255)
it("곡 제목이 정확히 255자면 PATCH 를 보내야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());
  const title = "가".repeat(255);

  // Act
  const outcome = await updateSongWith(result, { songId: SONG_ID, title, currentTitle: "옛 제목" });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(patchBody()).toEqual({ title });
});

it("currentTitle 을 주지 않으면 제목을 바뀐 것으로 보고 PATCH 에 실어야 한다", async () => {
  // Arrange — 3-2 step 3: an unknown original counts as a change
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());

  // Act
  const outcome = await updateSongWith(result, { songId: SONG_ID, title: "은혜" });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(calls).toEqual(["PATCH /songs/song-1", "GET /songs"]);
  expect(patchBody()).toEqual({ title: "은혜" });
});

it("제목이 그대로고 파일도 없으면 요청 없이 ok 를 돌려줘야 한다", async () => {
  // Arrange — the server answers an empty PATCH body with 422
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongEdit());

  // Act
  const outcome = await updateSongWith(result, {
    songId: SONG_ID,
    title: "은혜",
    file: null,
    currentTitle: "은혜",
  });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(calls).toEqual([]);
});

it("곡 수정 중에는 isUpdating 이 참이고 끝나면 거짓이어야 한다", async () => {
  // Arrange — the PATCH is held open until the test lets it go
  const result = await mountedHook();
  let release;
  const gate = new Promise((settle) => {
    release = settle;
  });
  apiFetch.mockImplementation(
    apiFetchSongEdit({
      patch: async () => {
        await gate;
        return ok(RENAMED[0]);
      },
    })
  );

  // Act
  let running;
  act(() => {
    running = result.current.updateSong({
      songId: SONG_ID,
      title: "새 제목",
      currentTitle: "옛 제목",
    });
  });

  // Assert
  await waitFor(() => expect(result.current.isUpdating).toBe(true));
  await act(async () => {
    release();
    await running;
  });
  expect(result.current.isUpdating).toBe(false);
});

it("주차 악보 파일 교체는 곡 서명이 아니라 악보 서명 경로를 계속 써야 한다", async () => {
  // Arrange — uploadReplacementFile now takes the signing path; updateScore
  // must keep handing it the score's one.
  const result = await mountedHook();

  // Act
  await act(async () => {
    await result.current.updateScore({ scoreId: "score-1", title: "은혜", file: IMAGE() });
  });

  // Assert
  const [signUrl] = apiFetch.mock.calls.find(([, init]) => init?.method === "POST");
  expect(signUrl).toBe(API_PATHS.teamScoreFile("t1", "score-1"));
  expect(calls).not.toContain("GET /songs");
});

// --- deleteSong: the library card's delete ---------------------------------

const DELETE_CONFIRM = "「은혜」을 보관함에서 삭제할까요? 이미 배치된 날짜에는 그대로 남습니다.";
const KEPT_SONG = { song_id: "song-2", title: "평안", file_url: "f2", use_count: 0 };
// The week the deleted song was on, as GET /scores answers once it is gone.
const ORPHANED_WEEK = { id: "score-1", song_id: null, title: "은혜", week_of: "2026-11-22" };

/** apiFetch answering the song DELETE and the two re-reads after it. */
function apiFetchSongDelete({
  remove = async () => ({ ok: true, status: 204, json: async () => ({}) }),
  library = [KEPT_SONG],
  scores = [ORPHANED_WEEK],
} = {}) {
  return async (url, options = {}) => {
    const method = options.method ?? "GET";
    trace(method, url);
    if (method === "DELETE") return remove();
    if (String(url).endsWith("/songs") && method === "GET") return ok(library);
    if (isScoreListRequest(url, options)) return ok(scores);
    return ok([]);
  };
}

async function deleteSongWith(result, args) {
  let outcome;
  await act(async () => {
    outcome = await result.current.deleteSong(args);
  });
  return outcome;
}

// AC-18
it("곡 삭제를 취소하면 확인 문구를 한 번 띄우고 아무 요청도 보내지 않아야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongDelete());
  apiFetch.mockClear();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  confirm.mockClear();

  // Act
  const outcome = await deleteSongWith(result, { songId: SONG_ID, title: "은혜" });

  // Assert
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(DELETE_CONFIRM);
  expect(apiFetch).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  expect(outcome).toEqual({ ok: false, cancelled: true });
});

// AC-18: the confirm names the song it was asked about.
it("곡 삭제 확인 문구에는 넘겨받은 제목이 들어가야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  confirm.mockClear();

  // Act
  await deleteSongWith(result, { songId: "song-9", title: "주의 사랑" });

  // Assert
  expect(confirm).toHaveBeenCalledWith(
    "「주의 사랑」을 보관함에서 삭제할까요? 이미 배치된 날짜에는 그대로 남습니다."
  );
});

// AC-19
it("곡 삭제를 확인하면 곡 DELETE 뒤 보관함과 악보 목록을 다시 불러 바꿔야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSongDelete());
  apiFetch.mockClear();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  confirm.mockClear();

  // Act
  const outcome = await deleteSongWith(result, { songId: SONG_ID, title: "은혜" });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(calls[0]).toBe("DELETE /songs/song-1");
  expect([...calls.slice(1)].sort()).toEqual(["GET /scores", "GET /songs"]);
  const [url, options] = apiFetch.mock.calls.find(([, init]) => init?.method === "DELETE");
  expect(url).toBe(API_PATHS.teamSong("t1", SONG_ID));
  expect(options.method).toBe("DELETE");
  expect(result.current.librarySongs).toEqual([KEPT_SONG]);
  expect(result.current.scores).toEqual([ORPHANED_WEEK]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

// AC-20
it("곡 DELETE 가 404 면 서버 detail 을 오류와 메시지로 올리고 아무것도 다시 부르지 않아야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(
    apiFetchSongDelete({
      remove: async () => ({
        ok: false,
        status: 404,
        json: async () => ({ detail: "Song not found" }),
      }),
    })
  );
  vi.spyOn(window, "confirm").mockReturnValue(true);

  // Act
  const outcome = await deleteSongWith(result, { songId: SONG_ID, title: "은혜" });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "Song not found" });
  expect(calls).toEqual(["DELETE /songs/song-1"]);
  await waitFor(() => expect(result.current.error).toBe("Song not found"));
  expect(result.current.librarySongs).toEqual([]);
});

// AC-20
it("곡 DELETE 가 detail 없이 실패하면 곡 삭제 실패 문구를 돌려줘야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(
    apiFetchSongDelete({ remove: async () => ({ ok: false, status: 500, json: async () => ({}) }) })
  );
  vi.spyOn(window, "confirm").mockReturnValue(true);

  // Act
  const outcome = await deleteSongWith(result, { songId: SONG_ID, title: "은혜" });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "곡 삭제에 실패했습니다." });
  expect(calls).toEqual(["DELETE /songs/song-1"]);
  await waitFor(() => expect(result.current.error).toBe("곡 삭제에 실패했습니다."));
});

// --- Upload size (M5 5.7b): the signing request carries the file's size ------

const TOO_LARGE_MESSAGE = "파일은 20MB 이하만 올릴 수 있습니다.";
const OVER_CAP = 20 * 1024 * 1024 + 1;

/** A File whose size is set without allocating it — jsdom would hold every byte. */
function fileOfSize(size) {
  const file = new File(["x"], "big.png", { type: "image/png" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

/** apiFetch answering every signing request (POST /songs and …/file) with SIGNED. */
function apiFetchSigning() {
  return async (url, options = {}) => {
    const method = options.method ?? "GET";
    trace(method, url);
    if (method === "POST" && (String(url).endsWith("/file") || String(url).endsWith("/songs"))) {
      return ok({ ...SIGNED, song_id: "song-new" });
    }
    if (method === "PATCH") return ok({ id: "score-1" });
    return ok([]);
  };
}

/** The JSON body of the one signing POST that was sent. */
function signingBodies() {
  return apiFetch.mock.calls
    .filter(([url, options]) => options?.method === "POST" && /\/(file|songs)$/.test(String(url)))
    .map(([, options]) => JSON.parse(options.body));
}

const SIGNING_CALLS = [
  ["uploadSong", (current, file) => current.uploadSong({ title: "새 곡", file })],
  [
    "updateScore",
    (current, file) => current.updateScore({ scoreId: "score-1", title: "은혜", file }),
  ],
  ["updateSong", (current, file) => current.updateSong({ songId: SONG_ID, title: "은혜", file })],
];

// AC-9
it.each(SIGNING_CALLS)(
  "%s 는 업로드 주소 요청 본문에 파일의 size 를 실어야 한다 AC-9",
  async (_, call) => {
    // Arrange
    const result = await mountedHook();
    apiFetch.mockImplementation(apiFetchSigning());
    const file = new File(["12345"], "rescan.png", { type: "image/png" });

    // Act
    await act(async () => {
      await call(result.current, file);
    });

    // Assert
    expect(file.size).toBe(5);
    expect(signingBodies()).toHaveLength(1);
    expect(signingBodies()[0].size).toBe(5);
  }
);

// AC-10
it.each(SIGNING_CALLS)(
  "%s 에 20MB 를 넘는 파일을 주면 요청 없이 크기 문구로 실패해야 한다 AC-10",
  async (_, call) => {
    // Arrange
    const result = await mountedHook();
    apiFetch.mockImplementation(apiFetchSigning());
    apiFetch.mockClear();

    // Act
    let outcome;
    await act(async () => {
      outcome = await call(result.current, fileOfSize(OVER_CAP));
    });

    // Assert
    expect(outcome).toEqual({ ok: false, message: TOO_LARGE_MESSAGE });
    expect(apiFetch).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.error).toBe(TOO_LARGE_MESSAGE));
  }
);

// score-image-safety AC-11
it.each(SIGNING_CALLS)(
  "%s 에 받지 않는 형식을 주면 요청 없이 형식 문구로 실패해야 한다",
  async (_, call) => {
    // Arrange
    const message = "JPG, PNG, GIF, WebP만 올릴 수 있습니다.";
    const result = await mountedHook();
    apiFetch.mockImplementation(apiFetchSigning());
    apiFetch.mockClear();

    // Act
    let outcome;
    await act(async () => {
      outcome = await call(result.current, new File(["x"], "IMG_1.HEIC", { type: "image/heic" }));
    });

    // Assert
    expect(outcome).toEqual({ ok: false, message });
    expect(apiFetch).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.error).toBe(message));
  }
);

// AC-10: the replacement path no longer swaps the server's reason for a fixed one.
it("파일 교체 서명이 422 크기 오류로 거부되면 서버 문구를 메시지로 올려야 한다 AC-10", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(async (url, options = {}) => {
    trace(options.method ?? "GET", url);
    if (String(url).endsWith("/file")) {
      return {
        ok: false,
        status: 422,
        json: async () => ({
          detail: [
            {
              type: "value_error",
              loc: ["body", "size"],
              msg: `Value error, ${TOO_LARGE_MESSAGE}`,
            },
          ],
        }),
      };
    }
    return ok([]);
  });

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.updateScore({
      scoreId: "score-1",
      title: "은혜",
      file: IMAGE(),
    });
  });

  // Assert
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain(TOO_LARGE_MESSAGE);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(calls.some((call) => call.startsWith("PATCH"))).toBe(false);
});

// Boundary: exactly 20MB is still sent, with that size.
it("정확히 20MB 파일은 그 크기로 업로드 주소를 요청해야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSigning());

  // Act
  await act(async () => {
    await result.current.updateScore({
      scoreId: "score-1",
      title: "은혜",
      file: fileOfSize(OVER_CAP - 1),
    });
  });

  // Assert
  expect(signingBodies().map((body) => body.size)).toEqual([OVER_CAP - 1]);
});

// Boundary: an empty file is refused before any request.
it("빈 파일로 새 곡을 올리면 요청 없이 빈 파일 문구로 실패해야 한다", async () => {
  // Arrange
  const result = await mountedHook();
  apiFetch.mockImplementation(apiFetchSigning());
  apiFetch.mockClear();

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.uploadSong({
      title: "새 곡",
      file: new File([], "empty.png", { type: "image/png" }),
    });
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: "빈 파일은 올릴 수 없습니다." });
  expect(apiFetch).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const isLibraryRequest = (url, options = {}) =>
  String(url).endsWith("/songs") && (options.method ?? "GET") === "GET";

it("보관함 목록은 읽는 동안 loading, 읽고 나면 ready 여야 한다", async () => {
  const { result } = renderHook(() => useScores({ teamId: "t1" }));

  expect(result.current.libraryStatus).toBe("loading");
  await waitFor(() => expect(result.current.libraryStatus).toBe("ready"));
});

it("보관함 목록이 네트워크에서 끊기면 error 와 공용 문구여야 한다", async () => {
  const listing = apiFetchListing([]);
  apiFetch.mockImplementation(async (url, options) => {
    if (isLibraryRequest(url, options)) throw new TypeError("Failed to fetch");
    return listing(url, options);
  });

  const { result } = renderHook(() => useScores({ teamId: "t1" }));

  await waitFor(() => expect(result.current.libraryStatus).toBe("error"));
  expect(result.current.error).toBe(NETWORK_MESSAGE);
});

it.each([
  ["올리기", (hook) => hook.uploadSong({ title: "은혜", file: IMAGE() })],
  ["곡 수정", (hook) => hook.updateSong({ songId: "g1", title: "은혜" })],
  ["배치", (hook) => hook.placeSongOnWeek({ songId: "g1", weekOf: "2026-12-27" })],
])("%s 요청이 네트워크에서 끊기면 공용 문구를 돌려줘야 한다", async (_name, request) => {
  const result = await mountedHook();
  apiFetch.mockRejectedValue(new TypeError("Failed to fetch"));

  let outcome;
  await act(async () => {
    outcome = await request(result.current);
  });

  expect(outcome).toEqual({ ok: false, message: NETWORK_MESSAGE });
  expect(result.current.error).toBe(NETWORK_MESSAGE);
});
