/** Editing operations on the prompt text, kept apart from Ink so they can be tested. */

export type Buffer = { text: string; cursor: number };

export const empty: Buffer = { text: "", cursor: 0 };

export const at = (text: string, cursor = text.length): Buffer => ({ text, cursor });

export function insert(b: Buffer, s: string): Buffer {
  return { text: b.text.slice(0, b.cursor) + s + b.text.slice(b.cursor), cursor: b.cursor + s.length };
}

export function backspace(b: Buffer): Buffer {
  if (!b.cursor) return b;
  const step = charBefore(b.text, b.cursor).length;
  return { text: b.text.slice(0, b.cursor - step) + b.text.slice(b.cursor), cursor: b.cursor - step };
}

export function del(b: Buffer): Buffer {
  if (b.cursor >= b.text.length) return b;
  const step = charAfter(b.text, b.cursor).length;
  return { text: b.text.slice(0, b.cursor) + b.text.slice(b.cursor + step), cursor: b.cursor };
}

/** The whole character (surrogate pairs included) before or after an offset. */
const charBefore = (text: string, i: number) => Array.from(text.slice(Math.max(0, i - 2), i)).pop() ?? "";
const charAfter = (text: string, i: number) => Array.from(text.slice(i, i + 2))[0] ?? "";

export const left = (b: Buffer): Buffer => ({ ...b, cursor: b.cursor - charBefore(b.text, b.cursor).length });
export const right = (b: Buffer): Buffer => ({ ...b, cursor: b.cursor + charAfter(b.text, b.cursor).length });

export const lineStart = (b: Buffer): Buffer => ({ ...b, cursor: b.text.lastIndexOf("\n", b.cursor - 1) + 1 });
export function lineEnd(b: Buffer): Buffer {
  const end = b.text.indexOf("\n", b.cursor);
  return { ...b, cursor: end === -1 ? b.text.length : end };
}

export function wordLeft(b: Buffer): Buffer {
  let i = b.cursor;
  while (i > 0 && /\s/.test(b.text[i - 1]!)) i--;
  while (i > 0 && !/\s/.test(b.text[i - 1]!)) i--;
  return { ...b, cursor: i };
}

export function wordRight(b: Buffer): Buffer {
  let i = b.cursor;
  while (i < b.text.length && /\s/.test(b.text[i]!)) i++;
  while (i < b.text.length && !/\s/.test(b.text[i]!)) i++;
  return { ...b, cursor: i };
}

export function deleteWordBefore(b: Buffer): Buffer {
  const to = wordLeft(b).cursor;
  return { text: b.text.slice(0, to) + b.text.slice(b.cursor), cursor: to };
}

export function killToLineStart(b: Buffer): Buffer {
  const start = lineStart(b).cursor;
  // At a line start, Ctrl+U joins with the line above, as readline does.
  const from = start === b.cursor && start > 0 ? start - 1 : start;
  return { text: b.text.slice(0, from) + b.text.slice(b.cursor), cursor: from };
}

export function killToLineEnd(b: Buffer): Buffer {
  const end = lineEnd(b).cursor;
  const to = end === b.cursor && end < b.text.length ? end + 1 : end;
  return { text: b.text.slice(0, b.cursor) + b.text.slice(to), cursor: b.cursor };
}

/** Row and column of the cursor. */
export function position(b: Buffer): { row: number; col: number; rows: number } {
  const before = b.text.slice(0, b.cursor).split("\n");
  return { row: before.length - 1, col: before[before.length - 1]!.length, rows: b.text.split("\n").length };
}

/** The cursor one line up or down at the same column, or null on the first / last line (history takes over). */
export function vertical(b: Buffer, delta: -1 | 1): Buffer | null {
  const lines = b.text.split("\n");
  const { row, col } = position(b);
  const target = row + delta;
  if (target < 0 || target >= lines.length) return null;
  let offset = 0;
  for (let i = 0; i < target; i++) offset += lines[i]!.length + 1;
  return { ...b, cursor: offset + Math.min(col, lines[target]!.length) };
}

/** Replace text[start, cursor) with value, as accepting a completion does. */
export function replaceBefore(b: Buffer, start: number, value: string): Buffer {
  return { text: b.text.slice(0, start) + value + b.text.slice(b.cursor), cursor: start + value.length };
}
