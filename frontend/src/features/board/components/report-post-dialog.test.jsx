/** @vitest-environment jsdom */

/**
 * The report dialog: four reasons and nothing to type, one request per press,
 * and what a refusal leaves on screen. Nothing closes it while the request is
 * in flight.
 *
 * Only fetch is replaced; the dialog and the API wrapper are real.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOARD_REPORT_FAILED } from "../../../api/board";
import { API_PATHS } from "../../../api/paths";
import ReportPostDialog from "./report-post-dialog";

const NOT_FOUND = "게시글을 찾을 수 없습니다.";
const TOO_MANY = "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.";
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

function reportServer(answer = () => reply(204)) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    const match = url.pathname.match(/\/conti-posts\/([^/]+)\/reports$/);
    if (match && (init?.method ?? "GET").toUpperCase() === "POST") return answer();
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const reportRequests = (fetchMock) =>
  fetchMock.mock.calls.map(([input, init]) => ({
    method: (init?.method ?? "GET").toUpperCase(),
    path: String(input),
    body: init?.body ? JSON.parse(String(init.body)) : null,
  }));

const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function renderDialog(postId = "p1") {
  const onClose = vi.fn();
  const onReported = vi.fn();
  render(<ReportPostDialog postId={postId} onClose={onClose} onReported={onReported} />);
  return { onClose, onReported };
}

const dialog = () => screen.getByRole("dialog", { name: "글 신고" });
const radio = (label) => within(dialog()).getByRole("radio", { name: label });
const submit = () => within(dialog()).getByRole("button", { name: /신고하기|신고하는 중…/ });
const closeButton = () => within(dialog()).getByRole("button", { name: "닫기" });

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("모양", () => {
  // AC-35
  it("AC-35 사유 라디오 4개가 순서대로 있고 글자 입력 칸이 없으며 고르기 전엔 [신고하기] 비활성이어야 한다", () => {
    reportServer();
    renderDialog();

    const group = within(dialog()).getByRole("radiogroup", { name: "신고 사유" });
    const named = LABELS.map((label) => within(group).getByRole("radio", { name: label }));
    expect(within(group).getAllByRole("radio")).toEqual(named);
    expect(
      within(group)
        .getAllByRole("radio")
        .every((input) => !input.checked)
    ).toBe(true);
    expect(within(dialog()).queryAllByRole("textbox")).toEqual([]);
    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(submit().disabled).toBe(true);
  });

  // AC-35
  it("AC-35 사유를 고르면 그 하나만 checked 이고 [신고하기] 가 활성이어야 한다", () => {
    reportServer();
    renderDialog();

    fireEvent.click(radio("개인정보"));

    expect(LABELS.map((label) => radio(label).checked)).toEqual([false, false, true, false]);
    expect(submit().disabled).toBe(false);
  });
});

describe("보내기", () => {
  // AC-36
  it("AC-36 고른 사유로 POST 를 한 번 보내고 204 면 onReported 를 한 번 불러야 한다", async () => {
    const fetchMock = reportServer();
    const { onReported, onClose } = renderDialog("p 7");

    fireEvent.click(radio("기타"));
    fireEvent.click(submit());

    await vi.waitFor(() => expect(onReported).toHaveBeenCalledTimes(1));
    expect(reportRequests(fetchMock)).toEqual([
      { method: "POST", path: API_PATHS.contiPostReports("p 7"), body: { reason: "other" } },
    ]);
    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-36
  it("AC-36 응답 전 다시 눌러도 요청은 한 번이고 버튼은 '신고하는 중…' 비활성이어야 한다", async () => {
    const pending = deferred(204);
    const fetchMock = reportServer(() => pending.promise);
    const { onReported } = renderDialog();
    fireEvent.click(radio("광고"));

    fireEvent.click(submit());
    fireEvent.click(submit());
    fireEvent.click(submit());
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(submit().disabled).toBe(true);
    expect(submit().textContent).toContain("신고하는 중…");
    expect(onReported).not.toHaveBeenCalled();

    await act(async () => pending.release());
    await vi.waitFor(() => expect(onReported).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("거절", () => {
  // AC-37
  it("AC-37 404 면 서버 문구가 대화상자 안 alert 로 보이고 대화상자는 열려 있어야 한다", async () => {
    reportServer(() => reply(404, { detail: NOT_FOUND }));
    const { onReported, onClose } = renderDialog();
    fireEvent.click(radio("광고"));

    fireEvent.click(submit());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert.textContent).toContain(NOT_FOUND);
    expect(dialog()).toBeTruthy();
    expect(onReported).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-37
  it.each([
    ["429", () => reply(429, { detail: TOO_MANY }), TOO_MANY],
    ["본문 없는 500", () => reply(500), BOARD_REPORT_FAILED],
  ])(
    "AC-37 %s 이면 그 문구가 보이고 고른 사유가 그대로이며 [신고하기] 가 다시 활성이어야 한다",
    async (_label, answer, message) => {
      const fetchMock = reportServer(answer);
      const { onReported } = renderDialog();
      fireEvent.click(radio("욕설·비방"));

      fireEvent.click(submit());

      const alert = await within(dialog()).findByRole("alert");
      expect(alert.textContent).toContain(message);
      expect(radio("욕설·비방").checked).toBe(true);
      expect(submit().disabled).toBe(false);
      expect(submit().textContent).toContain("신고하기");
      expect(onReported).not.toHaveBeenCalled();

      fireEvent.click(submit());
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    }
  );

  // AC-37
  it("AC-37 네트워크 예외면 네트워크 문구가 보이고 대화상자는 열려 있어야 한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
    );
    const { onReported } = renderDialog();
    fireEvent.click(radio("광고"));

    fireEvent.click(submit());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert.textContent).toContain("네트워크 연결을 확인한 뒤 다시 시도해 주세요.");
    expect(onReported).not.toHaveBeenCalled();
  });
});

describe("닫기", () => {
  // AC-37
  it("AC-37 요청 중에는 [닫기] 가 비활성이고 Esc·배경 클릭으로 닫히지 않아야 한다", async () => {
    const pending = deferred(204);
    reportServer(() => pending.promise);
    const { onClose } = renderDialog();
    fireEvent.click(radio("광고"));
    fireEvent.click(submit());
    await settle();

    expect(closeButton().disabled).toBe(true);
    fireEvent.click(closeButton());
    fireEvent.keyDown(dialog(), { key: "Escape" });
    const backdrop = dialog().parentElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    await settle();

    expect(onClose).not.toHaveBeenCalled();
    await act(async () => pending.release());
  });

  // AC-37
  it("AC-37 요청이 없을 때는 [닫기]·Esc 가 각각 onClose 를 불러야 한다", () => {
    reportServer();
    const { onClose } = renderDialog();

    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // AC-37 — pressing inside the dialog is not a backdrop click.
  it("AC-37 대화상자 안을 누르면 닫히지 않아야 한다", () => {
    reportServer();
    const { onClose } = renderDialog();

    fireEvent.mouseDown(dialog());
    fireEvent.click(dialog());
    fireEvent.click(radio("광고"));

    expect(onClose).not.toHaveBeenCalled();
  });
});
