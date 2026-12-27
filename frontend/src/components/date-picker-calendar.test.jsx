/** @vitest-environment jsdom */

/**
 * The date picker with the real popover and calendar (DatePicker.test.jsx stubs
 * both): what it reads in Korean, that a pick closes it, and that the chosen
 * day and today are drawn apart. The colours themselves are looked at on screen.
 */
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import DatePicker from "./DatePicker";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 28, 12) });
  // The popover measures itself, which jsdom cannot.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Picker({ onChange, initial }) {
  const [value, setValue] = useState(initial);
  const handleChange = (date) => {
    onChange(date);
    setValue(date);
  };
  return <DatePicker value={value} onChange={handleChange} />;
}

function openPicker(initial = new Date(2026, 11, 30)) {
  const onChange = vi.fn();
  render(<Picker onChange={onChange} initial={initial} />);
  fireEvent.click(screen.getByRole("button"));
  return onChange;
}

const dayButton = (name) => screen.getByRole("button", { name });
const cellClass = (name) => dayButton(name).closest("td").className;

it("날짜 · 달 제목 · 요일이 한국어여야 한다", () => {
  openPicker();

  expect(screen.getByText("2026년 12월 30일(수)")).toBeTruthy();
  expect(screen.getByText("2026년 12월")).toBeTruthy();
  const heads = [...document.querySelectorAll("thead th")].map((head) => head.textContent);
  expect(heads).toEqual(["일", "월", "화", "수", "목", "금", "토"]);
  expect(
    screen.getByRole("button", { name: "다음 달로 이동" }).querySelector(".lucide")
  ).toBeTruthy();
});

it("날짜를 고르면 그 날이 되고 달력이 닫혀야 한다", () => {
  const onChange = openPicker();

  fireEvent.click(dayButton(/12월 31일/));

  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("grid")).toBeNull();
  expect(screen.getByRole("button", { name: "2026년 12월 31일(목)" })).toBeTruthy();
});

it("이미 고른 날을 다시 눌러도 값이 비지 않아야 한다", () => {
  const onChange = openPicker();

  fireEvent.click(dayButton(/12월 30일.*선택됨/));

  expect(onChange.mock.calls.flat()).not.toContain(undefined);
  expect(screen.getByRole("button", { name: "2026년 12월 30일(수)" })).toBeTruthy();
  expect(screen.queryByRole("grid")).toBeNull();
});

it("고른 날과 오늘과 다른 날이 서로 다르게 그려져야 한다", () => {
  openPicker();

  const classes = [/12월 30일.*선택됨/, /오늘, .*12월 28일/, /12월 29일/].map(cellClass);
  expect(new Set(classes).size).toBe(3);
});
