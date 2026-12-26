/** @vitest-environment jsdom */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useOpeningDay } from "./use-opening-day";

const MINUTE = 60 * 1000;
const TEAM = { nextContiDate: "2026-12-30" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 30, 23, 59)); // Wednesday
});

afterEach(() => vi.useRealTimers());

it("FR-5 켜 둔 채 자정이 지나 받아 둔 날이 지났으면 다가오는 주일로 돌아가야 한다", () => {
  const { result, unmount } = renderHook(() => useOpeningDay());
  expect(result.current(TEAM)).toBe("2026-12-30");

  act(() => vi.advanceTimersByTime(2 * MINUTE));

  expect(result.current(TEAM)).toBe("2027-01-03");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("모르는 팀이면 다가오는 주일이어야 한다", () => {
  const { result } = renderHook(() => useOpeningDay());
  expect(result.current(null)).toBe("2027-01-03");
});
