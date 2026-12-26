import { readApiError, toFormError, type ApiError } from "../lib/api-error";
import { apiFetch } from "./client";
import { API_PATHS } from "./paths";

export type Season = "easter" | "wheat_harvest" | "thanksgiving" | "christmas";
export type BoardListItem = {
  id: string;
  title: string;
  /** "YYYY-MM-DD" */
  worshipDate: string;
  season: Season | null;
  authorNickname: string | null;
  songCount: number;
  firstSongTitles: string[];
  isMine: boolean;
};
export type SeasonCounts = { all: number } & Record<Season, number>;
export type BoardMonth = {
  posts: BoardListItem[];
  seasonCounts: SeasonCounts;
  monthsWithPosts: number[];
  total: number;
  yearsWithPosts: number[];
};
export type BoardPost = {
  id: string;
  title: string;
  worshipDate: string;
  season: Season | null;
  authorNickname: string | null;
  songs: { orderNo: number; title: string }[];
  isMine: boolean;
  reportedByMe: boolean;
};
export type ReportReason = "ad" | "abuse" | "personal_info" | "other";
export type ReportContiPostOutcome = { ok: true } | { ok: false; error: ApiError };
export type BoardMonthOutcome = { ok: true; month: BoardMonth } | { ok: false; error: ApiError };
export type BoardPostOutcome = { ok: true; post: BoardPost } | { ok: false; error: ApiError };
export type MyPostsOutcome = { ok: true; posts: BoardListItem[] } | { ok: false; error: ApiError };
export type RemoveContiPostOutcome = { ok: true } | { ok: false; error: ApiError };
export type CreateContiPostBody = {
  /** Already trimmed. */
  title: string;
  /** "YYYY-MM-DD" */
  worship_date: string;
  /** "YYYY-MM-DD", the conti's own day. */
  week_of: string;
  /** Absent means no season. */
  season?: Season;
};
export type CreatedContiPost = { id: string; worshipDate: string };
export type CreateContiPostOutcome =
  { ok: true; post: CreatedContiPost } | { ok: false; error: ApiError };

export type ImportStatus = "library" | "blank" | "skip";
export type ImportPlan = {
  weekOf: string;
  existing: { scoreId: string; title: string; isBlank: boolean }[];
  songs: { orderNo: number; title: string; status: ImportStatus }[];
};
export type ImportResult = { weekOf: string; imported: number; skipped: number; blank: number };
export type ImportContiPostBody = {
  week_of: string;
  order: ({ score_id: string } | { post_order_no: number })[] | null;
};
export type ImportPlanOutcome = { ok: true; plan: ImportPlan } | { ok: false; error: ApiError };
export type ImportContiPostOutcome =
  { ok: true; result: ImportResult } | { ok: false; error: ApiError };

export const BOARD_LIST_FAILED = "게시글을 불러오지 못했습니다.";
export const BOARD_POST_FAILED = "글을 불러오지 못했습니다.";
export const BOARD_CREATE_FAILED = "글을 올리지 못했습니다.";
export const BOARD_REPORT_FAILED = "신고하지 못했습니다.";
export const BOARD_IMPORT_PLAN_FAILED = "가져올 곡을 확인하지 못했습니다.";
export const BOARD_IMPORT_FAILED = "가져오지 못했습니다.";
export const MY_POSTS_FAILED = "내 글을 불러오지 못했습니다.";
export const POST_REMOVE_FAILED = "글을 삭제하지 못했습니다.";
const NETWORK_FAILED = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";

type Json = Record<string, unknown>;

const SEASON_KEYS: readonly string[] = ["easter", "wheat_harvest", "thanksgiving", "christmas"];

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null;
const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number";
const isArrayOf = <T>(value: unknown, guard: (item: unknown) => item is T): value is T[] =>
  Array.isArray(value) && value.every(guard);
const isSeasonOrNull = (value: unknown): value is Season | null =>
  value === null || (isString(value) && SEASON_KEYS.includes(value));
