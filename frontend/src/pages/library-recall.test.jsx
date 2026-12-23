/** @vitest-environment jsdom */

/**
 * The library's search, sort and recall, through the page with its real hooks.
 * Only the network is replaced.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { apiFetch } from "../api/client";
import { API_PATHS } from "../api/paths";
import LibraryPage from "./library-page";

vi.mock("../api/client", () => ({ apiFetch: vi.fn() }));
vi.mock("../lib/auth-storage", () => ({ isAuthenticated: () => true }));

const YEAR = new Date().getFullYear();
const WEEKS_FAILED = "부른 주를 불러오지 못했습니다.";

const song = (id, title, weeks = [], file = `https://files.example.com/${id}.png`) => ({
  song_id: id,
  title,
  file_url: file,
  file_uri: null,
  download_url: null,
  created_at: "2026-10-01T00:00:00Z",
  use_count: weeks.length,
  last_week_of: weeks[0] ?? null,
  weeks,
});

// Newest upload first, as the server answers.
const SONGS = [
  song("s1", "하늘 가는 길", [`${YEAR}-01-04`]),
  song("s2", "주만 바라볼찌라", [`${YEAR}-02-01`, `${YEAR}-01-11`, `${YEAR - 1}-12-07`]),
  song("s3", "나의 주", [`${YEAR - 1}-11-02`, `${YEAR - 1}-10-05`]),
  song("s4", "거룩하신 주"),
];

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

let songs;
let answerWeeks;

beforeEach(() => {
  songs = SONGS;
  answerWeeks = (item) => ok({ weeks: item.weeks });
  apiFetch.mockReset();
  apiFetch.mockImplementation(async (url) => {
    if (url === API_PATHS.teamSongs("t1") || url === API_PATHS.teamSongs("t2")) return ok(songs);
    const opened = songs.find((item) => url === API_PATHS.teamSongUsages("t1", item.song_id));
    return opened ? answerWeeks(opened) : ok([]);
  });
});

afterEach(cleanup);

async function renderLibrary() {
  const utils = render(<LibraryPage teamId="t1" />);
  await screen.findByRole("button", { name: /하늘 가는 길$|하늘 가는 길.*회$/ });
  return utils;
}

const tiles = () =>
  screen
    .queryAllByRole("button")
    .filter((button) => SONGS.some((item) => button.textContent.includes(item.title)));
const shownTitles = () =>
  tiles().map((tile) => SONGS.find((item) => tile.textContent.includes(item.title)).title);
const tileOf = (title) => tiles().find((tile) => tile.textContent.includes(title));
const search = (value) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "보관함 검색" }), { target: { value } });
const sortBy = (label) => {
  const select = screen.getByRole("combobox", { name: "정렬" });
  fireEvent.change(select, {
    target: { value: within(select).getByRole("option", { name: label }).value },
  });
};
const selectedSort = () => screen.getByRole("combobox", { name: "정렬" }).selectedOptions[0].text;
const totalSongs = () => screen.getByText("총 곡 수").parentElement.textContent;

async function openSong(title) {
  await act(async () => {
    fireEvent.click(tileOf(title));
  });
  return within(screen.getByRole("dialog", { name: title }));
}

it("AC-1 AC-3 AC-4 초성으로 찾으면 그 곡만 남고 지우면 다 보이며 총 곡 수는 그대로여야 한다", async () => {
  await renderLibrary();
  expect(totalSongs()).toBe("총 곡 수 4");

  search("ㅈㅁㅂ");
  expect(shownTitles()).toEqual(["주만 바라볼찌라"]);
  expect(totalSongs()).toBe("총 곡 수 4");

  search("");
  expect(shownTitles()).toEqual(SONGS.map((item) => item.title));
});

it("AC-2 맞는 곡이 없으면 검색 결과가 없다고 보여야 한다", async () => {
  await renderLibrary();
  expect(screen.queryByText("검색 결과가 없습니다.")).toBeNull();

  search("없는노래");

  expect(screen.getByText("검색 결과가 없습니다.")).toBeTruthy();
  expect(shownTitles()).toEqual([]);
});

it("AC-5 AC-6 AC-7 처음에는 최근 추가순이고 고른 정렬대로 순서가 바뀌어야 한다", async () => {
  await renderLibrary();
  expect(selectedSort()).toBe("최근 추가순");
  expect(shownTitles()).toEqual(["하늘 가는 길", "주만 바라볼찌라", "나의 주", "거룩하신 주"]);

  sortBy("이름순");
  expect(shownTitles()).toEqual(["거룩하신 주", "나의 주", "주만 바라볼찌라", "하늘 가는 길"]);
  sortBy("최근 부른 순");
  expect(shownTitles()).toEqual(["주만 바라볼찌라", "하늘 가는 길", "나의 주", "거룩하신 주"]);
  sortBy("오래 안 부른 순");
  expect(shownTitles()).toEqual(["나의 주", "하늘 가는 길", "주만 바라볼찌라", "거룩하신 주"]);
  sortBy("많이 부른 순");
  expect(shownTitles()).toEqual(["주만 바라볼찌라", "나의 주", "하늘 가는 길", "거룩하신 주"]);
  sortBy("최근 추가순");
  expect(shownTitles()).toEqual(["하늘 가는 길", "주만 바라볼찌라", "나의 주", "거룩하신 주"]);
});

it("AC-8 검색과 정렬은 함께 걸려야 한다", async () => {
  await renderLibrary();

  search("주");
  sortBy("이름순");

  expect(shownTitles()).toEqual(["거룩하신 주", "나의 주", "주만 바라볼찌라"]);
});

it("AC-20 나갔다 돌아오면 검색어는 비고 정렬은 최근 추가순이어야 한다", async () => {
  const { unmount } = await renderLibrary();
  search("주");
  sortBy("이름순");
  unmount();

  await renderLibrary();

  expect(screen.getByRole("searchbox", { name: "보관함 검색" }).value).toBe("");
  expect(selectedSort()).toBe("최근 추가순");
  expect(shownTitles()).toEqual(SONGS.map((item) => item.title));
});

it("다른 팀 보관함으로 옮기면 검색어가 남지 않아야 한다", async () => {
  const { rerender } = await renderLibrary();
  search("ㅈㅁㅂ");

  await act(async () => rerender(<LibraryPage teamId="t2" />));

  expect(screen.getByRole("searchbox", { name: "보관함 검색" }).value).toBe("");
});

it("AC-9 AC-10 타일에 마지막으로 부른 주와 횟수가 보여야 한다", async () => {
  await renderLibrary();

  expect(within(tileOf("주만 바라볼찌라")).getByText("2월 1일 · 3회")).toBeTruthy();
  expect(within(tileOf("나의 주")).getByText(`${YEAR - 1}년 11월 2일 · 2회`)).toBeTruthy();
  expect(within(tileOf("거룩하신 주")).getByText("부른 기록 없음")).toBeTruthy();
});

it("AC-13 콘티에 곡 추가 창도 같은 횟수와 많이 부른 순서를 써야 한다", async () => {
  await renderLibrary();

  fireEvent.click(screen.getByRole("button", { name: "콘티에 곡 추가" }));

  const picked = screen.getAllByTestId("saved-score-title").map((title) => ({
    title: title.textContent,
    uses: title.nextElementSibling.textContent,
  }));
  expect(picked).toEqual([
    { title: "주만 바라볼찌라", uses: "사용 3회" },
    { title: "나의 주", uses: "사용 2회" },
    { title: "하늘 가는 길", uses: "사용 1회" },
    { title: "거룩하신 주", uses: "사용 0회" },
  ]);
});

it("AC-14 AC-15 곡을 누르면 부른 주 전체가 최근 것부터 연도별로 보여야 한다", async () => {
  await renderLibrary();

  const viewer = await openSong("주만 바라볼찌라");

  expect(viewer.getByRole("heading", { name: "부른 주" })).toBeTruthy();
  expect(viewer.getByText("3회")).toBeTruthy();
  expect(viewer.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "2월 1일",
    "1월 11일",
    "12월 7일",
  ]);
  const thisYear = viewer.getByRole("list", { name: `${YEAR}년` });
  expect(within(thisYear).getAllByRole("listitem")).toHaveLength(2);
  const lastYear = viewer.getByRole("list", { name: `${YEAR - 1}년` });
  expect(within(lastYear).getAllByRole("listitem")).toHaveLength(1);
});

it("AC-16 부른 적 없는 곡은 악보가 없어도 부른 기록 없음이 보여야 한다", async () => {
  songs = [SONGS[0], song("s4", "거룩하신 주", [], null)];
  await renderLibrary();

  const viewer = await openSong("거룩하신 주");

  expect(viewer.getByText("악보 없음")).toBeTruthy();
  expect(viewer.getByText("부른 기록 없음")).toBeTruthy();
  expect(viewer.getByText("0회")).toBeTruthy();
  expect(viewer.queryAllByRole("listitem")).toHaveLength(0);
});

it.each([
  ["오류 응답", () => ({ ok: false, status: 500, json: async () => ({}) })],
  ["weeks 가 빠진 응답", () => ok({})],
  ["null 응답", () => ok(null)],
  ["날짜가 아닌 값", () => ok({ weeks: ["2026-12-06", null] })],
  ["네트워크 실패", () => Promise.reject(new Error("down"))],
])("부른 주가 %s 이면 목록 자리에만 실패를 보이고 단추는 그대로여야 한다", async (_, answer) => {
  answerWeeks = answer;
  await renderLibrary();

  const viewer = await openSong("하늘 가는 길");

  expect(await viewer.findByText(WEEKS_FAILED)).toBeTruthy();
  expect(viewer.getByRole("img", { name: "하늘 가는 길" })).toBeTruthy();
  expect(viewer.queryByText("부른 기록 없음")).toBeNull();
  expect(screen.queryByText("요청 실패")).toBeNull();

  await act(async () => {
    fireEvent.click(viewer.getByRole("button", { name: "수정" }));
  });
  expect(screen.getByLabelText("악보 제목").value).toBe("하늘 가는 길");
});

it("먼저 연 곡의 늦은 응답은 지금 연 곡의 목록을 덮지 않아야 한다", async () => {
  let answerFirst;
  answerWeeks = (item) =>
    item.song_id === "s1"
      ? new Promise((resolve) => (answerFirst = () => resolve(ok({ weeks: item.weeks }))))
      : ok({ weeks: item.weeks });
  await renderLibrary();
  const first = await openSong("하늘 가는 길");
  expect(first.getByText("불러오는 중…")).toBeTruthy();

  const second = await openSong("나의 주");
  await act(async () => answerFirst());

  await waitFor(() => expect(second.getByText("2회")).toBeTruthy());
  expect(second.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "11월 2일",
    "10월 5일",
  ]);
});

it("곡이 하나도 없으면 지금 문구만 보이고 검색창은 없어야 한다", async () => {
  songs = [];
  render(<LibraryPage teamId="t1" />);

  await waitFor(() => expect(apiFetch).toHaveBeenCalledWith(API_PATHS.teamSongs("t1")));

  expect(await screen.findByText("아직 올린 악보가 없습니다.")).toBeTruthy();
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(screen.queryByText("검색 결과가 없습니다.")).toBeNull();
});
