import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import chalk from "chalk";
import { codeLanguage, diffRows, highlightLine, HUNK_BREAK, patchOf, previewRows, shownPath, toolPreview } from "../src/render.ts";
import { setTheme } from "../src/ui/theme.ts";

describe("highlightLine", () => {
  test("colours code as Claude Code's dark theme does, declarations apart from other keywords", () => {
    const level = chalk.level;
    chalk.level = 3; // tests have no terminal, so no colours otherwise
    try {
      const line = highlightLine('export const x = "a"; // hi', "ts");
      expect(stripVTControlCharacters(line)).toBe('export const x = "a"; // hi');
      expect(line).toContain("\x1b[38;2;249;38;114mexport"); // a keyword
      expect(line).toContain("\x1b[38;2;102;217;239mconst"); // a declaration
      expect(line).toContain('\x1b[38;2;230;219;116m"a"'); // a string
      expect(line).toContain("\x1b[38;2;117;113;94m// hi"); // a comment
      expect(line).toContain("const\x1b[39m x = "); // the rest keeps the terminal's colour
    } finally {
      chalk.level = level;
    }
  });

  test("the light theme has Claude Code's light colours for code and diff rows", () => {
    const level = chalk.level;
    chalk.level = 3;
    setTheme("light");
    try {
      const line = highlightLine('export class Box { name = "a"; } // hi', "ts");
      expect(line).toContain("\x1b[38;2;167;29;93mexport"); // a keyword
      expect(line).toContain("\x1b[38;2;167;29;93mclass"); // declarations too, unlike dark
      expect(line).toContain("\x1b[38;2;24;54;145m\"a\""); // a string
      expect(line).toContain("\x1b[38;2;150;152;150m// hi"); // a comment
      expect(line).not.toContain("Box\x1b"); // a class name stays plain, where dark colours it as a title
      const hunk = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-let sum = 0;", "+let sum = 10;"] }];
      const [minus, plus] = diffRows(hunk, 30, "ts").lines as [string, string];
      expect(minus).toContain("\x1b[48;2;255;220;220m\x1b[38;2;207;34;46m 1 -");
      expect(minus).toContain("\x1b[38;2;51;51;51mlet sum = "); // a removed line in the light theme's dark grey
      expect(minus).toContain("\x1b[48;2;255;199;199m\x1b[38;2;51;51;51m0"); // the changed word
      expect(plus).toContain("\x1b[48;2;220;255;220m\x1b[38;2;36;138;61m 1 +");
      expect(plus).toContain("\x1b[48;2;178;255;178m\x1b[38;2;0;134;179m10");
      chalk.level = 2; // no special 256 picks in light: the green row converts as any colour does
      expect(diffRows(hunk, 30, "ts").lines[1]).toContain("\x1b[48;5;194m");
    } finally {
      setTheme("dark");
      chalk.level = level;
    }
  });

  test("the colour-blind themes draw added rows blue, as Claude Code's do; removed rows stay red", () => {
    const level = chalk.level;
    const hunk = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-let sum = 0;", "+let sum = 10;"] }];
    try {
      chalk.level = 3;
      setTheme("dark-daltonized");
      let [minus, plus] = diffRows(hunk, 30, "ts").lines as [string, string];
      expect(minus).toContain("\x1b[48;2;61;1;0m");
      expect(plus).toContain("\x1b[48;2;0;27;41m\x1b[38;2;81;160;200m 1 +");
      expect(plus).toContain("\x1b[48;2;0;48;71m");
      chalk.level = 2;
      plus = diffRows(hunk, 30, "ts").lines[1]!;
      expect(plus).toContain("\x1b[48;5;17m"); // Claude Code's own 256 picks
      expect(plus).toContain("\x1b[48;5;24m\x1b[38;5;183m10"); // and the lighter code on them, as dark's
      chalk.level = 3;
      setTheme("light-daltonized");
      [minus, plus] = diffRows(hunk, 30, "ts").lines as [string, string];
      expect(minus).toContain("\x1b[48;2;255;220;220m");
      expect(plus).toContain("\x1b[48;2;219;237;255m\x1b[38;2;36;87;138m 1 +");
      expect(plus).toContain("\x1b[48;2;179;217;255m\x1b[38;2;0;134;179m10");
    } finally {
      setTheme("dark");
      chalk.level = level;
    }
  });

  test("the ANSI-only themes use the terminal's own 16 colours, as Claude Code's do: no row colour, a dim removed line", () => {
    const level = chalk.level;
    const hunk = [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [" // sum", "-let sum = 0;", "+let sum = 10;"] }];
    try {
      chalk.level = 3; // 16-colour codes even where the terminal has 24-bit colour
      setTheme("dark-ansi");
      const [context, minus, plus] = diffRows(hunk, 30, "ts").lines as [string, string, string];
      expect([context, minus, plus].join("")).not.toMatch(/\x1b\[(4[0-9]|10[0-7]|48;)/); // no backgrounds at all
      expect(context).toContain("\x1b[90m// sum"); // a comment in the terminal's grey
      expect(context.startsWith("\x1b[37m\x1b[2m 1 ")).toBe(true); // the line number white, then dim
      expect(previewRows("/r/a.ts", "x = 1;\n", 30).rows[0]!.startsWith("\x1b[37m\x1b[2m 1 ")).toBe(true); // a preview's too
      expect(minus).toContain("\x1b[91m 2 -"); // the sign in bright red
      expect(minus).toContain("\x1b[2m\x1b[37mlet sum = "); // the line dim, in white
      expect(plus).toContain("\x1b[92m 2 +"); // bright green
      expect(plus).toContain("\x1b[96mlet"); // a declaration in bright cyan
      expect(plus).toContain("\x1b[94m10"); // a number in bright blue
      expect(highlightLine("x = 1;", "ts")).toContain("\x1b[37mx "); // plain code in white, in previews too
      setTheme("light-ansi");
      expect(highlightLine("x = 1;", "ts")).toContain("\x1b[30mx "); // and in black on a light terminal
      expect(diffRows(hunk, 30, "ts").lines[0]!.startsWith("\x1b[30m\x1b[2m 1 ")).toBe(true);
      setTheme("dark");
      expect(diffRows(hunk, 30, "ts").lines[0]!.startsWith("\x1b[2m 1 ")).toBe(true); // other themes: only dim, as their text colour is the default
    } finally {
      setTheme("dark");
      chalk.level = level;
    }
  });

  test("a file's language comes from its name, its extension, then its first line; plain text has none", () => {
    const picks = [["/r/Dockerfile"], ["/r/CMakeLists.txt"], ["/r/a.TS"], ["/r/run", "#!/usr/bin/env python3\n"], ["/r/a.txt"], ["/r/notes", "hello"]] as const;
    expect(picks.map(([path, content]) => codeLanguage(path, content))).toEqual(["dockerfile", "cmake", "ts", "python", null, null]);
  });
});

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
    expect([...lines, ...diffRows(hunks, 12, "ts").lines].join("")).not.toContain("\x1b["); // colour off: none, code colours included
  });

  test("colours rows as Claude Code does: code colours on context and added lines, changed words brighter when lines are alike", () => {
    const level = chalk.level;
    chalk.level = 3; // tests have no terminal, so no colours otherwise
    try {
      const hunk = (lines: string[]) => [{ oldStart: 1, oldLines: 4, newStart: 1, newLines: 4, lines }];
      const [context, minus, plus] = diffRows(hunk([" // sum helpers", "-  let sum = 0;", "+  let sum = 10; // start", "   return sum;"]), 40, "ts").lines as [string, string, string];
      expect(context).toContain("\x1b[38;2;117;113;94m// sum helpers"); // a comment, as in a Write's preview
      expect(minus).toContain("\x1b[48;2;61;1;0m"); // the red row
      expect(minus).toContain("\x1b[38;2;248;248;242m  let sum = "); // a removed line stays plain
      expect(minus).toContain("\x1b[48;2;92;2;0m\x1b[38;2;248;248;242m0"); // its changed word, brighter
      expect(plus).toContain("\x1b[38;2;102;217;239mlet"); // an added line has its code's colours
      expect(plus).toContain("\x1b[48;2;4;71;0m\x1b[38;2;190;132;255m10"); // and its changed words brighter
      expect(plus).toContain("\x1b[48;2;4;71;0m\x1b[38;2;117;113;94m// start");
      expect(stripVTControlCharacters(plus)).toBe(" 2 +  let sum = 10; // start".padEnd(40));
      const unlike = diffRows(hunk(["-a = 1", "+completely = different(stuff)"]), 40, "ts").lines.join("");
      expect(unlike).not.toContain("\x1b[48;2;92;2;0m"); // over 40% changed: no words picked out
      expect(unlike).not.toContain("\x1b[48;2;4;71;0m");
    } finally {
      chalk.level = level;
    }
  });

  test.each([2, 1] as const)("short of 24-bit colour (chalk level %d) it writes Claude Code's 256 codes: its conversion, an added row on 22 and 28", (terminal) => {
    const level = chalk.level;
    chalk.level = terminal; // a 16-colour terminal gets them too, as from Claude Code
    try {
      const hunk = [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [" export const a = 1; // x", "-  let sum = 0;", "+  let sum = 10; // start"] }];
      const [context, minus, plus] = diffRows(hunk, 40, "ts").lines as [string, string, string];
      // The codes Claude Code wrote for these in tmux, where chalk's rounding would give 204, 117 and others.
      expect(context).toContain("\x1b[38;5;197mexport");
      expect(context).toContain("\x1b[38;5;81mconst");
      expect(context).toContain("\x1b[38;5;242m// x");
      expect(minus).toContain("\x1b[48;5;52m\x1b[38;5;167m 2 -");
      expect(minus).toContain("\x1b[38;5;231m  let sum = ");
      expect(plus).toContain("\x1b[48;5;22m\x1b[38;5;77m 2 +");
      expect(plus).toContain("\x1b[38;5;81mlet"); // a declaration keeps its colour
      expect(plus).toContain("\x1b[48;5;28m\x1b[38;5;183m10"); // a changed word on 28, a number lighter
      expect(plus).toContain("\x1b[48;5;28m\x1b[38;5;250m// start"); // and a comment lighter
      expect(highlightLine("const a = 1;", "ts")).toContain("\x1b[38;5;81mconst"); // previews convert the same way
    } finally {
      chalk.level = level;
    }
  });

  test("a line too long for its row wraps at the last column, as Claude Code does: mid-word, the sign again, no number", () => {
    const long = 'export const message = "a much longer message that will need to wrap across several rows of the diff view here";';
    const hunk = [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [` ${long.slice(0, 50)}`, `+${long}`] }];
    expect(diffRows(hunk, 48).lines.map(stripVTControlCharacters)).toEqual([
      ' 1  export const message = "a much longer messag',
      "    e that",
      ' 2 +export const message = "a much longer messag',
      "   +e that will need to wrap across several rows",
      '   + of the diff view here";                    ',
    ]);
  });

  test("a Write's preview wraps as Claude Code's does, in 10 rows, so a long line leaves room for fewer lines", () => {
    const long = 'export const message = "a much longer message that will need to wrap across several rows of the preview here";';
    const content = ["// a", long, ...Array.from({ length: 10 }, (_, i) => `export const c${i + 3} = ${i + 3};`)].join("\n") + "\n";
    const { rows, total, hidden, hiddenChars } = previewRows("/tmp/a.txt", content, 48);
    // Claude Code's own rows for this file in a 60-column terminal.
    expect(rows.map(stripVTControlCharacters)).toEqual([
      "  1 // a",
      '  2 export const message = "a much longer messag',
      "    e that will need to wrap across several rows",
      '     of the preview here";',
      ...[3, 4, 5, 6, 7, 8].map((n) => `  ${n} export const c${n} = ${n};`),
    ]);
    expect([total, hidden, hiddenChars]).toEqual([12, 4, 0]);
    const cut = previewRows("/tmp/b.txt", "x".repeat(5000), 48); // one line longer than 10 rows: cut, its unseen part counted
    expect([cut.rows.length, cut.hidden, Math.round(cut.hiddenChars / 1000)]).toEqual([10, 1, 5]);
  });

  test("a leading tab shows as 2 spaces and a later one reaches the next 8-column stop, as in Claude Code", () => {
    const hunk = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [" \tx\ty", "+a\tb\tc"] }];
    expect(diffRows(hunk, 30, "makefile").lines.map(stripVTControlCharacters)).toEqual([" 1    x     y", " 2 +a       b       c         "]);
    expect(previewRows("/r/Makefile", "all:\tdeps\n\tmake it\n", 30).rows.map(stripVTControlCharacters)).toEqual([" 1 all:    deps", " 2   make it"]);
    const level = chalk.level;
    chalk.level = 3; // colour codes in the line must not count as columns
    try {
      expect(stripVTControlCharacters(diffRows(hunk, 30, "ts").lines[1]!)).toBe(" 2 +a       b       c         ");
    } finally {
      chalk.level = level;
    }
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