const isNicknameOrNull = (value: unknown): value is string | null =>
  value === null || isString(value);

// The fields a list row and the detail share.
function toPostHead(body: Json) {
  const { id, title, worship_date, season, author_nickname } = body;
  if (!isString(id) || !isString(title) || !isString(worship_date)) return null;
  if (!isSeasonOrNull(season) || !isNicknameOrNull(author_nickname)) return null;
  return { id, title, worshipDate: worship_date, season, authorNickname: author_nickname };
}

function toListItem(row: unknown): BoardListItem | null {
  if (!isObject(row)) return null;
  const head = toPostHead(row);
  const { song_count, first_song_titles, is_mine } = row;
  if (head === null || !isNumber(song_count) || typeof is_mine !== "boolean") return null;
  if (!isArrayOf(first_song_titles, isString)) return null;
  return { ...head, songCount: song_count, firstSongTitles: first_song_titles, isMine: is_mine };
}

function toSeasonCounts(body: unknown): SeasonCounts | null {
  if (!isObject(body)) return null;
  const { all, easter, wheat_harvest, thanksgiving, christmas } = body;
  if (!isNumber(all) || !isNumber(easter) || !isNumber(wheat_harvest)) return null;
  if (!isNumber(thanksgiving) || !isNumber(christmas)) return null;
  return { all, easter, wheat_harvest, thanksgiving, christmas };
}

function toBoardMonth(body: unknown): BoardMonth | null {
  if (!isObject(body) || !Array.isArray(body.posts)) return null;
  const posts = body.posts.map(toListItem);
  const seasonCounts = toSeasonCounts(body.season_counts);
  const { months_with_posts, total, years_with_posts } = body;
  if (!posts.every((post) => post !== null) || seasonCounts === null) return null;
  if (!isArrayOf(months_with_posts, isNumber) || !isNumber(total)) return null;
  if (!isArrayOf(years_with_posts, isNumber)) return null;
  return {
    posts,
    seasonCounts,
    monthsWithPosts: months_with_posts,
    total,
    yearsWithPosts: years_with_posts,
  };
}

// One broken row fails the whole list: a silently shorter one would hide a post
// its author came here to take down.
function toMyPosts(body: unknown): BoardListItem[] | null {
  if (!isObject(body) || !Array.isArray(body.posts)) return null;
  const posts = body.posts.map(toListItem);
  return posts.every((post) => post !== null) ? posts : null;
}

function toSong(song: unknown) {
  if (!isObject(song) || !isNumber(song.order_no) || !isString(song.title)) return null;
  return { orderNo: song.order_no, title: song.title };
}

function toBoardPost(body: unknown): BoardPost | null {
  if (!isObject(body) || !Array.isArray(body.songs)) return null;
  const head = toPostHead(body);
  const songs = body.songs.map(toSong);
  const { is_mine, reported_by_me } = body;
  if (head === null || !songs.every((song) => song !== null)) return null;
  if (typeof is_mine !== "boolean" || typeof reported_by_me !== "boolean") return null;
  // The order shown is the order sung, so it does not rest on the server's.
  return {
    ...head,
    songs: songs.sort((a, b) => a.orderNo - b.orderNo),
    isMine: is_mine,
    reportedByMe: reported_by_me,
  };
}

async function getParsed<T>(
  url: string,
  parse: (body: unknown) => T | null,
  fallback: string
): Promise<{ ok: true; value: T } | { ok: false; error: ApiError }> {
  let response: Response;
  try {
    response = await apiFetch(url);
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response, fallback, []) };
  }

  const value = parse(await response.json().catch(() => undefined));
  if (value === null) return { ok: false, error: toFormError(fallback) };
  return { ok: true, value };
}

