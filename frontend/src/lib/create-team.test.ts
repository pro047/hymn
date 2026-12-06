import { describe, expect, it } from "vitest";

import type { Team } from "../api/teams";
import {
  defaultChoiceFrom,
  initialChurchName,
  manualChurchSchema,
  normalizeChurchName,
  teamDetailsSchema,
  toCreateTeamBody,
  type ChurchChoice,
} from "./create-team";

const TEAM_A: Team = {
  id: "t-a",
  name: "청년부 찬양팀",
  churchId: "c-a",
  churchName: "한빛교회 청년부",
  role: "leader",
};
const TEAM_B: Team = {
  id: "t-b",
  name: "주일 찬양팀",
  churchId: "c-b",
  churchName: "다른교회",
  role: "member",
};

const KAKAO: ChurchChoice = {
  kind: "kakao",
  placeId: "23965497",
  placeUrl: "http://place.map.kakao.com/23965497",
  label: "사랑의교회",
  address: "서울 서초구 반포대로 121",
};
const MANUAL: ChurchChoice = { kind: "manual", name: "한빛교회", address: "서울 강남구" };
const EXISTING: ChurchChoice = { kind: "existing", churchId: "c-a", churchName: "한빛교회 청년부" };

describe("defaultChoiceFrom", () => {
  // AC-35
  it("AC-35 팀이 없으면 null 이어야 한다", () => {
    expect(defaultChoiceFrom([])).toBeNull();
  });

  // AC-35
  it("AC-35 첫 팀(가장 오래된 소속)의 교회를 기존 교회 선택으로 돌려줘야 한다", () => {
    expect(defaultChoiceFrom([TEAM_A, TEAM_B])).toEqual({
      kind: "existing",
      churchId: "c-a",
      churchName: "한빛교회 청년부",
    });
    expect(defaultChoiceFrom([TEAM_B, TEAM_A])).toEqual({
      kind: "existing",
      churchId: "c-b",
      churchName: "다른교회",
    });
  });
});

describe("initialChurchName", () => {
  // AC-35
  it.each([
    ["kakao 는 빈칸", KAKAO, ""],
    ["manual 은 입력한 이름", MANUAL, "한빛교회"],
    ["existing 은 그 팀의 교회 이름", EXISTING, "한빛교회 청년부"],
  ])("AC-35 %s 이어야 한다", (_label, choice, expected) => {
    expect(initialChurchName(choice)).toBe(expected);
  });

  // AC-35
  it("AC-35 kakao 의 장소명은 미리 채우지 않아야 한다", () => {
    expect(initialChurchName(KAKAO)).not.toContain("사랑의교회");
  });
});

describe("toCreateTeamBody", () => {
  // AC-35
  it("AC-35 kakao 는 place_id·place_url 만 보내고 장소명·주소는 본문에 없어야 한다", () => {
    const body = toCreateTeamBody(KAKAO, "우리 교회", "청년부");

    expect(body).toEqual({
      church: {
        kind: "kakao",
        place_id: "23965497",
        place_url: "http://place.map.kakao.com/23965497",
      },
      church_name: "우리 교회",
      team_name: "청년부",
    });
    expect(JSON.stringify(body)).not.toContain("사랑의교회");
    expect(JSON.stringify(body)).not.toContain("반포대로");
  });

  // AC-35
  it("AC-35 manual 은 주소만 church 에 담아야 한다", () => {
    expect(toCreateTeamBody(MANUAL, "한빛교회", "찬양팀")).toEqual({
      church: { kind: "manual", address: "서울 강남구" },
      church_name: "한빛교회",
      team_name: "찬양팀",
    });
  });

  // AC-35
  it("AC-35 existing 은 church_id 만 church 에 담아야 한다", () => {
    expect(toCreateTeamBody(EXISTING, "한빛교회 2부", "2부 찬양팀")).toEqual({
      church: { kind: "existing", church_id: "c-a" },
      church_name: "한빛교회 2부",
      team_name: "2부 찬양팀",
    });
  });
});

describe("normalizeChurchName", () => {
  // AC-35
  it.each([
    ["앞뒤 공백", "  한빛교회  ", "한빛교회"],
    ["NFD", "한빛교회".normalize("NFD"), "한빛교회"],
    ["BOM·zero-width", "﻿한빛​교회⁠", "한빛교회"],
    ["대소문자는 그대로", "Grace Church", "Grace Church"],
  ])("AC-35 %s 를 정리해야 한다", (_label, raw, expected) => {
    expect(normalizeChurchName(raw)).toBe(expected);
  });
});

describe("manualChurchSchema", () => {
  // AC-35
  it("AC-35 이름은 정규화하고 주소는 trim 해서 내야 한다", () => {
    const result = manualChurchSchema.safeParse({
      name: " 한빛​교회 ".normalize("NFD"),
      address: "  서울 강남구  ",
    });

    expect(result.success && result.data).toEqual({ name: "한빛교회", address: "서울 강남구" });
  });

  // AC-35
  it.each([
    ["이름이 공백뿐", { name: "   ", address: "서울" }, "name"],
    ["이름이 256자", { name: "가".repeat(256), address: "서울" }, "name"],
    ["주소가 공백뿐", { name: "한빛교회", address: "   " }, "address"],
    ["주소가 256자", { name: "한빛교회", address: "가".repeat(256) }, "address"],
  ])("AC-35 %s 이면 그 필드 오류여야 한다", (_label, input, field) => {
    const result = manualChurchSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([field]);
  });

  // AC-35
  it("AC-35 255자 이름·주소는 받아야 한다", () => {
    expect(
      manualChurchSchema.safeParse({ name: "가".repeat(255), address: "가".repeat(255) }).success
    ).toBe(true);
  });
});

describe("teamDetailsSchema", () => {
  // AC-35
  it("AC-35 교회 이름은 정규화하고 팀 이름은 trim 해서 내야 한다", () => {
    const result = teamDetailsSchema.safeParse({
      church_name: "﻿ 한빛교회 ",
      team_name: "  청년부  ",
    });

    expect(result.success && result.data).toEqual({ church_name: "한빛교회", team_name: "청년부" });
  });

  // AC-35
  it.each([
    ["교회 이름이 공백뿐", { church_name: " ​ ", team_name: "청년부" }, "church_name"],
    ["팀 이름이 공백뿐", { church_name: "한빛교회", team_name: "   " }, "team_name"],
    ["팀 이름이 256자", { church_name: "한빛교회", team_name: "가".repeat(256) }, "team_name"],
  ])("AC-35 %s 이면 그 필드 오류여야 한다", (_label, input, field) => {
    const result = teamDetailsSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([field]);
  });
});
