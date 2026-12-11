/** @vitest-environment jsdom */

/**
 * Pins what the editor's save sends to the signing route (M5 5.7b).
 *
 * The presigned PUT is signed over Content-Length, so the size asked for and
 * the bytes PUT must be the same blob's. The size check runs before any
 * request: a refused save must not mint a key it never uses.
 */

import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { uploadSizeError } from "../../../lib/upload-size";
import { dataUrlToBlob, useScoreEdit } from "./use-score-edit";

vi.mock("../../../api/client", () => ({ apiFetch: vi.fn() }));
vi.mock("../../../lib/upload-size", () => ({ uploadSizeError: vi.fn(() => null) }));

const TOO_LARGE_MESSAGE = "파일은 20MB 이하만 올릴 수 있습니다.";
const SIGNED = { upload_url: "https://s3.example.com/put?sig=1", s3_key: "scores/t1/edited.png" };
// 1x1 transparent PNG: 68 bytes once decoded.
const DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const DOC = { version: 1, strokes: [] };

const ok = (body) => ({ ok: true, json: async () => body });

const signingCalls = () =>
  apiFetch.mock.calls.filter(([url]) => url === API_PATHS.teamScoreEditedFile("t1", "s1"));

beforeEach(() => {
  apiFetch.mockReset();
  uploadSizeError.mockReset();
  uploadSizeError.mockReturnValue(null);
  apiFetch.mockImplementation(async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (url === API_PATHS.teamScoreEditedFile("t1", "s1") && method === "POST") return ok(SIGNED);
    if (url === API_PATHS.teamScoreEdit("t1", "s1") && method === "GET") {
      return ok({
        source_image_url: "https://s3.example.com/src.png",
        edit_doc: null,
        edited_file_uri: null,
      });
    }
    return ok({});
  });
  globalThis.fetch = vi.fn(async () => ({ ok: true }));
});

async function mountedHook() {
  const { result } = renderHook(() => useScoreEdit("t1", "s1"));
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  await waitFor(() => expect(result.current.sourceImageUrl).not.toBeNull());
  return result;
}

// AC-11
it("저장하면 업로드 주소 요청 본문이 JSON {size} 이고 그 값이 PUT 한 blob 크기와 같아야 한다 AC-11", async () => {
  // Arrange
  const result = await mountedHook();
  const expectedSize = dataUrlToBlob(DATA_URL).size;

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.save({ dataUrl: DATA_URL, doc: DOC });
  });

  // Assert
  expect(outcome).toEqual({ ok: true });
  expect(expectedSize).toBe(68);
  const signing = signingCalls();
  expect(signing).toHaveLength(1);
  const [, options] = signing[0];
  expect(options.method).toBe("POST");
  expect(options.headers?.["Content-Type"]).toBe("application/json");
  expect(JSON.parse(options.body)).toEqual({ size: expectedSize });
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  const [putUrl, putOptions] = globalThis.fetch.mock.calls[0];
  expect(putUrl).toBe(SIGNED.upload_url);
  expect(putOptions.method).toBe("PUT");
  expect(putOptions.body.size).toBe(expectedSize);
});

// AC-11: the size is checked on the very blob that is PUT, before signing.
it("저장하면 크기 검사를 PUT 할 blob 의 크기로 한 번 불러야 한다 AC-11", async () => {
  // Arrange
  const result = await mountedHook();

  // Act
  await act(async () => {
    await result.current.save({ dataUrl: DATA_URL, doc: DOC });
  });

  // Assert
  expect(uploadSizeError.mock.calls).toEqual([[dataUrlToBlob(DATA_URL).size]]);
});

// AC-12
it("크기 검사가 문구를 주면 요청 없이 그 문구로 실패하고 error 에도 올려야 한다 AC-12", async () => {
  // Arrange
  const result = await mountedHook();
  uploadSizeError.mockReturnValue(TOO_LARGE_MESSAGE);
  apiFetch.mockClear();

  // Act
  let outcome;
  await act(async () => {
    outcome = await result.current.save({ dataUrl: DATA_URL, doc: DOC });
  });

  // Assert
  expect(outcome).toEqual({ ok: false, message: TOO_LARGE_MESSAGE });
  await waitFor(() => expect(result.current.error).toBe(TOO_LARGE_MESSAGE));
  expect(result.current.isSaving).toBe(false);
  expect(apiFetch).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(uploadSizeError).toHaveBeenCalledWith(dataUrlToBlob(DATA_URL).size);
});