export async function fetchBoardMonth(query: {
  year: number;
  month: number;
  season: Season | null;
}): Promise<BoardMonthOutcome> {
  const url = API_PATHS.contiPosts(query.year, query.month, query.season);
  const result = await getParsed(url, toBoardMonth, BOARD_LIST_FAILED);
  return result.ok ? { ok: true, month: result.value } : result;
}

export async function fetchBoardPost(postId: string): Promise<BoardPostOutcome> {
  const result = await getParsed(API_PATHS.contiPost(postId), toBoardPost, BOARD_POST_FAILED);
  return result.ok ? { ok: true, post: result.value } : result;
}

export async function fetchMyPosts(): Promise<MyPostsOutcome> {
  const result = await getParsed(API_PATHS.contiPostsMine, toMyPosts, MY_POSTS_FAILED);
  return result.ok ? { ok: true, posts: result.value } : result;
}

export async function removeContiPost(postId: string): Promise<RemoveContiPostOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.contiPost(postId), { method: "DELETE" });
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response, POST_REMOVE_FAILED, []) };
  }
  // 204: there is no body to read.
  return { ok: true };
}

export async function createContiPost(
  teamId: string,
  body: CreateContiPostBody
): Promise<CreateContiPostOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.teamContiPosts(teamId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response, BOARD_CREATE_FAILED, []) };
  }

  const payload: unknown = await response.json().catch(() => undefined);
  if (!isObject(payload) || !isString(payload.id) || !isString(payload.worship_date)) {
    return { ok: false, error: toFormError(BOARD_CREATE_FAILED) };
  }
  return { ok: true, post: { id: payload.id, worshipDate: payload.worship_date } };
}

export async function reportContiPost(
  postId: string,
  reason: ReportReason
): Promise<ReportContiPostOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.contiPostReports(postId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response, BOARD_REPORT_FAILED, []) };
  }
  return { ok: true };
}

const IMPORT_STATUSES: readonly string[] = ["library", "blank", "skip"];

function toImportPlan(body: unknown): ImportPlan | null {
  if (!isObject(body) || !isString(body.week_of)) return null;
  if (!Array.isArray(body.existing) || !Array.isArray(body.songs)) return null;
  const existing = [];
  for (const row of body.existing) {
    if (!isObject(row) || !isString(row.score_id) || !isString(row.title)) return null;
    if (typeof row.is_blank !== "boolean") return null;
    existing.push({ scoreId: row.score_id, title: row.title, isBlank: row.is_blank });
  }
  const songs = [];
  for (const row of body.songs) {
    if (!isObject(row) || !isNumber(row.order_no) || !isString(row.title)) return null;
    if (!isString(row.status) || !IMPORT_STATUSES.includes(row.status)) return null;
    songs.push({ orderNo: row.order_no, title: row.title, status: row.status as ImportStatus });
  }
  return { weekOf: body.week_of, existing, songs };
}

export async function fetchImportPlan(
  teamId: string,
  postId: string,
  weekOf: string
): Promise<ImportPlanOutcome> {
  const url = API_PATHS.teamContiPostImportPlan(teamId, postId, weekOf);
  const result = await getParsed(url, toImportPlan, BOARD_IMPORT_PLAN_FAILED);
  return result.ok ? { ok: true, plan: result.value } : result;
}

export async function importContiPost(
  teamId: string,
  postId: string,
  body: ImportContiPostBody
): Promise<ImportContiPostOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.teamContiPostImport(teamId, postId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response, BOARD_IMPORT_FAILED, []) };
  }

  const payload: unknown = await response.json().catch(() => undefined);
  if (
    !isObject(payload) ||
    !isString(payload.week_of) ||
    !isNumber(payload.imported) ||
    !isNumber(payload.skipped) ||
    !isNumber(payload.blank)
  ) {
    return { ok: false, error: toFormError(BOARD_IMPORT_FAILED) };
  }
  return {
    ok: true,
    result: {
      weekOf: payload.week_of,
      imported: payload.imported,
      skipped: payload.skipped,
      blank: payload.blank,
    },
  };
}
