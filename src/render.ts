/** Text renderers shared by the Ink UI and the plain subcommands: markdown, panels, tables, tool lines, diffs. */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, extname, isAbsolute, relative, sep } from "node:path";
import chalk, { Chalk, type ChalkInstance } from "chalk";
import Table from "cli-table3";
import { diffArrays, structuredPatch } from "diff";
import type { HLJSApi } from "highlight.js";
import { Marked } from "marked";
import { markedTerminal } from "marked-terminal";
import stringWidth from "string-width";
import wrapAnsi from "wrap-ansi";
import { theme } from "./ui/theme.ts";

export const CLAUDE_ORANGE = "#d77757";

const markdownRenderers = new Map<string, Marked>();

/** Markdown as ANSI text for a terminal this wide; code blocks get syntax colours. */
export function markdown(text: string, width = process.stdout.columns || 80): string {
  const key = `${width} ${theme.permission}`; // a theme change mid-session needs a renderer with its colour
  let marked = markdownRenderers.get(key);
  if (!marked) {
    marked = new Marked().use(
      markedTerminal(
        {
          width,
          reflowText: false,
          showSectionPrefix: false,
          emoji: false,
          tab: 2,
          heading: chalk.bold,
          firstHeading: chalk.bold.underline,
          code: chalk.reset,
          codespan: colorOf(theme.permission),
          link: chalk.blue,
          href: chalk.blue.underline,
        } as any,
        {},
      ) as any,
    );
    markdownRenderers.set(key, marked);
  }
  return (marked.parse(text, { async: false }) as string).replace(/\n+$/, "");
}

/** The last `rows` lines of text once wrapped to `width`, so a long streaming reply keeps its tail on screen. */
export function tail(text: string, width: number, rows: number): string {
  const lines = wrapAnsi(text, Math.max(1, width), { hard: true, trim: false }).split("\n");
  return lines.slice(-Math.max(1, rows)).join("\n");
}

