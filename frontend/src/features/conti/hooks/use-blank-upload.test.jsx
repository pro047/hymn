/** @vitest-environment jsdom */

/**
 * Pins the conti screen's [악보 올리기] for a blank slot (M9 2-10).
 *
 * Three requests, always in this order: sign → PUT to S3 → PATCH the row's
 * owner. Upload before PATCH, so a failed PUT never leaves the song pointing at
 * an object that was never written. A blank slot with a song goes through the
 * song routes (so every blank row of that song fills); one whose song was
 * deleted goes through that week's score routes ([결정] 1 = 예).
 *
 * Only fetch is replaced: apiFetch and the size check are real, and the log
 * records the global order of every request, signed or not.
 */

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { API_PATHS } from "../../../api/paths";
import { useBlankUpload } from "./use-blank-upload";

const SIGNED = { upload_url: "https://s3.example.com/put?sig=1", s3_key: "scores/t1/new.png" };

const SONG_BLANK = {
  score_id: "s-blank",
  title: "주의 은혜라",
  starts_new_page: false,
  image_url: null,
  song_id: "g1",
  is_blank: true,
};

const ORPHAN_BLANK = {
  score_id: "s-orphan",
  title: "나의 하나님",
  starts_new_page: false,
  image_url: null,
  song_id: null,
  is_blank: true,
};

const FILLED = {
  score_id: "s-filled",
  title: "은혜",
  starts_new_page: false,
  image_url: "https://cdn.test/a.png",
  song_id: "g2",
  is_blank: false,
};

const pngFile = () => new File(["png-bytes"], "sheet.png", { type: "image/png" });

const reply = (status, body = {}) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });

let calls;
let signReply;
let putReply;
let patchReply;

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
  calls = [];
  signReply = () => reply(200, SIGNED);
  putReply = () => reply(200);
  patchReply = () => reply(200, {});
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      const body = typeof init.body === "string" ? JSON.parse(init.body) : (init.body ?? null);
      calls.push({ url, method, body });
      if (method === "POST") return signReply();
      if (method === "PUT") return putReply();
      if (method === "PATCH") return patchReply();
      return reply(404, { detail: "unexpected" });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function uploadWith(item, file) {
  const { result } = renderHook(() => useBlankUpload("t1"));
  let outcome;
  await act(async () => {
    outcome = await result.current.upload(item, file);
  });
  return { result, outcome };
}

describe("곡 경로 (song_id 있음)", () => {
  // AC-36
  it("곡이 있는 빈 자리에 올리면 곡 서명 → PUT → 곡 PATCH 순서로 보내야 한다 AC-36", async () => {
    // Arrange
    const file = pngFile();

    // Act
    const { outcome } = await uploadWith(SONG_BLANK, file);

    // Assert
    expect(outcome).toEqual({ ok: true });
    expect(calls.map((call) => [call.method, call.url])).toEqual([
      ["POST", API_PATHS.teamSongFile("t1", "g1")],
      ["PUT", SIGNED.upload_url],
      ["PATCH", API_PATHS.teamSong("t1", "g1")],
    ]);
    expect(calls[0].body).toEqual({ filename: "sheet.png", content_type: "image/png", size: 9 });
    expect(calls[1].body).toBe(file);
    expect(calls[2].body).toEqual({ file_uri: "scores/t1/new.png" });
  });
});

describe("score 경로 (곡이 지워진 빈 자리)", () => {
  // AC-37
  it("song_id 가 null 인 빈 자리에 올리면 그 행의 서명 → PUT → score PATCH 순서로 보내야 한다 AC-37", async () => {
    // Arrange
    const file = pngFile();

    // Act
    const { outcome } = await uploadWith(ORPHAN_BLANK, file);

    // Assert
    expect(outcome).toEqual({ ok: true });
    expect(calls.map((call) => [call.method, call.url])).toEqual([
      ["POST", API_PATHS.teamScoreFile("t1", "s-orphan")],
      ["PUT", SIGNED.upload_url],
      ["PATCH", API_PATHS.teamScore("t1", "s-orphan")],
    ]);
    expect(calls[0].body).toEqual({ filename: "sheet.png", content_type: "image/png", size: 9 });
    expect(calls[1].body).toBe(file);
    expect(calls[2].body).toEqual({ file_uri: "scores/t1/new.png" });
  });
});

