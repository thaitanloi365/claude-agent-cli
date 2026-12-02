/** The prompt box: multi-line editing, the / and @ menus, history and Ctrl+R search, Claude Code's keys. */

import { Box, Text, useInput, usePaste } from "ink";
import React, { useMemo, useRef, useState } from "react";
import { complete, type Completion, type CompletionSource } from "../repl.ts";
import * as ed from "./editor.ts";
import { theme } from "./theme.ts";

export type PromptKeys = {
  onSubmit(text: string): void;
  onCycleMode(): void;
  onRewind(): void; // Esc Esc on an empty prompt
  onInterrupt(): boolean; // Esc while Claude works; true when it was used
  onCtrlC(): void; // on an empty prompt: interrupt, or exit on a second press
  onExit(): void; // Ctrl+D on an empty prompt
  onPasteImage(): string | null;
  onToggleShortcuts(show: boolean): void;
  onDownPastEnd?(): boolean; // ↓ with nowhere left to go, e.g. to the background tasks; true when it was used
};

type Props = PromptKeys & {
  buffer: ed.Buffer;
  setBuffer(b: ed.Buffer): void;
  placeholder: string;
  suggestion: string;
  history: string[];
  source: CompletionSource;
  isActive: boolean;
  width: number;
  menuRows?: number;
};

const ESC_ESC_MS = 800;

