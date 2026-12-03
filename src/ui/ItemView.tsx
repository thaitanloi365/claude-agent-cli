/** How each transcript item looks: Claude Code's ⏺ / ⎿ layout. */

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { Box, Text, useAnimation, useWindowSize } from "ink";
import React from "react";
import { codeLanguage, diffRows, highlightLine, HUNK_BREAK, lineOf, markdown, panel, patchOf, resultPreview, shownPath, toolPreview, type Hunk } from "../render.ts";
import { MODE_LABELS } from "../repl.ts";
import { TranscriptBuilder, type Item } from "../stream.ts";
import { duration, type Task } from "../tasks.ts";
import { BILLING_URL } from "../usage.ts";
import { theme } from "./theme.ts";

type ToolItem = Extract<Item, { kind: "tool" }>;
type ResultItem = Extract<Item, { kind: "result" }>;

/** A finished tool call: the call with its result (and any subagent work) under it; `startedAt` while it runs, for its time. */
export type ToolEntry = { kind: "toolEntry"; call: ToolItem; result?: ResultItem; subs: ToolItem[]; status: "running" | "done" | "error" | "stopped"; startedAt?: number };

/** Claude Code's collapsed calls: the reads, searches, listings and shell commands between two things Claude said, as one line. */
export type ToolGroup = { kind: "toolGroup"; calls: ToolEntry[] };

export type Entry = Item | ToolEntry | ToolGroup;

// Claude Code's sets: a Bash command made only of these reads, searches or lists; any other command is a shell command.
const SEARCH = new Set(["find", "grep", "rg", "ag", "ack", "locate", "which", "whereis"]);
const READ = new Set(["cat", "head", "tail", "less", "more", "wc", "stat", "file", "strings", "jq", "awk", "cut", "sort", "uniq", "tr"]);
const LIST = new Set(["ls", "tree", "du"]);
const NOOP = new Set(["echo", "printf", "true", "false", ":"]);

/** How Claude Code counts a call in a collapsed group, or null when the call keeps its own ⏺ line. */
export function collapsedAs(call: ToolItem): "search" | "read" | "list" | "shell" | null {
  if (call.name === "Read") return "read";
  if (call.name === "Grep" || call.name === "Glob") return "search";
  if (call.name !== "Bash") return null;
  const command = String(call.args.command ?? "");
  // A redirect into a file, or a find that runs or deletes things, changes something: only /dev/null keeps it a read.
  if (/>(?!>?\s*\/dev\/null)/.test(command.replace(/\d*>&\d/g, "")) || /\bfind\b.*\s-(exec|execdir|ok|okdir|delete|fprint\w*|fls)\b/.test(command)) return "shell";
  const words = command
    .split(/\|\||&&|[|;\n]/)
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter((word) => word && !NOOP.has(word));
  if (!words.length || words.some((w) => !SEARCH.has(w) && !READ.has(w) && !LIST.has(w))) return "shell";
  return words.some((w) => SEARCH.has(w)) ? "search" : words.some((w) => READ.has(w)) ? "read" : "list";
}

