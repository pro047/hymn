/** @vitest-environment jsdom */

/**
 * The detail panel's [신고] button: which posts may be reported, the dialog it
 * opens, and what the panel shows once the report went through.
 *
 * Only fetch is replaced; the panel, the dialog and the API wrapper are real.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import { API_PATHS } from "../../../api/paths";
import PostDetail from "./post-detail";

const LABELS = ["광고", "욕설·비방", "개인정보", "기타"];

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

const boardPost = (overrides = {}) => ({
  id: "p1",
  title: "성탄 감사 예배",
  worshipDate: "2026-12-25",
  season: "christmas",
  authorNickname: "찬양",
  songs: [
    { orderNo: 1, title: "첫째 곡" },
    { orderNo: 2, title: "둘째 곡" },
  ],
  isMine: false,
  reportedByMe: false,
  ...overrides,
});

function reportServer(answer = () => reply(204)) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    if (/\/conti-posts\/[^/]+\/reports$/.test(url.pathname) && init?.method === "POST") {
      return answer();
    }
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const reportBodies = (fetchMock) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input) === API_PATHS.contiPostReports("p1"))
    .map(([, init]) => JSON.parse(String(init.body)));

const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const panel = (post) => (
  <MemoryRouter>
    <PostDetail status="ready" post={post} error={null} onBack={() => {}} />
  </MemoryRouter>
);

const renderDetail = (post = boardPost()) => render(panel(post));

const reportDialog = () => screen.queryByRole("dialog", { name: "글 신고" });

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("[신고] 버튼", () => {
  // AC-34
  it("AC-34 남의 글이고 신고하지 않았으면 [신고] 가 활성이어야 한다", () => {
    reportServer();
    renderDetail(boardPost({ isMine: false, reportedByMe: false }));

    const button = screen.getByRole("button", { name: "신고" });
    expect(button.disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "신고함" })).toBeNull();
  });

  // AC-34
  it.each([
    ["내 글", "신고", { isMine: true, reportedByMe: false }],
    ["이미 신고한 글", "신고함", { isMine: false, reportedByMe: true }],
  ])(
    "AC-34 %s 이면 [%s] 비활성이고 눌러도 대화상자가 열리지 않아야 한다",
    async (_label, name, flags) => {
      const fetchMock = reportServer();
      renderDetail(boardPost(flags));

      const button = screen.getByRole("button", { name });
      fireEvent.click(button);
      await settle();

      expect(button.disabled).toBe(true);
      expect(reportDialog()).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});

describe("신고 대화상자", () => {
  // AC-35
  it("AC-35 [신고] 를 누르면 '글 신고' 대화상자가 사유 4개와 함께 열리고 글자 칸이 없어야 한다", async () => {
    reportServer();
    renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "신고" }));

    const dialog = await screen.findByRole("dialog", { name: "글 신고" });
    const radios = within(dialog).getAllByRole("radio");
    expect(radios).toEqual(
      LABELS.map((label) => within(dialog).getByRole("radio", { name: label }))
    );
    expect(within(dialog).queryAllByRole("textbox")).toEqual([]);
    const submit = within(dialog).getByRole("button", { name: "신고하기" });
    expect(submit.disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole("radio", { name: "광고" }));

    expect(submit.disabled).toBe(false);
  });

  // AC-35 — closing without sending leaves the post reportable.
  it("AC-35 [닫기] 로 닫으면 요청 없이 [신고] 활성 그대로여야 한다", async () => {
    const fetchMock = reportServer();
    renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "신고" }));
    const dialog = await screen.findByRole("dialog", { name: "글 신고" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "기타" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await settle();

    expect(reportDialog()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "신고" }).disabled).toBe(false);
  });
});

describe("보내기", () => {
  // AC-36
  it("AC-36 사유를 골라 [신고하기] 를 누르면 POST 는 한 번이고 204 뒤 [신고함] 비활성, 글은 그대로여야 한다", async () => {
    const pending = deferred(204);
    const fetchMock = reportServer(() => pending.promise);
    renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "신고" }));
    const dialog = await screen.findByRole("dialog", { name: "글 신고" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "개인정보" }));
    const submit = within(dialog).getByRole("button", { name: "신고하기" });

    fireEvent.click(submit);
    fireEvent.click(submit);
    await settle();

    expect(reportBodies(fetchMock)).toEqual([{ reason: "personal_info" }]);
    expect(within(dialog).getByRole("button", { name: "신고하는 중…" }).disabled).toBe(true);

    await act(async () => pending.release());

    await vi.waitFor(() => expect(reportDialog()).toBeNull());
    const reported = screen.getByRole("button", { name: "신고함" });
    expect(reported.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "신고" })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "성탄 감사 예배" })).toBeTruthy();
    expect(screen.getByText("첫째 곡")).toBeTruthy();
    expect(screen.getByText("둘째 곡")).toBeTruthy();
    expect(reportBodies(fetchMock)).toEqual([{ reason: "personal_info" }]);
  });

  // AC-36 — a refusal keeps the panel's [신고] as it was.
  it("AC-36 거절되면 대화상자가 열린 채이고 뒤의 [신고] 는 [신고함] 으로 바뀌지 않아야 한다", async () => {
    reportServer(() => reply(409, { detail: "이미 신고한 글입니다." }));
    renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "신고" }));
    const dialog = await screen.findByRole("dialog", { name: "글 신고" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "광고" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "신고하기" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "이미 신고한 글입니다."
    );
    expect(reportDialog()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "신고함" })).toBeNull();
  });

  // AC-38 — the reported state belongs to one post: another post starts from its own value.
  it("AC-38 신고한 뒤 다른 글이 들어오면 그 글의 값대로 [신고] 활성이어야 한다", async () => {
    reportServer();
    const { rerender } = renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "신고" }));
    const dialog = await screen.findByRole("dialog", { name: "글 신고" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "광고" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "신고하기" }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "신고함" })).toBeTruthy());

    rerender(panel(boardPost({ id: "p2", title: "다른 글" })));

    await screen.findByRole("heading", { level: 2, name: "다른 글" });
    expect(screen.getByRole("button", { name: "신고" }).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "신고함" })).toBeNull();
  });
});

// ---- M9 9.4: [우리 팀 콘티로 가져오기] ----

const IMPORT_LABEL = "우리 팀 콘티로 가져오기";

const leader = (id) => ({
  id,
  name: `${id} 찬양팀`,
  churchId: "c1",
  churchName: "작은샘골사랑의교회",
  role: "leader",
});

// Answers the import preview; anything else is a 404.
function importPlanServer() {
  const fetchMock = vi.fn((input) => {
    const url = new URL(String(input), "http://test");
    const preview = url.pathname.match(
      /\/teams\/([^/]+)\/conti-posts\/([^/]+)\/import-plan\/([^/]+)$/
    );
    if (preview) {
      return reply(200, {
        week_of: decodeURIComponent(preview[3]),
        existing: [],
        songs: [
          { order_no: 1, title: "첫째 곡", status: "library" },
          { order_no: 2, title: "둘째 곡", status: "blank" },
        ],
      });
    }
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const planPaths = (fetchMock) =>
  fetchMock.mock.calls
    .map(([input]) => decodeURIComponent(new URL(String(input), "http://test").pathname))
    .filter((path) => path.includes("/import-plan/"));

const importPanel = (post, importTeams) => (
  <MemoryRouter>
    <PostDetail
      status="ready"
      post={post}
      error={null}
      onBack={() => {}}
      importTeams={importTeams}
      importWeekOf="2026-12-20"
      importFixed={null}
      onImported={() => {}}
    />
  </MemoryRouter>
);

describe("[우리 팀 콘티로 가져오기] 버튼", () => {
  // AC-29 — 확정 B: my own post too.
  it.each([
    ["남의 글", false],
    ["내 글", true],
  ])(
    "AC-29 인도자 팀이 있으면 %s 이어도 활성이고 누르면 가져오기 대화상자가 열려야 한다",
    async (_label, isMine) => {
      const fetchMock = importPlanServer();
      render(importPanel(boardPost({ isMine }), [leader("t1")]));

      const button = screen.getByRole("button", { name: IMPORT_LABEL });
      expect(button.disabled).toBe(false);
      fireEvent.click(button);

      const dialog = await screen.findByRole("dialog");
      const order = await within(dialog).findByRole("list", { name: "가져올 순서" });
      await vi.waitFor(() =>
        expect(
          within(order)
            .getAllByRole("listitem")
            .map((item) => (item.textContent.includes("첫째 곡") ? "첫째 곡" : "둘째 곡"))
        ).toEqual(["첫째 곡", "둘째 곡"])
      );
      expect(planPaths(fetchMock)).toEqual([
        expect.stringMatching(/\/teams\/t1\/conti-posts\/p1\/import-plan\/2026-12-20$/),
      ]);
    }
  );

  // AC-29
  it("AC-29 인도자 팀이 없으면 비활성이고 눌러도 대화상자·요청이 없어야 한다", async () => {
    const fetchMock = importPlanServer();
    render(importPanel(boardPost(), []));

    const button = screen.getByRole("button", { name: IMPORT_LABEL });
    fireEvent.click(button);
    await settle();

    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
