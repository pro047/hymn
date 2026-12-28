import { describe, expect, it } from "vitest";

import { UPLOAD_TYPE_MESSAGE, uploadTypeError } from "./upload-type";

const MESSAGE = "JPG, PNG, GIF, WebP만 올릴 수 있습니다.";

describe("uploadTypeError", () => {
  it.each([
    ["a.jpg", "image/jpeg"],
    ["a.JPEG", "image/jpeg"],
    ["a.jfif", "image/pjpeg"],
    ["a.png", ""],
    ["a.png", "application/octet-stream"],
    ["a.gif", "image/gif"],
    ["a.b.webp", "IMAGE/WEBP"],
    ["악보", "image/png"],
    ["악보.", "image/png"],
    [".png", "image/gif"],
  ])("이름 '%s' · 형식 '%s' 이면 통과해야 한다", (name, type) => {
    expect(uploadTypeError({ name, type })).toBeNull();
  });

  it.each([
    ["IMG_1.HEIC", "image/heic"],
    ["a.heic", "image/jpeg"],
    ["a.svg", ""],
    ["a.png", "image/svg+xml"],
    ["a.jpg", "application/pdf"],
    ["a.png.exe", "image/png"],
    ["악보", "image/heic"],
    ["악보", "application/octet-stream"],
    ["악보", ""],
    ["", ""],
  ])("이름 '%s' · 형식 '%s' 이면 문구를 돌려줘야 한다", (name, type) => {
    expect(uploadTypeError({ name, type })).toBe(MESSAGE);
  });

  it("문구는 서버와 같아야 한다", () => {
    expect(UPLOAD_TYPE_MESSAGE).toBe(MESSAGE);
  });
});
