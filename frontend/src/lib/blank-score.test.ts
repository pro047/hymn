import { describe, expect, it } from "vitest";

import { blankUploadTarget, isBlankSlot } from "./blank-score";

// AC-25: a blank slot is a row with no sheet at all — download_url, file_url and
// file_uri all null or absent. Any one of them present means there is a sheet to
// draw, which is what the existing picker fixture (file_url: null with a signed
// download_url) relies on.
describe("isBlankSlot", () => {
  it.each([
    ["세 값이 모두 null", { download_url: null, file_url: null, file_uri: null }],
    ["세 키가 모두 없음", {}],
    ["null 과 없는 키가 섞임", { download_url: null, file_url: null }],
  ])("%s 이면 true 여야 한다 AC-25", (_label, row) => {
    expect(isBlankSlot(row)).toBe(true);
  });

  it.each([
    [
      "download_url 만 있음",
      { download_url: "https://s3.example.com/a.png?sig=1", file_url: null, file_uri: null },
    ],
    ["file_url 만 있음", { download_url: null, file_url: "https://files.example.com/a.png" }],
    ["file_uri 만 있음", { download_url: null, file_url: null, file_uri: "scores/t1/a.png" }],
  ])("%s 이면 false 여야 한다 AC-25", (_label, row) => {
    expect(isBlankSlot(row)).toBe(false);
  });

  // AC-25: saved-score-picker.test.jsx's fixture — file_url null, a signed
  // download_url, no file_uri key. Calling it blank would hide a real sheet.
  it("기존 픽스처(file_url null + download_url 있음 + file_uri 없음)는 false 여야 한다 AC-25", () => {
    expect(
      isBlankSlot({
        download_url: "https://example.test/a.png",
        file_url: null,
      })
    ).toBe(false);
  });
});

// AC-37: [결정] 1 was answered yes, so a blank row whose song was deleted
// (song_id null) is still uploadable — through the week's score routes.
describe("blankUploadTarget", () => {
  it("is_blank 가 false 면 null 이어야 한다 AC-37", () => {
    expect(blankUploadTarget({ score_id: "s1", song_id: "g1", is_blank: false })).toBeNull();
  });

  it("is_blank 키가 없으면 null 이어야 한다 AC-37", () => {
    expect(blankUploadTarget({ score_id: "s1", song_id: "g1" })).toBeNull();
  });

  it("빈 자리이고 song_id 가 있으면 곡 경로여야 한다 AC-37", () => {
    expect(blankUploadTarget({ score_id: "s1", song_id: "g1", is_blank: true })).toEqual({
      kind: "song",
      songId: "g1",
    });
  });

  it("빈 자리이고 song_id 가 null 이면 그 행의 score 경로여야 한다 AC-37", () => {
    expect(blankUploadTarget({ score_id: "s1", song_id: null, is_blank: true })).toEqual({
      kind: "score",
      scoreId: "s1",
    });
  });

  it("빈 자리이고 song_id 키가 없으면 그 행의 score 경로여야 한다 AC-37", () => {
    expect(blankUploadTarget({ score_id: "s2", is_blank: true })).toEqual({
      kind: "score",
      scoreId: "s2",
    });
  });
});
