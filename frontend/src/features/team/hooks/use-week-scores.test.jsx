/** @vitest-environment jsdom */

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useWeekScores } from "./use-week-scores";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("연결에 실패하면 loading 에 멈추지 않고 error 와 네트워크 문구여야 한다", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
  );

  const { result } = renderHook(() => useWeekScores("t1", "2026-12-27"));

  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.error).toBe("네트워크 연결을 확인한 뒤 다시 시도해 주세요.");
});
