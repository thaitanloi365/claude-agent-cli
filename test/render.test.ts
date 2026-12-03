import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { diffRows, HUNK_BREAK, patchOf, shownPath, toolPreview } from "../src/render.ts";

describe("diffRows", () => {
  test("draws a patch as Claude Code does: new line numbers as wide as the biggest, coloured rows as wide as asked, ... between hunks", () => {
    const hunks = [
      { oldStart: 5, oldLines: 3, newStart: 5, newLines: 4, lines: [" l5", "-l6", "+L6", "+new", " l7"] },
      { oldStart: 9, oldLines: 2, newStart: 10, newLines: 2, lines: [" l9", "-l10", "+L10", "\\ No newline at end of file"] },
    ];
    const { lines, added, removed } = diffRows(hunks, 12);
    expect([added, removed]).toEqual([3, 2]);
    expect(lines.map(stripVTControlCharacters)).toEqual(["  5  l5", "  6 -l6     ", "  6 +L6     ", "  7 +new    ", "  8  l7", "...", " 10  l9", " 10 -l10    ", " 11 +L10    "]);
    expect(lines[5]).toBe(HUNK_BREAK);
  });

  test("an edit's snippets become hunks numbered from where they sit in the file", () => {
    expect(patchOf("a\nb\n", "a\nB\n", 7)).toMatchObject([{ oldStart: 7, newStart: 7, lines: [" a", "-b", "+B"] }]);
  });
});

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