/** "Read 2 files, ran 1 shell command", or "Reading 2 files, running 1 shell command" while a call runs: Claude Code's words. */
export function groupSummary(calls: ToolEntry[], running: boolean): string {
  const count = { search: 0, read: 0, list: 0, shell: 0 };
  const files = new Set<string>(); // a file read twice counts once
  for (const { call } of calls) {
    if (call.name === "Read") files.add(String(call.args.file_path ?? ""));
    else count[collapsedAs(call) ?? "shell"]++;
  }
  count.read += files.size;
  const parts = [
    [count.search, running ? "searching for" : "searched for", "pattern", "patterns"],
    [count.read, running ? "reading" : "read", "file", "files"],
    [count.list, running ? "listing" : "listed", "directory", "directories"],
    [count.shell, running ? "running" : "ran", "shell command", "shell commands"],
  ] as const;
  const text = parts
    .filter(([n]) => n)
    .map(([n, verb, one, many]) => `${verb} ${n} ${n === 1 ? one : many}`)
    .join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A collapsed group, grey once its calls are done; while one runs, a blinking ⏺, its description or the counts so far,
 * how long it has run, and the call under it. */
export function ToolGroupView({ group }: { group: ToolGroup }) {
  const running = group.calls.filter((e) => e.status === "running");
  const call = running.at(-1)?.call;
  const { frame } = useAnimation({ interval: 500, isActive: Boolean(call) });
  const failed = group.calls.filter((e) => e.status === "error").length;
  const elapsed = call ? Date.now() - Math.max(...running.map((e) => e.startedAt ?? Date.now())) : 0;
  const time = elapsed >= 2000 ? duration(elapsed) : ""; // Claude Code shows no time for its first two seconds
  const described = call?.name === "Bash" ? String(call.args.description ?? "") : "";
  return (
    <Box flexDirection="column" marginTop={1}>
      <Box>
        <Box width={2} flexShrink={0}>
          {call ? <Text color={frame % 2 ? theme.secondary : undefined}>⏺</Text> : null}
        </Box>
        <Text color={call ? undefined : theme.secondary} wrap="truncate-end">
          {described ||
            groupSummary(group.calls, Boolean(call))
              .split(/(\d+)/)
              .map((part, i) => (i % 2 ? <Text key={i} bold>{part}</Text> : part))}
          {!call && failed ? <Text color={theme.error}>{` · ${failed} failed`}</Text> : null}
          {time ? <Text color={theme.secondary}>{` · ${time}`}</Text> : null}
          {call && !described ? "…" : ""}
        </Text>
      </Box>
      {call ? <Hanging dim>{`${call.name === "Bash" ? `$ ${toolPreview(call.args)}` : toolPreview(call.args)}${time ? ` (${time})` : ""}`}</Hanging> : null}
    </Box>
  );
}

/** A tool's name as Claude Code shows it: an Edit is an Update, or a Create when it adds a new file. */
function shownName(call: ToolItem): string {
  if (call.name !== "Edit") return call.name;
  return call.args.old_string === "" ? "Create" : "Update";
}

/** "⏺ Name(args)" with the dot in the status colour. */
export function ToolLine({ call, dot }: { call: ToolItem; dot: React.ReactNode }) {
  return (
    <Box>
      <Box width={2} flexShrink={0}>
        {dot}
      </Box>
      <Text wrap="truncate-end">
        <Text bold>{shownName(call)}</Text>
        <Text color={theme.secondary}>({toolPreview(call.args)})</Text>
      </Text>
    </Box>
  );
}

/** "  ⎿  text": the hanging indent keeps wrapped lines under the text. */
export function Hanging({ children, color, dim }: { children: React.ReactNode; color?: string; dim?: boolean }) {
  return (
    <Box>
      <Box width={5} flexShrink={0}>
        <Text color={theme.secondary}>{"  ⎿  "}</Text>
      </Box>
      <Text color={color} dimColor={dim} wrap="wrap">
        {children}
      </Text>
    </Box>
  );
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

const WRITE_PREVIEW_LINES = 10;

/** "3 lines", the count bold. */
function Lines({ count }: { count: number }) {
  return (
    <>
      <Text bold>{count}</Text>
      {count === 1 ? " line" : " lines"}
    </>
  );
}

/** A new file as Claude Code shows it: "Wrote 15 lines to path", its first 10 lines numbered in its colours, then "… +5 lines". */
function Written({ path, content }: { path: string; content: string }) {
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  const shown = lines.slice(0, WRITE_PREVIEW_LINES);
  const language = codeLanguage(path, content);
  const digits = String(shown.length).length;
  return (
    <Box flexDirection="column">
      <Hanging>
        Wrote <Lines count={lines.length} /> to <Text bold>{shownPath(path)}</Text>
      </Hanging>
      {shown.map((line, i) => (
        <Box key={i} paddingLeft={5}>
          <Text wrap="truncate-end">
            <Text dimColor>{` ${String(i + 1).padStart(digits)} `}</Text>
            {language ? highlightLine(line, language) : line}
          </Text>
        </Box>
      ))}
      {lines.length > shown.length ? <Text color={theme.secondary}>{`     … +${lines.length - shown.length} lines`}</Text> : null}
    </Box>
  );
}

/** A changed file as Claude Code shows it: "Added 2 lines, removed 1 line", then the diff with 3 lines of context, coloured. */
function Patched({ hunks, language }: { hunks: Hunk[]; language: string | null }) {
  const { columns } = useWindowSize();
  const { lines, added, removed } = diffRows(hunks, columns - 12, language);
  return (
    <Box flexDirection="column">
      <Hanging>
        {added ? <>Added <Lines count={added} /></> : null}
        {added && removed ? ", " : ""}
        {removed ? <>{added ? "removed " : "Removed "}<Lines count={removed} /></> : null}
      </Hanging>
      {lines.map((line, i) => (
        <Box key={i} paddingLeft={line === HUNK_BREAK ? 0 : 5}>
          <Text wrap="truncate-end">{line}</Text>
        </Box>
      ))}
    </Box>
  );
}

function ResultLines({ entry }: { entry: ToolEntry }) {
  const { call, result } = entry;
  if (!result) return null; // a stopped call: the turn's "Interrupted" line follows it
  const path = String(call.args.file_path ?? "");
  // The CLI's patch when it sent one; else (a resumed session) the Edit's own snippets, placed where the new text now sits.
  const patch: Hunk[] | undefined = Array.isArray(result.meta?.structuredPatch) ? result.meta.structuredPatch : undefined;
  if (!result.isError && call.name === "Write" && (result.meta?.type === "create" || !patch)) return <Written path={path} content={String(call.args.content ?? "")} />;
  if (!result.isError && (call.name === "Write" || call.name === "Edit") && (patch || "old_string" in call.args)) {
    const after = String(call.args.new_string ?? "");
    const language = codeLanguage(path, String(result.meta?.originalFile ?? call.args.content ?? ""));
    return <Patched hunks={patch ?? patchOf(String(call.args.old_string ?? ""), after, lineOf(path, after))} language={language} />;
  }
  const lines = resultPreview(call.name, result.text, result.isError);
  return (
    <Hanging color={result.isError ? theme.error : undefined} dim={!result.isError}>
      {lines.join("\n")}
    </Hanging>
  );
}

function SubSummary({ entry }: { entry: ToolEntry }) {
  if (!entry.subs.length || entry.status === "running") return null;
  return <Hanging dim>{`${plural(entry.subs.length, "tool use")} by the subagent`}</Hanging>;
}

export function ToolEntryView({ entry }: { entry: ToolEntry }) {
  const color = entry.status === "error" || entry.status === "stopped" ? theme.error : theme.success;
  return (
    <Box flexDirection="column" marginTop={1}>
      <ToolLine call={entry.call} dot={<Text color={color}>⏺</Text>} />
      <SubSummary entry={entry} />
      <ResultLines entry={entry} />
    </Box>
  );
}

export function Banner({ item }: { item: Extract<Item, { kind: "banner" }> }) {
  const [, modeLabel] = MODE_LABELS[item.mode] ?? [undefined, item.mode];
  const rows: [string, string][] = [
    ["Model", item.model],
    ["Agent", item.agent],
    ["Permission", modeLabel],
    ["Workspace", item.cwd],
    ["Balance", BILLING_URL],
  ];
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={theme.claude} paddingX={1}>
      <Text>
        <Text color={theme.claude}>✻ </Text>
        <Text bold>cagent</Text>
        <Text color={theme.secondary}> · Claude Agent SDK</Text>
      </Text>
      <Text> </Text>
      {rows.map(([label, value]) => (
        <Text key={label}>
          <Text color={theme.secondary}>{`${label}:`.padEnd(12)}</Text>
          {value}
        </Text>
      ))}
      <Text> </Text>
      <Text color={theme.secondary}>/help for help · / commands · @ files · ! shell · shift+tab mode · esc interrupts</Text>
    </Box>
  );
}

/** A subagent's own conversation as transcript entries, for its read-only view: its prompt, then what it said and did.
 * `done` can go to scrollback; `open`, from its first call still running, is drawn live until that call ends. */
export function agentTranscript(task: Task, showThinking: boolean): { done: Entry[]; open: Entry[] } {
  const entries: Entry[] = task.prompt ? [{ kind: "user", text: task.prompt }] : [];
  const calls = new Map<string, ToolEntry>();
  const builder = new TranscriptBuilder(
    {
      commit(item) {
        if (item.kind === "tool") {
          const entry: ToolEntry = { kind: "toolEntry", call: item, subs: [], status: "running", startedAt: task.inFlight.get(item.id)?.at };
          calls.set(item.id, entry);
          entries.push(entry);
        } else if (item.kind === "result" && item.toolUseId && calls.has(item.toolUseId)) {
          Object.assign(calls.get(item.toolUseId)!, { result: item, status: item.isError ? "error" : "done" });
        } else entries.push(item);
      },
      live() {},
    },
    showThinking,
  );
  for (const m of task.messages) builder.handle({ ...m, parent_tool_use_id: null } as SDKMessage); // read as a main thread of its own
  builder.endBlocks();
  if (task.status !== "running") for (const e of calls.values()) if (e.status === "running") e.status = "stopped";
  const grouped: Entry[] = [];
  for (const e of entries) {
    const last = grouped.at(-1);
    if (e.kind !== "toolEntry" || !collapsedAs(e.call)) grouped.push(e);
    else if (last?.kind === "toolGroup") last.calls.push(e);
    else grouped.push({ kind: "toolGroup", calls: [e] });
  }
  const running = (e: Entry) => (e.kind === "toolEntry" && e.status === "running") || (e.kind === "toolGroup" && e.calls.some((c) => c.status === "running"));
  let cut = grouped.findIndex(running);
  // The last group can still take the agent's next read or command: it stays live (scrollback can't change) until the agent says something or ends.
  if (cut < 0 && task.status === "running" && grouped.at(-1)?.kind === "toolGroup") cut = grouped.length - 1;
  return cut < 0 ? { done: grouped, open: [] } : { done: grouped.slice(0, cut), open: grouped.slice(cut) };
}

export function ItemView({ item, width }: { item: Entry; width: number }) {
  switch (item.kind) {
    case "banner":
      return <Banner item={item} />;
    case "user":
      return (
        <Box marginTop={1}>
          <Text color={theme.secondary} backgroundColor={theme.userBg}>
            {"> "}
            {item.text}
          </Text>
        </Box>
      );
    case "assistant":
      return (
        <Box marginTop={1}>
          <Box width={2} flexShrink={0}>
            <Text>⏺</Text>
          </Box>
          <Text>{markdown(item.text, Math.max(20, width - 2))}</Text>
        </Box>
      );
    case "thinking":
      return (
        <Box flexDirection="column" marginTop={1}>
          <Text color={theme.secondary} italic>
            ✻ Thinking…
          </Text>
          <Box paddingLeft={2}>
            <Text color={theme.secondary} italic>
              {item.text}
            </Text>
          </Box>
        </Box>
      );
    case "toolEntry":
      return <ToolEntryView entry={item} />;
    case "toolGroup":
      return <ToolGroupView group={item} />;
    case "tool":
      return (
        <Box marginTop={1}>
          <ToolLine call={item} dot={<Text color={theme.success}>⏺</Text>} />
        </Box>
      );
    case "result":
      return <Hanging dim={!item.isError} color={item.isError ? theme.error : undefined}>{(item.showName && item.name ? `${item.name}: ` : "") + resultPreview(item.name, item.text, item.isError).join("\n")}</Hanging>;
    case "note":
      return <Text color={item.color}>{item.text}</Text>;
    case "error":
      return (
        <Text>
          {panel([chalk.bold.red(item.message), ...(item.hint ? ["", `${chalk.cyan("Tip:")} ${item.hint}`] : [])], { title: chalk.bold.red(`✖ ${item.title}`), color: "red" })}
        </Text>
      );
    case "ansi":
      return <Text>{item.render(width)}</Text>;
    case "shell":
      return (
        <Box flexDirection="column" marginTop={1}>
          <Text>
            <Text color={theme.bash}>! </Text>
            <Text color={theme.secondary}>{item.command}</Text>
          </Text>
          <Hanging color={item.code === 0 ? undefined : theme.error} dim={item.code === 0}>
            {item.output || "(no output)"}
          </Hanging>
        </Box>
      );
  }
}
