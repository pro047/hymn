import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

import { describe, expect, it } from "vitest";

import { UPLOAD_ACCEPT } from "./upload-type";

describe("파일 선택 칸", () => {
  // AC-10: reads the sources, so a seventh input cannot be added without it.
  it("여섯 곳 모두 받는 형식 목록을 써야 한다", () => {
    const root = join(process.cwd(), "src");
    const inputs = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.(jsx|tsx)$/.test(path) && !path.includes(".test."))
      .flatMap((path) =>
        [...readFileSync(join(root, path), "utf8").matchAll(/<(?:input|Input)\b[\s\S]*?\/>/g)].map(
          ([tag]) => tag
        )
      )
      .filter((tag) => tag.includes('type="file"'));

    expect(inputs).toHaveLength(6);
    expect(inputs.filter((tag) => !tag.includes("accept={UPLOAD_ACCEPT}"))).toEqual([]);
  });

  it("목록은 받는 형식뿐이어야 한다", () => {
    expect(UPLOAD_ACCEPT).toBe(
      "image/jpeg,image/png,image/gif,image/webp,.jpg,.jpeg,.jfif,.png,.gif,.webp"
    );
  });
});
