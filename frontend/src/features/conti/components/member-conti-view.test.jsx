/** @vitest-environment jsdom */

/**
 * W10 for a member — the week's sheets, read only (AC-414).
 *
 * A member opens the same address as the leader, /teams/:teamId/conti/:week,
 * and gets this view instead of the editor: the week's songs in the server's
 * order, each with its sheet, and no way to change anything. It takes over
 * what the home page's 이번 주 card promised a member (stage-card.test.jsx):
 * no edit, delete, editor link or drag handle, and a title that opens nothing.
 *
 * Only fetch is replaced; the view, its hook and apiFetch are real.
 */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import MemberContiView from "./member-conti-view";

const WEEK = "2026-09-13";

const score = (id, title, weekOf, extra = {}) => ({
  id,
  song_id: `g-${id}`,
  title,
  week_of: weekOf,
  file_url: `https://files.example.com/${id}.png`,
  download_url: `https://s3.example.com/${id}.png?sig=1`,
  created_at: "2026-09-01T00:00:00Z",
  church_id: "c1",
  file_uri: `scores/${id}.png`,
  ...extra,
});

// Server order is s2, s1 — not alphabetical, not by id — with another week's
// song in between and one sheet that has no signed URL.
const SCORES = [
  score("s2", "주의 은혜라", WEEK),
  score("x1", "다른주곡", "2026-09-20"),
  score("s1", "나의 하나님", `${WEEK}T00:00:00`, { download_url: null }),
];

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

let scoresReply;

function urlsCalled() {
  return vi.mocked(fetch).mock.calls.map(([input]) => String(input));
}

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
  scoresReply = () => reply(200, SCORES);
  vi.stubGlobal(
    "fetch",
    vi.fn((input) => {
      if (/\/teams\/t1\/scores$/.test(String(input))) return scoresReply();
      return reply(404, { detail: "unexpected" });
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function renderView() {
  return render(
    <MemoryRouter>
      <MemberContiView teamId="t1" weekOf={WEEK} />
    </MemoryRouter>
  );
}

describe("W10 팀원 읽기 전용", () => {
  // AC-414
  it("팀원이 주차를 열면 그 주 곡만 서버 순서로 번호와 악보 이미지를 보여줘야 한다", async () => {
    // Arrange & Act
    renderView();

    // Assert
    expect(await screen.findByText("1. 주의 은혜라")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "9월 13일(일) 콘티" })).toBeTruthy();
    expect(screen.getByText("2. 나의 하나님")).toBeTruthy();
    expect(screen.queryByText(/다른주곡/)).toBeNull();

    const images = screen.getAllByRole("img");
    expect(images.map((image) => image.getAttribute("alt"))).toEqual([
      "주의 은혜라",
      "나의 하나님",
    ]);
    // download_url when there is one, file_url when there is not
    expect(images[0].getAttribute("src")).toBe("https://s3.example.com/s2.png?sig=1");
    expect(images[1].getAttribute("src")).toBe("https://files.example.com/s1.png");
  });

  // AC-414 (was stage-card "권한 없으면 수정·삭제·콘티 편집 없음" · "권한 없으면 손잡이·정렬 속성 없음")
  it("팀원 화면에는 버튼도 순서 바꾸기 손잡이도 콘티 편집 링크도 없어야 한다", async () => {
    // Arrange & Act
    const { container } = renderView();
    await screen.findByText("1. 주의 은혜라");

    // Assert
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    for (const name of ["위로", "아래로", "편집", "나누기", "PDF 내려받기", "수정", "삭제"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryAllByRole("button", { name: /순서 바꾸기/ })).toHaveLength(0);
    expect(screen.queryAllByLabelText(/순서 바꾸기/)).toHaveLength(0);
    expect(container.querySelectorAll("[aria-roledescription]")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "콘티 편집" })).toBeNull();
  });

  // AC-414 (was stage-card "권한 없으면 제목을 눌러도 수정이 안 열린다")
  it("팀원이 곡 제목을 눌러도 수정 다이얼로그가 열리지 않아야 한다", async () => {
    // Arrange
    renderView();
    const title = await screen.findByText("1. 주의 은혜라");
    expect(title.closest("button")).toBeNull();

    // Act
    fireEvent.click(title);

    // Assert
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("악보 제목")).toBeNull();
  });

  // AC-414
  it("팀원 화면은 그 팀 scores 만 요청하고 주차·보관함 API 는 부르지 않아야 한다", async () => {
    // Arrange & Act
    renderView();
    await screen.findByText("1. 주의 은혜라");

    // Assert
    const urls = urlsCalled();
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((url) => /\/teams\/t1\/scores$/.test(url))).toBe(true);
    expect(urls.filter((url) => url.includes("/weeks/"))).toHaveLength(0);
    expect(urls.filter((url) => url.includes("/songs"))).toHaveLength(0);
  });

  // AC-414
  it("그 주에 곡이 없으면 아직 등록된 곡이 없다고 안내해야 한다", async () => {
    // Arrange
    scoresReply = () => reply(200, [score("x1", "다른주곡", "2026-09-20")]);

    // Act
    renderView();

    // Assert
    expect(await screen.findByText("아직 등록된 곡이 없습니다.")).toBeTruthy();
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.queryByText(/다른주곡/)).toBeNull();
  });

  // AC-414
  it("그 팀 scores 가 404 면 이 팀의 화면을 볼 수 없다고 안내하고 메인으로 가는 링크를 보여야 한다", async () => {
    // Arrange
    scoresReply = () => reply(404, { detail: "팀을 찾을 수 없습니다." });

    // Act
    renderView();

    // Assert
    expect(await screen.findByText(/이 팀의 화면을 볼 수 없습니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "메인으로" }).getAttribute("href")).toBe("/");
    expect(screen.queryAllByRole("img")).toHaveLength(0);
  });
});

