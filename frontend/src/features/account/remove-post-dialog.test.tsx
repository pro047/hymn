/**
 * @vitest-environment jsdom
 *
 * The confirmation before a post is taken off the board. Same closing rules as
 * ReportPostDialog: Cancel, Esc and a backdrop click close it, a press that
 * starts inside does not, and nothing closes it while the request is in flight.
 * fetch is the only fake; apiFetch is the real one.
 *
 * The backdrop is the dialog's parent element, as in report-post-dialog.test.jsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import RemovePostDialog from "./remove-post-dialog";
import { API_PATHS } from "../../api/paths";

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const POST = { id: "p/2", title: "대림절 셋째 주일" };

type Reply = { status: number; body?: unknown } | "pending" | "network";

let fetchMock: Mock<typeof fetch>;

function mockDelete(reply: Reply) {
  fetchMock = vi.fn<typeof fetch>(() => {
    if (reply === "pending") return new Promise<Response>(() => {});
    if (reply === "network") return Promise.reject(new TypeError("Failed to fetch"));
    const { status, body } = reply;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
        return body;
      },
    } as Response);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderDialog() {
  const onClose = vi.fn();
  const onRemoved = vi.fn();
  const onGone = vi.fn();
  render(<RemovePostDialog post={POST} onClose={onClose} onRemoved={onRemoved} onGone={onGone} />);
  return { onClose, onRemoved, onGone };
}

const dialog = () => screen.getByRole("dialog", { name: "삭제" });
const confirmButton = () =>
  within(dialog()).getByRole("button", { name: /^삭제(하는 중…)?$/ }) as HTMLButtonElement;
const cancelButton = () =>
  within(dialog()).getByRole("button", { name: "취소" }) as HTMLButtonElement;

const confirm = async () => {
  await act(async () => {
    fireEvent.click(confirmButton());
  });
};

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "access");
  localStorage.setItem("hymn_refresh_token", "refresh");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("삭제 확인 대화상자", () => {
  // AC-117 · AC-127 · AC-128 · AC-129 — title, body and confirm button read 삭제.
  it("AC-117 제목·본문·취소·삭제 버튼을 보여주고 열기만으로는 요청이 0건이어야 한다", () => {
    mockDelete({ status: 204 });

    renderDialog();

    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(within(dialog()).getByRole("heading", { name: "삭제" })).toBeTruthy();
    expect(within(dialog()).getByText("‘대림절 셋째 주일’을 게시판에서 삭제합니다.")).toBeTruthy();
    expect(cancelButton().disabled).toBe(false);
    expect(confirmButton().textContent).toBe("삭제");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // AC-117 — rendered into document.body, outside the caller's tree.
  it("AC-117 대화상자는 document.body 바로 아래 포털로 그려져야 한다", () => {
    mockDelete({ status: 204 });

    const { container } = render(
      <RemovePostDialog post={POST} onClose={vi.fn()} onRemoved={vi.fn()} onGone={vi.fn()} />
    );

    expect(container.contains(dialog())).toBe(false);
    expect(document.body.contains(dialog())).toBe(true);
  });

  // AC-117
  it("AC-117 취소를 누르면 onClose 가 1회 불리고 요청이 0건이어야 한다", () => {
    mockDelete({ status: 204 });
    const { onClose, onRemoved, onGone } = renderDialog();

    fireEvent.click(cancelButton());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRemoved).not.toHaveBeenCalled();
    expect(onGone).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // AC-117
  it("AC-117 Esc 를 누르면 onClose 가 1회 불리고 요청이 0건이어야 한다", () => {
    mockDelete({ status: 204 });
    const { onClose } = renderDialog();

    fireEvent.keyDown(dialog(), { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // AC-117
  it("AC-117 바깥에서 누르고 바깥에서 떼면 onClose 가 1회 불려야 한다", () => {
    mockDelete({ status: 204 });
    const { onClose } = renderDialog();
    const backdrop = dialog().parentElement as HTMLElement;

    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // AC-117 — a drag that starts on the dialog and ends outside is not a backdrop click.
  it("AC-117 안쪽에서 누르고 바깥에서 떼면 onClose 가 0회여야 한다", () => {
    mockDelete({ status: 204 });
    const { onClose } = renderDialog();
    const backdrop = dialog().parentElement as HTMLElement;

    fireEvent.mouseDown(dialog());
    fireEvent.click(backdrop);

    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-117 — a click inside the dialog does not close it.
  it("AC-117 대화상자 안쪽을 누르면 onClose 가 0회여야 한다", () => {
    mockDelete({ status: 204 });
    const { onClose } = renderDialog();

    fireEvent.mouseDown(dialog());
    fireEvent.click(dialog());

    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-118 · AC-129
  it("AC-118 요청 중에는 삭제하는 중… · 두 버튼 비활성이고 Esc·바깥 클릭에 닫히지 않아야 한다", async () => {
    mockDelete("pending");
    const { onClose } = renderDialog();

    await confirm();

    expect(confirmButton().textContent).toBe("삭제하는 중…");
    expect(confirmButton().disabled).toBe(true);
    expect(cancelButton().disabled).toBe(true);

    fireEvent.keyDown(dialog(), { key: "Escape" });
    const backdrop = dialog().parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    fireEvent.click(cancelButton());

    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-118
  it("AC-118 요청 중 삭제를 다시 눌러도 DELETE 가 추가로 나가지 않아야 한다", async () => {
    mockDelete("pending");
    renderDialog();

    await confirm();
    await confirm();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // AC-118 — what the confirm button sends.
  it("AC-118 삭제를 누르면 글 id 를 인코딩한 주소로 DELETE 를 1건 보내야 한다", async () => {
    mockDelete({ status: 204 });
    renderDialog();

    await confirm();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.contiPost("p/2"));
    expect((init?.method ?? "GET").toUpperCase()).toBe("DELETE");
  });

  // AC-119 — success hands off to the parent; the dialog does not close itself.
  it("AC-119 204 면 onRemoved 만 1회 불려야 한다", async () => {
    mockDelete({ status: 204 });
    const { onClose, onRemoved, onGone } = renderDialog();

    await confirm();

    expect(onRemoved).toHaveBeenCalledTimes(1);
    expect(onGone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-121
  it("AC-121 404 면 onGone 만 1회 불려야 한다", async () => {
    mockDelete({ status: 404, body: { detail: "게시글을 찾을 수 없습니다." } });
    const { onClose, onRemoved, onGone } = renderDialog();

    await confirm();

    expect(onGone).toHaveBeenCalledTimes(1);
    expect(onRemoved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  // AC-122 · AC-129 — the confirm button reads 삭제 again after a failure.
  it("AC-122 네트워크 실패면 대화상자에 네트워크 문구를 보이고 버튼이 다시 활성이어야 한다", async () => {
    mockDelete("network");
    const { onClose, onRemoved, onGone } = renderDialog();

    await confirm();

    expect(within(dialog()).getByText(NETWORK_MESSAGE)).toBeTruthy();
    expect(confirmButton().textContent).toBe("삭제");
    expect(confirmButton().disabled).toBe(false);
    expect(cancelButton().disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();
    expect(onGone).not.toHaveBeenCalled();
  });

  // AC-122 — after a failure the dialog closes normally again.
  it("AC-122 500 이면 서버 문구를 보이고, 그 뒤 Esc 로 닫을 수 있어야 한다", async () => {
    mockDelete({ status: 500, body: { detail: "서버 오류가 났습니다." } });
    const { onClose } = renderDialog();

    await confirm();
    fireEvent.keyDown(dialog(), { key: "Escape" });

    expect(within(dialog()).getByText("서버 오류가 났습니다.")).toBeTruthy();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