describe("올리지 않는 경우", () => {
  // AC-37
  it("빈 자리가 아닌 항목이면 요청 없이 실패해야 한다 AC-37", async () => {
    // Arrange & Act
    const { outcome } = await uploadWith(FILLED, pngFile());

    // Assert
    expect(outcome.ok).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("실패", () => {
  // AC-38
  it("서명 응답이 4xx 면 서버 detail 로 실패하고 PUT·PATCH 를 보내지 않아야 한다 AC-38", async () => {
    // Arrange
    signReply = () => reply(400, { detail: "이미지 파일만 올릴 수 있습니다." });

    // Act
    const { result, outcome } = await uploadWith(SONG_BLANK, pngFile());

    // Assert
    expect(outcome).toEqual({ ok: false, message: "이미지 파일만 올릴 수 있습니다." });
    expect(calls.map((call) => call.method)).toEqual(["POST"]);
    expect(result.current.uploadingId).toBeNull();
  });

  // AC-38
  it("크기 제한을 넘는 파일이면 요청 없이 크기 문구로 실패해야 한다 AC-38", async () => {
    // Arrange
    const file = pngFile();
    Object.defineProperty(file, "size", { value: 20 * 1024 * 1024 + 1 });

    // Act
    const { outcome } = await uploadWith(SONG_BLANK, file);

    // Assert
    expect(outcome).toEqual({ ok: false, message: "파일은 20MB 이하만 올릴 수 있습니다." });
    expect(calls).toEqual([]);
  });

  // score-image-safety AC-11
  it("받지 않는 형식이면 요청 없이 형식 문구로 실패해야 한다", async () => {
    // Arrange
    const file = new File(["%PDF"], "sheet.pdf", { type: "application/pdf" });

    // Act
    const { outcome } = await uploadWith(SONG_BLANK, file);

    // Assert
    expect(outcome).toEqual({ ok: false, message: "JPG, PNG, GIF, WebP만 올릴 수 있습니다." });
    expect(calls).toEqual([]);
  });

  // AC-38
  it("빈 파일이면 요청 없이 빈 파일 문구로 실패해야 한다 AC-38", async () => {
    // Arrange
    const file = new File([], "empty.png", { type: "image/png" });

    // Act
    const { outcome } = await uploadWith(SONG_BLANK, file);

    // Assert
    expect(outcome).toEqual({ ok: false, message: "빈 파일은 올릴 수 없습니다." });
    expect(calls).toEqual([]);
  });

  // AC-38
  it("PUT 이 실패하면 S3 업로드 실패 문구로 실패하고 PATCH 를 보내지 않아야 한다 AC-38", async () => {
    // Arrange
    putReply = () => reply(403);

    // Act
    const { outcome } = await uploadWith(SONG_BLANK, pngFile());

    // Assert
    expect(outcome).toEqual({
      ok: false,
      message: "파일을 올리지 못했습니다. 다시 시도해 주세요.",
    });
    expect(calls.map((call) => call.method)).toEqual(["POST", "PUT"]);
  });

  // AC-38: the PATCH refusing is reported too, not swallowed as a success.
  it("PATCH 가 4xx 면 서버 detail 로 실패해야 한다 AC-38", async () => {
    // Arrange
    patchReply = () => reply(409, { detail: "이미 악보가 있는 곡입니다." });

    // Act
    const { outcome } = await uploadWith(SONG_BLANK, pngFile());

    // Assert
    expect(outcome).toEqual({ ok: false, message: "이미 악보가 있는 곡입니다." });
    expect(calls.map((call) => call.method)).toEqual(["POST", "PUT", "PATCH"]);
  });
});

describe("진행 상태", () => {
  // AC-38
  it("올리는 동안 uploadingId 가 그 행의 score_id 이고 끝나면 null 이어야 한다 AC-38", async () => {
    // Arrange
    let releaseSign;
    signReply = () =>
      new Promise((resolve) => {
        releaseSign = () => resolve({ ok: true, status: 200, json: async () => SIGNED });
      });
    const { result } = renderHook(() => useBlankUpload("t1"));
    expect(result.current.uploadingId).toBeNull();

    // Act
    let pending;
    act(() => {
      pending = result.current.upload(SONG_BLANK, pngFile());
    });

    // Assert — in flight
    await waitFor(() => expect(result.current.uploadingId).toBe("s-blank"));

    // Act — let it finish
    await act(async () => {
      releaseSign();
      await pending;
    });

    // Assert — settled
    expect(result.current.uploadingId).toBeNull();
    expect(calls.map((call) => call.method)).toEqual(["POST", "PUT", "PATCH"]);
  });
});