// M9 9.2: a blank slot is a song placed in the week with no sheet yet —
// download_url, file_url and file_uri all null. It keeps its place in the order
// and says so, instead of drawing a broken <img src="null">.
describe("빈 자리 행", () => {
  const BLANK_ROWS = [
    score("s2", "주의 은혜라", WEEK),
    score("s3", "빈 자리 곡", WEEK, { download_url: null, file_url: null, file_uri: null }),
    score("s1", "나의 하나님", WEEK),
  ];

  // AC-24
  it("빈 자리 행은 순서 자리에 번호·제목과 '악보 없음' 을 보이고 img 가 없어야 한다 AC-24", async () => {
    // Arrange
    scoresReply = () => reply(200, BLANK_ROWS);

    // Act
    renderView();
    await screen.findByText("1. 주의 은혜라");

    // Assert — three rows in server order, the blank one in the middle
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("p").textContent)).toEqual([
      "1. 주의 은혜라",
      "2. 빈 자리 곡",
      "3. 나의 하나님",
    ]);
    expect(within(rows[1]).getByText("악보 없음")).toBeTruthy();
    expect(within(rows[1]).queryByRole("img")).toBeNull();
    expect(screen.getAllByText("악보 없음")).toHaveLength(1);
    expect(screen.getAllByRole("img").map((image) => image.getAttribute("alt"))).toEqual([
      "주의 은혜라",
      "나의 하나님",
    ]);
  });

  // AC-24 · AC-25: file_url null with a signed download_url still has a sheet.
  it("file_url 만 null 이고 download_url 이 있으면 빈 자리가 아니라 이미지를 그려야 한다 AC-24", async () => {
    // Arrange
    scoresReply = () => reply(200, [score("s2", "주의 은혜라", WEEK, { file_url: null })]);

    // Act
    renderView();
    await screen.findByText("1. 주의 은혜라");

    // Assert
    expect(screen.getByRole("img").getAttribute("src")).toBe("https://s3.example.com/s2.png?sig=1");
    expect(screen.queryByText("악보 없음")).toBeNull();
  });
});
