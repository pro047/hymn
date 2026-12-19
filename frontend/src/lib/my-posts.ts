import type { BoardListItem } from "../api/board";
import type { ApiError } from "./api-error";

export type MyPostsState =
  | { status: "loading" }
  | { status: "failed"; error: ApiError }
  | { status: "ready"; posts: BoardListItem[] };
export type AccountTab = "account" | "posts";

// null rather than 0 until the list is known: 0 would claim there is nothing.
export function postsCountOf(state: MyPostsState): number | null {
  return state.status === "ready" ? state.posts.length : null;
}

export function withoutPost(posts: BoardListItem[], postId: string): BoardListItem[] {
  return posts.filter((post) => post.id !== postId);
}

// The server answers 404 for a post already removed or hidden, so the row is
// stale rather than the removal failed.
export function isGoneOnServer(error: ApiError): boolean {
  return error.status === 404;
}

export function goneNotice(title: string): string {
  return `‘${title}’ 글은 이미 게시판에 없습니다.`;
}

export function removeConfirmText(title: string): string {
  return `‘${title}’을 게시판에서 삭제합니다.`;
}

export function tabFromSearch(params: URLSearchParams): AccountTab {
  return params.get("tab") === "posts" ? "posts" : "account";
}