export function PromptInput(props: Props) {
  const { buffer, setBuffer, isActive } = props;
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosedFor, setMenuClosedFor] = useState<string | null>(null);
  const [search, setSearch] = useState<{ query: string; skip: number } | null>(null);
  const historyPos = useRef<number | null>(null); // index into history while browsing it
  const draft = useRef("");
  const lastEsc = useRef(0);

  const before = buffer.text.slice(0, buffer.cursor);
  const completions = useMemo(
    () => (menuClosedFor === buffer.text || search ? [] : complete(before, props.source)),
    [before, buffer.text, menuClosedFor, search, props.source],
  );
  const index = Math.min(menuIndex, Math.max(0, completions.length - 1));

  const edit = (next: ed.Buffer) => {
    if (next.text !== buffer.text) {
      setMenuIndex(0);
      setMenuClosedFor(null);
      historyPos.current = null;
    }
    setBuffer(next);
  };

  const accept = (c: Completion, trailing: string): ed.Buffer => ed.replaceBefore(buffer, c.start, c.value + trailing);

  const match = search ? findInHistory(props.history, search.query, search.skip) : undefined;

  const browse = (delta: -1 | 1): boolean => {
    const { history } = props;
    if (!history.length) return false;
    if (historyPos.current === null) {
      if (delta === 1) return false;
      draft.current = buffer.text;
      historyPos.current = history.length;
    }
    const next = historyPos.current + delta;
    if (next < 0) return true;
    if (next >= history.length) {
      historyPos.current = null;
      setBuffer(ed.at(draft.current));
      return true;
    }
    historyPos.current = next;
    setBuffer(ed.at(history[next]!));
    return true;
  };

  usePaste(
    (text) => {
      if (search) setSearch({ query: search.query + text.replace(/\s+/g, " "), skip: 0 });
      else edit(ed.insert(buffer, text.replace(/\r\n?/g, "\n")));
    },
    { isActive },
  );

  useInput(
    (input, key) => {
      if (search) {
        if (key.escape || (key.ctrl && (input === "g" || input === "c"))) setSearch(null);
        else if (key.ctrl && input === "r") setSearch({ ...search, skip: search.skip + 1 });
        else if (key.backspace) setSearch({ query: search.query.slice(0, -1), skip: 0 });
        else if (key.return) {
          setSearch(null);
          if (match !== undefined) props.onSubmit(match);
        } else if (key.tab || key.rightArrow || key.leftArrow) {
          setSearch(null);
          if (match !== undefined) setBuffer(ed.at(match));
        } else if (input && !key.ctrl && !key.meta) setSearch({ query: search.query + input, skip: 0 });
        return;
      }

      const menu = completions.length > 0;
      const now = Date.now();

      if (key.escape) {
        if (menu) return setMenuClosedFor(buffer.text);
        if (props.onInterrupt()) return;
        const double = now - lastEsc.current < ESC_ESC_MS;
        lastEsc.current = double ? 0 : now;
        if (double) {
          if (buffer.text) edit(ed.empty);
          else props.onRewind();
        }
        return;
      }
      lastEsc.current = 0;

      if (key.ctrl && input === "c") {
        if (buffer.text) return edit(ed.empty);
        return props.onCtrlC();
      }
      if (key.ctrl && input === "d") {
        if (!buffer.text) return props.onExit();
        return edit(ed.del(buffer));
      }
      if (key.tab && key.shift) return props.onCycleMode();
      if (key.ctrl && input === "r") return setSearch({ query: "", skip: 0 });
      if (key.ctrl && input === "v") {
        const placeholder = props.onPasteImage();
        if (placeholder) edit(ed.insert(buffer, placeholder));
        else process.stdout.write("\x07"); // no image on the clipboard
        return;
      }

      if (menu && (key.upArrow || (key.ctrl && input === "p"))) return setMenuIndex((index - 1 + completions.length) % completions.length);
      if (menu && (key.downArrow || (key.ctrl && input === "n"))) return setMenuIndex((index + 1) % completions.length);

      if (key.tab) {
        if (menu) {
          const c = completions[index]!;
          const slash = c.start === 0 && buffer.text.startsWith("/");
          return edit(accept(c, slash || !c.value.endsWith("/") ? " " : ""));
        }
        if (!buffer.text && props.suggestion) edit(ed.at(props.suggestion));
        return;
      }

      // Enter sends. Option+Enter, Shift+Enter, Ctrl+J or a trailing backslash add a new line.
      if (input === "\n" || (key.return && (key.meta || key.shift))) return edit(ed.insert(buffer, "\n"));
      if (key.return) {
        if (menu) {
          const c = completions[index]!;
          if (!(c.start === 0 || buffer.text.startsWith("/"))) return edit(accept(c, c.value.endsWith("/") ? "" : " ")); // an @file: pick it
          return props.onSubmit(accept(c, "").text); // /he runs /help; /model so runs /model sonnet
        }
        if (before.endsWith("\\")) return edit(ed.insert(ed.backspace(buffer), "\n"));
        return props.onSubmit(buffer.text);
      }

      if (key.upArrow) {
        const up = ed.vertical(buffer, -1);
        if (up) return setBuffer(up);
        if (!browse(-1)) setBuffer({ ...buffer, cursor: 0 });
        return;
      }
      if (key.downArrow) {
        const down = ed.vertical(buffer, 1);
        if (down) return setBuffer(down);
        if (!browse(1) && !props.onDownPastEnd?.()) setBuffer({ ...buffer, cursor: buffer.text.length });
        return;
      }
      if (key.rightArrow) {
        if (!buffer.text && props.suggestion) return edit(ed.at(props.suggestion));
        return setBuffer(key.meta || key.ctrl ? ed.wordRight(buffer) : ed.right(buffer));
      }
      if (key.leftArrow) return setBuffer(key.meta || key.ctrl ? ed.wordLeft(buffer) : ed.left(buffer));
      if (key.home || (key.ctrl && input === "a")) return setBuffer(ed.lineStart(buffer));
      if (key.end || (key.ctrl && input === "e")) return setBuffer(ed.lineEnd(buffer));
      if (key.ctrl && input === "b") return setBuffer(ed.left(buffer));
      if (key.ctrl && input === "f") return setBuffer(ed.right(buffer));
      if (key.meta && input === "b") return setBuffer(ed.wordLeft(buffer));
      if (key.meta && input === "f") return setBuffer(ed.wordRight(buffer));
      if (key.backspace) return edit(key.meta || key.ctrl ? ed.deleteWordBefore(buffer) : ed.backspace(buffer));
      if (key.delete) return edit(ed.del(buffer));
      if (key.ctrl && input === "w") return edit(ed.deleteWordBefore(buffer));
      if (key.ctrl && input === "u") return edit(ed.killToLineStart(buffer));
      if (key.ctrl && input === "k") return edit(ed.killToLineEnd(buffer));
      if (key.ctrl || key.meta || !input) return;

      if (input === "?" && !buffer.text) return props.onToggleShortcuts(true);
      props.onToggleShortcuts(false);
      // Keys typed fast can arrive in one chunk with the Enter: "text\r" is text, then send. (Pastes come through usePaste.)
      if (input.endsWith("\r")) return props.onSubmit(ed.insert(buffer, input.slice(0, -1).replace(/\r\n?/g, "\n")).text);
      edit(ed.insert(buffer, input.replace(/\r\n?/g, "\n")));
    },
    { isActive },
  );

  const bash = buffer.text.startsWith("!");
  const color = bash ? theme.bash : theme.subtle;
  return (
    <Box flexDirection="column">
      <Box borderStyle="round" borderColor={color} flexDirection="column" paddingX={1} width={props.width}>
        {search ? (
          <Text>
            <Text color={theme.secondary}>{`search history: ${search.query}`}</Text>
            <Text inverse> </Text>
            {match !== undefined ? <Text color={theme.secondary}>{`  ${oneLine(match)}`}</Text> : search.query ? <Text color={theme.error}>  no match</Text> : null}
          </Text>
        ) : (
          <Lines buffer={buffer} prompt={bash ? "!" : ">"} promptColor={bash ? theme.bash : undefined} placeholder={props.placeholder} isActive={isActive} />
        )}
      </Box>
      {completions.length > 0 && <Menu items={completions} index={index} rows={props.menuRows ?? 8} />}
    </Box>
  );
}

