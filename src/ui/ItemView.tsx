/** How each transcript item looks: Claude Code's ⏺ / ⎿ layout. */

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { Box, Text } from "ink";
import React from "react";
import { editDiff, lineOf, markdown, panel, resultPreview, shownPath, toolPreview } from "../render.ts";
import { MODE_LABELS } from "../repl.ts";
import { TranscriptBuilder, type Item } from "../stream.ts";
import type { Task } from "../tasks.ts";
import { BILLING_URL } from "../usage.ts";
import { theme } from "./theme.ts";

type ToolItem = Extract<Item, { kind: "tool" }>;
type ResultItem = Extract<Item, { kind: "result" }>;

/** A finished tool call: the call with its result (and any subagent work) under it. */
export type ToolEntry = { kind: "toolEntry"; call: ToolItem; result?: ResultItem; subs: ToolItem[]; status: "running" | "done" | "error" | "stopped" };

export type Entry = Item | ToolEntry;

/** "⏺ Name(args)" with the dot in the status colour. */
export function ToolLine({ call, dot }: { call: ToolItem; dot: React.ReactNode }) {
  return (
    <Box>
      <Box width={2} flexShrink={0}>
        {dot}
      </Box>
      <Text wrap="truncate-end">
        <Text bold>{call.name}</Text>
        <Text color={theme.secondary}>({toolPreview(call.args)})</Text>
      </Text>
    </Box>
  );
}

/** "  ⎿  text": the hanging indent keeps wrapped lines under the text. */
export function Hanging({ children, color, dim }: { children: string; color?: string; dim?: boolean }) {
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

function ResultLines({ entry }: { entry: ToolEntry }) {
  const { call, result } = entry;
  if (!result) return null; // a stopped call: the turn's "Interrupted" line follows it
  if (call.name === "Edit" && !result.isError && "old_string" in call.args) {
    const after = String(call.args.new_string ?? "");
    const { lines: diff, added, removed } = editDiff(String(call.args.old_string ?? ""), after, undefined, lineOf(String(call.args.file_path ?? ""), after));
    return (
      <Box flexDirection="column">
        <Hanging>{`Updated ${shownPath(String(call.args.file_path ?? ""))} with ${plural(added, "addition")} and ${plural(removed, "removal")}`}</Hanging>
        <Box flexDirection="column" paddingLeft={5}>
          {diff.map((line, i) => (
            <Text key={i} wrap="truncate-end">
              {line}
            </Text>
          ))}
        </Box>
      </Box>
    );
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
          const entry: ToolEntry = { kind: "toolEntry", call: item, subs: [], status: "running" };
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
  const cut = entries.findIndex((e) => e.kind === "toolEntry" && e.status === "running");
  return cut < 0 ? { done: entries, open: [] } : { done: entries.slice(0, cut), open: entries.slice(cut) };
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
