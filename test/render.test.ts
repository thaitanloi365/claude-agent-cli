import { describe, expect, test } from "bun:test";
import { shownPath, toolPreview } from "../src/render.ts";

describe("shownPath", () => {
  test("a file under the working folder shows relative, others as given", () => {
    expect(shownPath("/repo/crates/a.rs", "/repo")).toBe("crates/a.rs");
    expect(shownPath("/repo", "/repo")).toBe("/repo");
    expect(shownPath("/other/a.rs", "/repo")).toBe("/other/a.rs");
    expect(shownPath("/repo/..x/a.rs", "/repo")).toBe("..x/a.rs");
  });

  test("a tool line shows its file relative to the process's folder", () => {
    expect(toolPreview({ file_path: `${process.cwd()}/src/render.ts` })).toBe("src/render.ts");
    expect(toolPreview({ command: "ls /repo" })).toBe("ls /repo");
  });
});
