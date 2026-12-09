import { describe, expect, it } from "vitest";

import {
  MAX_UPLOAD_BYTES,
  UPLOAD_EMPTY_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE,
  uploadSizeError,
} from "./upload-size";

// AC-8: the same cap as backend utils/s3.py MAX_OBJECT_BYTES, checked before any request.
describe("uploadSizeError", () => {
  it("상한은 20MB(20 * 1024 * 1024 바이트)여야 한다 AC-8", () => {
    expect(MAX_UPLOAD_BYTES).toBe(20 * 1024 * 1024);
  });

  it("문구 상수는 서버와 같은 한국어여야 한다 AC-8", () => {
    expect(UPLOAD_TOO_LARGE_MESSAGE).toBe("파일은 20MB 이하만 올릴 수 있습니다.");
    expect(UPLOAD_EMPTY_MESSAGE).toBe("빈 파일은 올릴 수 없습니다.");
  });

  it.each([
    [1, null],
    [137 * 1024, null],
    [20 * 1024 * 1024, null],
  ])("크기 %d 는 보내도 되므로 null 이어야 한다 AC-8", (size, expected) => {
    expect(uploadSizeError(size)).toBe(expected);
  });

  it("상한보다 1바이트 크면 크기 초과 문구여야 한다 AC-8", () => {
    expect(uploadSizeError(20 * 1024 * 1024 + 1)).toBe("파일은 20MB 이하만 올릴 수 있습니다.");
  });

  it.each([0, -1])("크기 %d 는 빈 파일 문구여야 한다 AC-8", (size) => {
    expect(uploadSizeError(size)).toBe("빈 파일은 올릴 수 없습니다.");
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "유한한 숫자가 아닌 %s 는 null 이 아니어야 한다",
    (size) => {
      expect(uploadSizeError(size)).not.toBeNull();
    }
  );
});
