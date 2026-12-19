import { describe, expect, it } from "vitest";

import type { BoardListItem } from "../api/board";
import { toFormError, type ApiError } from "./api-error";
import {
  goneNotice,
  isGoneOnServer,
  postsCountOf,
  removeConfirmText,
  tabFromSearch,
  withoutPost,
} from "./my-posts";

const post = (id: string, worshipDate = "2026-12-20"): BoardListItem => ({
  id,
  title: `글 ${id}`,
  worshipDate,
  season: null,
  authorNickname: "찬양",
  songCount: 3,
  firstSongTitles: ["a", "b", "c"],
  isMine: true,
});

const errorWithStatus = (status: number): ApiError => ({
  status,
  formError: "오류",
  fieldErrors: {},
});

describe("postsCountOf", () => {
  // AC-123 — no number while loading or after a failure, not 0.
  it("AC-123 loading 이면 null 이어야 한다", () => {
    expect(postsCountOf({ status: "loading" })).toBeNull();
  });

  // AC-123
  it("AC-123 failed 면 null 이어야 한다", () => {
    expect(postsCountOf({ status: "failed", error: toFormError("x") })).toBeNull();
  });

  // AC-123
  it("AC-123 ready 면 글 개수여야 한다", () => {
    expect(postsCountOf({ status: "ready", posts: [post("a"), post("b"), post("c")] })).toBe(3);
    expect(postsCountOf({ status: "ready", posts: [] })).toBe(0);
  });
});

describe("withoutPost", () => {
  // AC-123
  it("AC-123 그 id 만 빼고 나머지 순서를 유지해야 한다", () => {
    const posts = [post("a", "2026-12-20"), post("b", "2026-04-05"), post("c", "2026-11-01")];

    const next = withoutPost(posts, "b");

    expect(next.map((item) => item.id)).toEqual(["a", "c"]);
    // The input is not mutated: React state holds it.
    expect(posts.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  // AC-123
  it("AC-123 없는 id 면 같은 내용이어야 한다", () => {
    const posts = [post("a"), post("b")];

    expect(withoutPost(posts, "zzz")).toEqual(posts);
  });

  // AC-123 — the last one out leaves an empty list.
  it("AC-123 하나뿐인 글을 빼면 빈 배열이어야 한다", () => {
    expect(withoutPost([post("a")], "a")).toEqual([]);
  });
});

describe("isGoneOnServer", () => {
  // AC-123
  it("AC-123 status 404 면 true 여야 한다", () => {
    expect(isGoneOnServer(errorWithStatus(404))).toBe(true);
  });

  // AC-123
  it.each([0, 401, 403, 409, 500])("AC-123 status %s 면 false 여야 한다", (status) => {
    expect(isGoneOnServer(errorWithStatus(status))).toBe(false);
  });
});

describe("문구", () => {
  // AC-123 · AC-131 — the 404 notice keeps its wording.
  it("AC-123 goneNotice 는 제목을 ‘’ 로 감싼 안내여야 한다", () => {
    expect(goneNotice("대림절 셋째 주일")).toBe("‘대림절 셋째 주일’ 글은 이미 게시판에 없습니다.");
  });

  // AC-123 · AC-128
  it("AC-123 removeConfirmText 는 제목을 ‘’ 로 감싼 확인 문구여야 한다", () => {
    expect(removeConfirmText("대림절 셋째 주일")).toBe(
      "‘대림절 셋째 주일’을 게시판에서 삭제합니다."
    );
  });
});

describe("tabFromSearch", () => {
  // AC-123
  it("AC-123 tab=posts 면 posts 여야 한다", () => {
    expect(tabFromSearch(new URLSearchParams("tab=posts"))).toBe("posts");
    expect(tabFromSearch(new URLSearchParams("from=board&tab=posts"))).toBe("posts");
  });

  // AC-123
  it.each(["", "tab=account", "tab=xyz", "tab=POSTS", "tab=", "tabs=posts"])(
    "AC-123 '%s' 면 account 여야 한다",
    (search) => {
      expect(tabFromSearch(new URLSearchParams(search))).toBe("account");
    }
  );
});