/** "Dec 02 13:41" in local time, as strftime("%b %d %H:%M") wrote it. */
export function shortDate(when: number | Date): string {
  const d = new Date(when);
  if (Number.isNaN(d.getTime())) return "-";
  const month = d.toLocaleString("en-US", { month: "short" });
  const two = (n: number) => String(n).padStart(2, "0");
  return `${month} ${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const colorOf = (name: string): ChalkInstance => ((chalk as any)[name] as ChalkInstance) ?? chalk.hex(name);

/** A rounded box around lines, with an optional title and subtitle in the border. */
export function panel(lines: string[], opts: { title?: string; subtitle?: string; color?: string; padding?: number; columns?: number } = {}): string {
  const border = colorOf(opts.color ?? "gray");
  const pad = " ".repeat(opts.padding ?? 1);
  const room = (opts.columns ?? (process.stdout.columns || 100)) - 2 - pad.length * 2;
  lines = lines.flatMap((l) => wrapAnsi(l, Math.max(10, room), { hard: true }).split("\n"));
  const inner = Math.max(...lines.map((l) => stringWidth(l)), stringWidth(opts.title ?? "") + 2, stringWidth(opts.subtitle ?? "") + 2) + pad.length * 2;
  const edge = (left: string, label: string | undefined, right: string, centered: boolean) => {
    if (!label) return border(left + "─".repeat(inner) + right);
    const text = ` ${label} `;
    const free = inner - stringWidth(text);
    const before = centered ? Math.floor(free / 2) : 1;
    return border(left + "─".repeat(before)) + text + border("─".repeat(free - before) + right);
  };
  return [
    edge("╭", opts.title, "╮", false),
    ...lines.map((l) => border("│") + pad + l + " ".repeat(inner - pad.length * 2 - stringWidth(l)) + pad + border("│")),
    edge("╰", opts.subtitle, "╯", true),
  ].join("\n");
}

/** A titled table with dim borders, as the rich tables of the Python cagent looked; it fits the terminal. */
export function table(title: string, head: string[], rows: string[][], columns = process.stdout.columns || 100): string {
  const widths = head.map((h, i) => Math.max(stringWidth(h), ...rows.map((r) => Math.max(...String(r[i] ?? "").split("\n").map((l) => stringWidth(l))))) + 2);
  // No column goes below 12 cells (narrower ones squeeze values into slivers) or its heading's longest word (so headings stay whole).
  const floors = head.map((h) => Math.max(12, ...h.split(/\s+/).map((word) => stringWidth(word) + 2)));
  // Trim the widest column a cell at a time, so a narrow terminal (a phone) narrows every wide column, not just one.
  for (let over = widths.reduce((a, b) => a + b, 0) + head.length + 1 - columns; over > 0; over--) {
    const room = widths.map((w, i) => (w > floors[i]! ? w : 0));
    const widest = room.indexOf(Math.max(...room));
    if (!room[widest]) break;
    widths[widest]!--;
  }
  // Too narrow for the grid even then: list each row as "Heading: value" lines, which stay readable at any width.
  if (widths.reduce((a, b) => a + b, 0) + head.length + 1 > columns) {
    const fit = (text: string, indent: string) => wrapAnsi(text, Math.max(10, columns - indent.length), { hard: true }).replace(/^/gm, indent);
    const body = rows.map(([first = "", ...rest]) => [fit(first, ""), ...rest.map((cell, i) => fit(`${chalk.dim(`${head[i + 1]}:`)} ${cell}`, "  "))].join("\n"));
    return `${chalk.italic(title)}\n${body.join("\n")}`;
  }
  const t = new Table({
    head: head.map((h) => chalk.bold.cyan(h)),
    colWidths: widths,
    wordWrap: true,
    style: { head: [], border: [] },
    chars: { mid: "", "left-mid": "", "mid-mid": "", "right-mid": "" },
  });
  // Break words too long for their column (paths) across lines; cli-table3 would cut them to "…".
  t.push(...rows.map((row) => row.map((cell, i) => wrapAnsi(String(cell), widths[i]! - 2, { hard: true }))));
  const body = t
    .toString()
    .split("\n")
    .map((line) => line.replace(/[─│┌┐└┘├┤┬┴┼]+/g, (edge) => chalk.gray(edge)))
    .join("\n");
  return `${chalk.italic(title)}\n${body}`;
}

/** The argument a reader needs to recognise a tool call, as one line. */
export function toolPreview(args: Record<string, unknown>): string {
  for (const key of ["command", "file_path", "pattern", "url", "query", "description", "skill", "prompt"]) {
    const value = args[key];
    if (key === "file_path" && value) return shownPath(String(value));
    if (value) {
      const lines = String(value).trim().split("\n");
      return lines[0] + (lines.length > 1 ? " …" : "");
    }
  }
  return JSON.stringify(args);
}

/** A file path as Claude Code shows it: relative when under `cwd`, so it fits the tool line and a terminal can still open it. */
export function shownPath(path: string, cwd = process.cwd()): string {
  const rel = relative(cwd, path);
  return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : path;
}

/** A hunk of a unified diff, as the CLI sends it in an Edit or Write result (`structuredPatch`). */
export type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] };

type Rgb = readonly [number, number, number];
/** A colour for code and diffs: RGB, a 256-colour index where Claude Code names one for 256-colour terminals, or one of the
 * terminal's own 16 by chalk's name (the ANSI-only themes). */
type Colour = Rgb | number | string;
const CUBE = [0, 95, 135, 175, 215, 255];

/** Claude Code's 256-colour pick for an RGB colour: the nearer of xterm's 6×6×6 cube and its grey ramp. chalk rounds
 * differently (Claude Code's keyword pink is 197, chalk's 204), so code and diffs convert with this. */
function to256([r, g, b]: Rgb): number {
  const step = (x: number) => (x < 48 ? 0 : x < 115 ? 1 : x < 155 ? 2 : x < 195 ? 3 : x < 235 ? 4 : 5);
  const [sr, sg, sb] = [step(r), step(g), step(b)];
  const cube = 16 + 36 * sr + 6 * sg + sb;
  const mean = Math.round((r + g + b) / 3);
  if (mean < 5) return 16;
  if (mean > 244 && sr === sg && sg === sb) return cube;
  const shade = Math.max(0, Math.min(23, Math.round((mean - 8) / 10)));
  const grey = 8 + shade * 10;
  const far = (x: number, y: number, z: number) => (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
  return far(grey, grey, grey) < far(CUBE[sr]!, CUBE[sg]!, CUBE[sb]!) ? 232 + shade : cube;
}

// Claude Code writes 256-colour codes for code and diffs wherever 24-bit colour is missing, a 16-colour terminal too.
const chalk256 = new Chalk({ level: 2 });

/** Text in a colour as Claude Code writes it: 24-bit where the terminal has it, else Claude Code's 256-colour pick, even
 * where chalk would bring it down to 16 colours; a named one as itself; no colour when colour is off, or for null. */
function fg(colour: Colour | null): (text: string) => string {
  if (colour === null) return (text) => text;
  if (typeof colour === "string") return (chalk as any)[colour];
  if (chalk.level >= 3 && typeof colour !== "number") return chalk.rgb(...colour);
  return (chalk.level ? chalk256 : chalk).ansi256(typeof colour === "number" ? colour : to256(colour));
}

/** A background, as fg. */
function bg(colour: Colour | null): (text: string) => string {
  if (colour === null) return (text) => text;
  if (typeof colour === "string") return (chalk as any)[`bg${colour[0]!.toUpperCase()}${colour.slice(1)}`];
  if (chalk.level >= 3 && typeof colour !== "number") return chalk.bgRgb(...colour);
  return (chalk.level ? chalk256 : chalk).bgAnsi256(typeof colour === "number" ? colour : to256(colour));
}

// Claude Code's dark diff colours: the row, a changed word on it, and the line number and sign.
type DiffColours = { row: Colour | null; word: Colour | null; mark: Colour };
const ADDED: DiffColours = { row: [2, 40, 0], word: [4, 71, 0], mark: [80, 200, 80] };
// Claude Code's own picks for an added row on a 256-colour terminal, where both its greens would round to 22.
const ADDED_256: DiffColours = { row: 22, word: 28, mark: [80, 200, 80] };
const REMOVED: DiffColours = { row: [61, 1, 0], word: [92, 2, 0], mark: [220, 90, 90] };
const ADDED_LIGHT: DiffColours = { row: [220, 255, 220], word: [178, 255, 178], mark: [36, 138, 61] };
// The colour-blind themes' added rows: blue rather than green; removed rows and code colours stay as in dark or light.
const ADDED_DALTONIZED: DiffColours = { row: [0, 27, 41], word: [0, 48, 71], mark: [81, 160, 200] };
const ADDED_DALTONIZED_256: DiffColours = { row: 17, word: 24, mark: [81, 160, 200] };
const ADDED_LIGHT_DALTONIZED: DiffColours = { row: [219, 237, 255], word: [179, 217, 255], mark: [36, 87, 138] };
const REMOVED_LIGHT: DiffColours = { row: [255, 220, 220], word: [255, 199, 199], mark: [207, 34, 46] };
// The ANSI-only themes: no row colour, only the sign in the terminal's bright green or red, and a removed line dim.
const ADDED_ANSI: DiffColours = { row: null, word: null, mark: "greenBright" };
const REMOVED_ANSI: DiffColours = { row: null, word: null, mark: "redBright" };
/** Plain code on a coloured row, by theme; elsewhere plain code keeps the terminal's colour, but in the ANSI-only themes. */
const CODE_TEXT = (): Colour => (theme.ansi ? (theme.light ? "black" : "white") : theme.light ? [51, 51, 51] : [248, 248, 242]);
/** A line number with no row colour: dim, and in the ANSI-only themes in their white or black, as Claude Code draws it. */
const gutter = (text: string) => fg(theme.ansi ? CODE_TEXT() : null)(chalk.dim(text));
/** Claude Code's line between two hunks, drawn from the left edge. */
export const HUNK_BREAK = chalk.dim("...");

/** A patch as Claude Code draws it: context with a dim line number and its code's colours; a removed line as plain text on a
 * red row, an added one in its code's colours on a green row, each `width` cells wide with its number and sign brighter, and
 * the words that changed between a removed line and the added line paired with it on a brighter red or green. A line too
 * long for the row wraps at the row's last column onto rows with no number. HUNK_BREAK between hunks. Also the counts. */
export function diffRows(hunks: Hunk[], width: number, language: string | null = null): { lines: string[]; added: number; removed: number } {
  const digits = String(Math.max(1, ...hunks.map((h) => Math.max(h.oldStart + h.oldLines, h.newStart + h.newLines) - 1))).length;
  const number = (n: number) => ` ${String(n).padStart(digits)} `;
  const blank = " ".repeat(digits + 2);
  const room = Math.max(1, width - digits - 3); // the code's columns: the row less its number and sign
  const wrap = (code: string) => wrapCode(code, room);
  const deep = chalk.level >= 3; // 24-bit colour; else Claude Code's 256-colour picks for added rows (dark only)
  let plus = deep ? ADDED : ADDED_256; // an added row's colours, and its code's
  if (theme.daltonized) plus = deep ? ADDED_DALTONIZED : ADDED_DALTONIZED_256;
  if (theme.light) plus = theme.daltonized ? ADDED_LIGHT_DALTONIZED : ADDED_LIGHT;
  if (theme.ansi) plus = ADDED_ANSI;
  const plusCode = theme.ansi ? CODE_COLOURS_ANSI : theme.light ? CODE_COLOURS_LIGHT : deep ? CODE_COLOURS : ADDED_CODE_256;
  const minus = theme.ansi ? REMOVED_ANSI : theme.light ? REMOVED_LIGHT : REMOVED;
  // A removed line is plain text; an added one has its code's colours, lighter ones on a 256-colour green.
  const row = (colours: DiffColours, n: number, sign: string, body: string, words: [number, number][], code?: Map<string, Colour | null>) => {
    const pieces: [string, Colour | undefined][] = code ? codeSegments(body, language, code) : [[body, undefined]];
    const painted = paint(pieces, words, colours.word);
    return wrap(colours === REMOVED_ANSI ? chalk.dim(painted) : painted).map((code, i) =>
      bg(colours.row)(fg(colours.mark)((i ? blank : number(n)) + sign) + code + " ".repeat(Math.max(0, room - stringWidth(code)))),
    );
  };
  const lines: string[] = [];
  let added = 0;
  let removed = 0;
  for (const [i, hunk] of hunks.entries()) {
    if (i) lines.push(HUNK_BREAK);
    const code = hunk.lines.map((line) => line.slice(0, 1) + leadingTabs(line.slice(1))); // the CLI's own patch has none left
    const words = changedWords(code);
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    for (const [k, line] of code.entries()) {
      const body = line.slice(1);
      if (line[0] === "-") {
        removed++;
        lines.push(...row(minus, oldLine++, "-", body, words.get(k) ?? []));
      } else if (line[0] === "+") {
        added++;
        lines.push(...row(plus, newLine++, "+", body, words.get(k) ?? [], plusCode));
      } else if (line[0] === " ") {
        const n = newLine++;
        lines.push(...wrap(language ? highlightLine(body, language) : body).map((code, i) => gutter(i ? blank : number(n)) + ` ${code}`));
        oldLine++;
      } // "\ No newline at end of file" is not a line of the file
    }
  }
  return { lines, added, removed };
}

/** Code broken into rows `room` columns wide, mid-word as Claude Code breaks it, its colours carried across. */
function wrapCode(code: string, room: number): string[] {
  return wrapAnsi(expandTabs(code), room, { hard: true, wordWrap: false, trim: false }).split("\n");
}

/** Leading tabs as two spaces each, as the CLI and Claude Code show code (its convertLeadingTabsToSpaces). */
function leadingTabs(line: string): string {
  return line.replace(/^\t+/, (tabs) => "  ".repeat(tabs.length));
}

/** Tabs (after leadingTabs, those inside a line) as spaces to the next 8-column stop from the start of the code, as Claude Code draws them; colour codes take no columns. */
function expandTabs(code: string): string {
  if (!code.includes("\t")) return code;
  let column = 0;
  return code.replace(/\x1b\[[0-9;]*m|\t|[^\x1b\t]+/g, (part) => {
    if (part[0] === "\x1b") return part;
    if (part !== "\t") {
      column += stringWidth(part);
      return part;
    }
    const spaces = 8 - (column % 8);
    column += spaces;
    return " ".repeat(spaces);
  });
}

const WRITE_PREVIEW_ROWS = 10;

/** A new file's first lines as Claude Code previews them: numbered, in its code's colours, wrapped to `width`, at most 10 rows,
 * so long lines leave room for fewer. Also its line count, how many lines did not fit whole, and the characters left unseen
 * when the rows ran out inside a line. */
export function previewRows(path: string, content: string, width: number): { rows: string[]; total: number; hidden: number; hiddenChars: number } {
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  const first = lines.slice(0, WRITE_PREVIEW_ROWS);
  const digits = String(first.length).length;
  const language = codeLanguage(path, content);
  const rows: string[] = [];
  let [whole, seen, hiddenChars] = [0, 0, 0];
  for (const [i, line] of first.entries()) {
    const left = WRITE_PREVIEW_ROWS - rows.length;
    if (!left) break;
    const code = leadingTabs(line);
    const wrapped = wrapCode(language ? highlightLine(code, language) : code, Math.max(1, width - digits - 2));
    rows.push(...wrapped.slice(0, left).map((code, r) => gutter(r ? " ".repeat(digits + 2) : ` ${String(i + 1).padStart(digits)} `) + code));
    if (wrapped.length > left) {
      hiddenChars = content.length - seen - Math.floor((line.length * left) / wrapped.length);
      break;
    }
    whole++;
    seen += line.length + 1;
  }
  return { rows, total: lines.length, hidden: lines.length - whole, hiddenChars };
}

/** Code pieces in their colours (plain ones in the theme's CODE_TEXT), on a brighter background where they fall in a changed word. */
function paint(pieces: [string, Colour | undefined][], words: [number, number][], word: Colour | null): string {
  let at = 0;
  return pieces
    .map(([text, colour]) => {
      const ink = fg(colour ?? CODE_TEXT());
      // Cut the piece where a changed word starts or ends.
      const cuts = [...new Set([0, text.length, ...words.flat().map((x) => x - at).filter((x) => x > 0 && x < text.length)])].sort((x, y) => x - y);
      const painted = cuts
        .slice(1)
        .map((end, c) => {
          const part = ink(text.slice(cuts[c], end));
          return words.some(([s, e]) => at + cuts[c]! >= s && at + cuts[c]! < e) ? bg(word)(part) : part;
        })
        .join("");
      at += text.length;
      return painted;
    })
    .join("");
}

/** Claude Code's changed words in a hunk: each run of removed lines is paired, line by line, with the added lines right after it,
 * and each pair is diffed by word. Character ranges by line index; none for a pair that differs by more than 40%. */
function changedWords(lines: string[]): Map<number, [number, number][]> {
  const words = new Map<number, [number, number][]>();
  for (let k = 0; k < lines.length; ) {
    if (lines[k]![0] !== "-") {
      k++;
      continue;
    }
    let minusEnd = k;
    while (lines[minusEnd]?.[0] === "-") minusEnd++;
    const plus = lines[minusEnd]?.[0] === "\\" ? minusEnd + 1 : minusEnd;
    let plusEnd = plus;
    while (lines[plusEnd]?.[0] === "+") plusEnd++;
    for (let d = 0; d < Math.min(minusEnd - k, plusEnd - plus); d++) {
      const [before, after] = wordDiff(lines[k + d]!.slice(1), lines[plus + d]!.slice(1));
      words.set(k + d, before).set(plus + d, after);
    }
    k = plusEnd > plus ? plusEnd : minusEnd;
  }
  return words;
}

/** The character ranges that differ between two lines, by Claude Code's words (letters and digits, runs of space, any other
 * character); none when more than 40% of the characters changed. */
function wordDiff(before: string, after: string): [[number, number][], [number, number][]] {
  const tokens = (line: string) => line.match(/[\p{L}\p{N}_]+|\s+|./gsu) ?? [];
  const ranges: [[number, number][], [number, number][]] = [[], []];
  let [i, j, changed] = [0, 0, 0];
  for (const part of diffArrays(tokens(before), tokens(after))) {
    const size = part.value.join("").length;
    if (part.removed) ranges[0].push([i, (i += size)]);
    else if (part.added) ranges[1].push([j, (j += size)]);
    else [i, j] = [i + size, j + size];
    if (part.added || part.removed) changed += size;
  }
  return changed / (before.length + after.length || 1) > 0.4 ? [[], []] : ranges;
}

/** An edit of a snippet as diff hunks with Claude Code's 3 lines of context, numbered from the snippet's line in its file. */
export function patchOf(oldText: string, newText: string, firstLine = 1): Hunk[] {
  const shift = (n: number) => n + firstLine - 1;
  return structuredPatch("a", "b", oldText, newText, "", "", { context: 3 }).hunks.map((h) => ({ ...h, oldStart: shift(h.oldStart), newStart: shift(h.newStart) }));
}

/** An edit as Claude Code's diff rows, at most `limit` of them, plus its counts. */
export function editDiff(oldText: string, newText: string, limit = Infinity, firstLine = 1, width = (process.stdout.columns || 80) - 12, language: string | null = null): { lines: string[]; added: number; removed: number } {
  const { lines, added, removed } = diffRows(patchOf(oldText, newText, firstLine), width, language);
  const shown = lines.length > limit ? [...lines.slice(0, limit), chalk.dim(`… +${lines.length - limit} lines`)] : lines;
  return { lines: shown, added, removed };
}

// All of highlight.js's languages, as Claude Code knows most of them; loaded (about 150 ms) the first time code is shown.
let hljs: HLJSApi | undefined;
const highlighter = () => (hljs ??= createRequire(import.meta.url)("highlight.js") as HLJSApi);

// Claude Code's dark code colours (Monokai Extended) by highlight.js scope; any other text keeps the terminal's colour, as there.
const CODE_COLOURS = new Map<string, Colour>([
  ["keyword", [249, 38, 114]],
  ["operator", [249, 38, 114]],
  ["_storage", [102, 217, 239]],
  ["built_in", [166, 226, 46]],
  ["type", [166, 226, 46]],
  ["title", [166, 226, 46]],
  ["attr", [166, 226, 46]],
  ["attribute", [166, 226, 46]],
  ["literal", [190, 132, 255]],
  ["number", [190, 132, 255]],
  ["symbol", [190, 132, 255]],
  ["string", [230, 219, 116]],
  ["regexp", [230, 219, 116]],
  ["params", [253, 151, 31]],
  ["comment", [117, 113, 94]],
  ["meta", [117, 113, 94]],
]);
// Claude Code's lighter picks for code on an added row when the terminal has only 256 colours.
const ADDED_CODE_256 = new Map<string, Colour>([
  ...CODE_COLOURS,
  ["keyword", 218],
  ["operator", 218],
  ["literal", 183],
  ["number", 183],
  ["symbol", 183],
  ["params", 215],
  ["comment", 250],
  ["meta", 250],
]);
// Claude Code's light code colours (GitHub). null: plain, where the dark theme's broader scope would colour it.
const CODE_COLOURS_LIGHT = new Map<string, Colour | null>([
  ["keyword", [167, 29, 93]],
  ["operator", [167, 29, 93]],
  ["_storage", [167, 29, 93]],
  ["built_in", [0, 134, 179]],
  ["type", [0, 134, 179]],
  ["literal", [0, 134, 179]],
  ["number", [0, 134, 179]],
  ["symbol", [0, 134, 179]],
  ["params", [0, 134, 179]],
  ["attr", [0, 134, 179]],
  ["attribute", [0, 134, 179]],
  ["variable", [0, 134, 179]],
  ["property", [0, 134, 179]],
  ["string", [24, 54, 145]],
  ["regexp", [24, 54, 145]],
  ["title", [121, 93, 163]],
  ["title.class", null],
  ["comment", [150, 152, 150]],
  ["meta", [150, 152, 150]],
]);
// Claude Code's code colours in the ANSI-only themes: the terminal's own bright colours, comments in its grey.
const CODE_COLOURS_ANSI = new Map<string, Colour | null>([
  ["keyword", "magentaBright"],
  ["_storage", "cyanBright"],
  ["built_in", "cyanBright"],
  ["type", "cyanBright"],
  ["literal", "blueBright"],
  ["number", "blueBright"],
  ["string", "greenBright"],
  ["title", "yellowBright"],
  ["comment", "blackBright"],
  ["meta", "blackBright"],
]);
/** Keywords that declare something: Claude Code colours them apart from the rest. */
const STORAGE = new Set(["const", "let", "var", "function", "class", "type", "interface", "enum", "namespace", "module", "def", "fn", "func", "struct", "trait", "impl"]);
const BY_NAME = new Map([["Dockerfile", "dockerfile"], ["Makefile", "makefile"], ["Rakefile", "ruby"], ["Gemfile", "ruby"], ["CMakeLists", "cmake"]]);

/** The highlight.js language Claude Code would pick for a file: by its name, its extension, then its first line; null for plain text. */
export function codeLanguage(path: string, content = ""): string | null {
  const known = (id?: string) => {
    const language = id ? highlighter().getLanguage(id.toLowerCase()) : undefined;
    return language && language.name !== "Plain text" ? id!.toLowerCase() : null;
  };
  const name = basename(path);
  return known(BY_NAME.get(name) ?? BY_NAME.get(name.split(".")[0]!)) ?? known(extname(path).slice(1)) ?? known(sniff(content.replace(/^\uFEFF/, "")));
}

/** A language from a file's first line: its #! interpreter, or a PHP or XML opening. */
function sniff(head: string): string | undefined {
  if (head.startsWith("<?php")) return "php";
  if (head.startsWith("<?xml")) return "xml";
  if (!head.startsWith("#!")) return undefined;
  const first = head.split("\n", 1)[0]!;
  if (first.includes("bash") || first.includes("/sh")) return "bash";
  return ["python", "ruby", "perl"].find((word) => first.includes(word)) ?? (first.includes("node") ? "javascript" : undefined);
}

/** One line of code in Claude Code's colours. Each line is highlighted on its own, as Claude Code does. */
export function highlightLine(line: string, language: string): string {
  return codeSegments(line, language)
    .map(([text, colour]) => fg(colour ?? (theme.ansi ? CODE_TEXT() : null))(text))
    .join("");
}

/** A line of code cut where its colour changes, each piece with Claude Code's colour for it or none for plain text. */
function codeSegments(line: string, language: string | null, colours: Map<string, Colour | null> = theme.ansi ? CODE_COLOURS_ANSI : theme.light ? CODE_COLOURS_LIGHT : CODE_COLOURS): [string, Colour | undefined][] {
  let root: any;
  try {
    if (language) root = (highlighter().highlight(line, { language, ignoreIllegals: true }) as any)._emitter.rootNode; // the token tree; highlight.js only exposes it here
  } catch {}
  if (!root) return [[line, undefined]];
  const pieces: [string, Colour | undefined][] = [];
  const walk = (node: any, inherited?: string) => {
    const scope: string | undefined = node.scope ?? inherited;
    for (const child of node.children) {
      if (typeof child !== "string") walk(child, scope);
      else {
        const key = scope === "keyword" && STORAGE.has(child.trim()) ? "_storage" : scope;
        const colour = key ? (colours.has(key) ? colours.get(key) : colours.get(key.split(".")[0]!)) : undefined;
        pieces.push([child, colour ?? undefined]);
      }
    }
  };
  walk(root);
  return pieces;
}

/** The line where text starts in a file, so a diff of an edited snippet shows the file's line numbers; 1 when unknown. */
export function lineOf(path: string, text: string): number {
  try {
    const content = readFileSync(path, "utf8");
    const at = text ? content.indexOf(text) : -1;
    return at < 0 ? 1 : content.slice(0, at).split("\n").length;
  } catch {
    return 1;
  }
}

export const RESULT_PREVIEW_LINES = 4;

/** A tool result shortened for the ⎿ line under its call. */
export function resultPreview(name: string, text: string, isError: boolean): string[] {
  let lines = text.trim() ? text.trim().split("\n") : [];
  if (name === "Read" && !isError) lines = [`Read ${lines.length} lines`];
  // The CLI's notes to Claude about a backgrounded call read as Claude Code shows them.
  else if (!isError && /^Command .*background with ID: /.test(lines[0] ?? "")) lines = ["Running in the background (↓ to manage)"];
  else if (!isError && lines[0]?.startsWith("Async agent launched")) lines = ["Backgrounded agent (↓ to manage)"];
  else if (lines.length > RESULT_PREVIEW_LINES) lines = [...lines.slice(0, RESULT_PREVIEW_LINES), `… +${lines.length - RESULT_PREVIEW_LINES} lines`];
  return lines.length ? lines : ["(no output)"];
}

/** Tool result content (a string or a list of blocks) as text. */
export function resultText(content: unknown): string {
  if (Array.isArray(content)) return content.map((c) => (c && typeof c === "object" && "text" in c ? String((c as any).text ?? "") : "")).join("\n");
  return String(content ?? "");
}

export type TurnCost = { cost_usd: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; duration_ms: number };

export function costLine(usage: TurnCost, sessionSpent?: number): string {
  const n = (value: number) => value.toLocaleString("en-US");
  const parts = [`$${usage.cost_usd.toFixed(4)}`, `${n(usage.input_tokens)} in / ${n(usage.output_tokens)} out`];
  if (usage.cache_read_tokens > 0) parts.push(`${n(usage.cache_read_tokens)} cached`);
  parts.push(`${(usage.duration_ms / 1000).toFixed(1)}s`);
  if (sessionSpent !== undefined) parts.push(`session $${sessionSpent.toFixed(4)}`);
  return `✻ ${parts.join(" · ")}`;
}

/** 1234 -> 1.2k, as Claude Code's spinner counts tokens. */
export function shortCount(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
}