const oneLine = (text: string) => text.split(/\s+/).join(" ");

/** The newest history entry containing query, skipping the `skip` newest matches. */
export function findInHistory(history: string[], query: string, skip: number): string | undefined {
  if (!query) return undefined;
  let left = skip;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]!.toLowerCase().includes(query.toLowerCase()) && left-- === 0) return history[i];
  }
  return undefined;
}

function Lines({ buffer, prompt, promptColor, placeholder, isActive }: { buffer: ed.Buffer; prompt: string; promptColor?: string; placeholder: string; isActive: boolean }) {
  const lead = (row: number) => (
    <Text color={promptColor} dimColor={!promptColor && !isActive}>
      {row === 0 ? `${prompt} ` : "  "}
    </Text>
  );
  if (!buffer.text) {
    return (
      <Box>
        {lead(0)}
        <Text>
          {isActive ? <Text inverse>{placeholder[0] ?? " "}</Text> : <Text color={theme.secondary}>{placeholder[0] ?? ""}</Text>}
          <Text color={theme.secondary}>{placeholder.slice(1)}</Text>
        </Text>
      </Box>
    );
  }
  const { row, col } = ed.position(buffer);
  return (
    <>
      {buffer.text.split("\n").map((line, i) => (
        <Box key={i}>
          {lead(i)}
          {i === row && isActive ? (
            <Text>
              {line.slice(0, col)}
              <Text inverse>{Array.from(line.slice(col))[0] ?? " "}</Text>
              {line.slice(col + (Array.from(line.slice(col))[0]?.length ?? 0))}
            </Text>
          ) : (
            <Text>{line || " "}</Text>
          )}
        </Box>
      ))}
    </>
  );
}

function Menu({ items, index, rows }: { items: Completion[]; index: number; rows: number }) {
  const start = Math.min(Math.max(0, index - Math.floor(rows / 2)), Math.max(0, items.length - rows));
  const shown = items.slice(start, start + rows);
  const width = Math.min(32, Math.max(...shown.map((c) => c.label.length)) + 2);
  return (
    <Box flexDirection="column" paddingX={2}>
      {shown.map((c, i) => {
        const active = start + i === index;
        return (
          <Text key={c.value + i} wrap="truncate-end">
            <Text color={active ? theme.permission : undefined} bold={active}>
              {c.label.length > width - 2 ? c.label.slice(0, width - 3) + "…" : c.label.padEnd(width)}
            </Text>
            <Text color={active ? theme.permission : theme.secondary}>{c.meta}</Text>
          </Text>
        );
      })}
    </Box>
  );
}
