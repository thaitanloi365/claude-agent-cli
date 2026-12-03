/** Dialogs that take the prompt's place: the permission question, pickers (/rewind, /resume) and background tasks. */

import { Box, Text, useAnimation, useInput } from "ink";
import React, { useState } from "react";
import type { PermissionChoice, PermissionRequest } from "../permissions.ts";
import { codeLanguage, editDiff, lineOf, shortCount } from "../render.ts";
import { duration, tailFile, taskLabel, type Task, type Tasks } from "../tasks.ts";
import { plural } from "./ItemView.tsx";
import { Select, type Option } from "./Select.tsx";
import { theme } from "./theme.ts";

const TITLES: Record<string, string> = {
  Bash: "Bash command",
  Edit: "Edit file",
  Write: "Create file",
  Read: "Read file",
  WebFetch: "Fetch",
  WebSearch: "Web search",
  NotebookEdit: "Edit notebook",
};

function Details({ name, input }: { name: string; input: Record<string, any> }) {
  if (name === "Bash" && input.command) {
    return (
      <Box flexDirection="column" paddingLeft={2}>
        <Text>{String(input.command)}</Text>
        {input.description ? <Text color={theme.secondary}>{String(input.description)}</Text> : null}
      </Box>
    );
  }
  if (name === "Edit" && input.file_path) {
    const before = String(input.old_string ?? "");
    const { lines } = editDiff(before, String(input.new_string ?? ""), 20, lineOf(String(input.file_path), before), undefined, codeLanguage(String(input.file_path)));
    return (
      <Box flexDirection="column" paddingLeft={2}>
        <Text bold>{String(input.file_path)}</Text>
        {lines.map((line, i) => (
          <Text key={i} wrap="truncate-end">
            {line}
          </Text>
        ))}
      </Box>
    );
  }
  if (name === "Write" && input.file_path) {
    const lines = String(input.content ?? "").split("\n");
    return (
      <Box flexDirection="column" paddingLeft={2}>
        <Text bold>{String(input.file_path)}</Text>
        {lines.slice(0, 12).map((line, i) => (
          <Text key={i} color={theme.secondary} wrap="truncate-end">
            {line}
          </Text>
        ))}
        {lines.length > 12 ? <Text color={theme.secondary}>{`… +${lines.length - 12} lines`}</Text> : null}
      </Box>
    );
  }
  const detail = input.file_path ?? input.pattern ?? input.url ?? input.query;
  return (
    <Box paddingLeft={2}>
      <Text wrap="truncate-end">{detail ? String(detail) : JSON.stringify(input).slice(0, 300)}</Text>
    </Box>
  );
}

export function PermissionDialog({ request, onAnswer }: { request: PermissionRequest; onAnswer: (choice: PermissionChoice) => void }) {
  const name = request.toolName;
  const options: Option<PermissionChoice>[] = [
    { value: "y", label: "Yes" },
    { value: "a", label: `Yes, and don't ask again for ${name} this session` },
    { value: "d", label: "No" },
    { value: "c", label: "No, and tell Claude what to do differently (esc)" },
  ];
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={theme.permission} paddingX={1} marginTop={1}>
      <Text bold color={theme.permission}>
        {TITLES[name] ?? name}
      </Text>
      <Box marginY={1} flexDirection="column">
        <Details name={name} input={request.input as Record<string, any>} />
        {request.reason && request.reason !== "Action requires confirmation" ? (
          <Box paddingLeft={2}>
            <Text color={theme.secondary}>{request.reason}</Text>
          </Box>
        ) : null}
      </Box>
      <Text>Do you want to proceed?</Text>
      <Select options={options} onPick={onAnswer} onCancel={() => onAnswer("c")} />
    </Box>
  );
}

export function PickerDialog<T>({
  title,
  options,
  initial,
  onPick,
}: {
  title: string;
  options: Option<T>[];
  initial?: number;
  onPick: (value: T | null) => void;
}) {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={theme.permission} paddingX={1} marginTop={1}>
      <Text bold color={theme.permission}>
        {title}
      </Text>
      <Box marginTop={1}>
        <Select options={options} initial={initial} onPick={onPick} onCancel={() => onPick(null)} />
      </Box>
      <Text color={theme.secondary}>enter to pick · esc to cancel</Text>
    </Box>
  );
}

const isAgent = (t: Task) => t.type === "local_agent";
const runtime = (t: Task) => duration((t.endedAt || Date.now()) - t.startedAt);
const taskName = (t: Task) => (isAgent(t) ? t.description : t.command || t.description);

/** Claude Code's Background dialog (↓ then Enter): shells and subagents running in the background; Enter shows one. */
export function TasksDialog({ tasks, onStop, onForeground, onClose }: { tasks: Tasks; onStop: (id: string) => void; onForeground: (id: string) => void; onClose: () => void }) {
  useAnimation({ interval: 1000 }); // runtimes and output stay current
  const shells = tasks.background.filter((t) => !isAgent(t));
  const agents = tasks.background.filter(isAgent);
  const rows = [...shells, ...agents];
  const earlier = tasks.earlier;
  const [expanded, setExpanded] = useState(false);
  const picks: (Task | "earlier")[] = [...rows, "earlier", ...(expanded ? earlier : [])];
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState<string | null>(rows.length === 1 ? rows[0]!.id : null); // the only task opens at once, as in Claude Code; ← lists them
  const at = Math.min(index, picks.length - 1);
  const pick = picks[at];
  const shown = open ? tasks.get(open) : undefined;

  useInput((input, key) => {
    if (key.escape) return onClose();
    if (shown) {
      if (key.leftArrow) setOpen(null);
      else if (input === "x" && shown.status === "running") onStop(shown.id);
      else if (input === "f" && isAgent(shown)) onForeground(shown.id);
      else if (key.return || input === " ") onClose();
      return;
    }
    if (key.upArrow) setIndex(Math.max(0, at - 1));
    else if (key.downArrow) setIndex(Math.min(picks.length - 1, at + 1));
    else if (pick === "earlier") {
      if (!key.return || !earlier.length) return;
      setExpanded(!expanded);
      if (!expanded) setIndex(at + 1); // opening it moves to its first agent, as in Claude Code
    } else if (pick && input === "x" && pick.status === "running") onStop(pick.id);
    else if (pick && key.return) {
      if (earlier.includes(pick)) onForeground(pick.id); // a finished agent opens its view, as in Claude Code
      else setOpen(pick.id);
    }
  });

  const hint = (text: string) => (
    <Text italic color={theme.secondary}>
      {text}
    </Text>
  );
  if (shown) {
    const stop = shown.status === "running" ? " · x to stop" : "";
    const parent = shown.parentTaskId ? tasks.get(shown.parentTaskId) : undefined;
    return (
      <Box flexDirection="column" paddingX={2} marginTop={1}>
        <Text bold color={theme.permission}>
          {taskName(shown)}
        </Text>
        {isAgent(shown) ? (
          <>
            <Text color={theme.secondary}>
              {[shown.subagentType, runtime(shown), `${shortCount(shown.tokens)} tokens`, plural(shown.toolUses, "tool"), shown.model].filter(Boolean).join(" · ")}
            </Text>
            <Box flexDirection="column" marginTop={1}>
              <Text bold>Progress</Text>
              {shown.steps.length ? (
                shown.steps.slice(-8).map((step, i, list) => (
                  <Text key={i} wrap="truncate-end" color={i === list.length - 1 ? undefined : theme.secondary}>
                    {`${i === list.length - 1 ? "›" : " "} ${step}`}
                  </Text>
                ))
              ) : (
                <Text color={theme.secondary}>No tool uses yet</Text>
              )}
            </Box>
            <Box flexDirection="column" marginTop={1}>
              <Text bold>Prompt</Text>
              <Text wrap="truncate-end">{shown.prompt.split("\n").slice(0, 6).join("\n")}</Text>
            </Box>
          </>
        ) : (
          <>
            <Text color={theme.secondary}>shell</Text>
            <Box flexDirection="column" marginTop={1}>
              <Text>{`Status:    ${shown.status}`}</Text>
              <Text>{`Runtime:   ${runtime(shown)}`}</Text>
              <Text wrap="truncate-end">{`Command:   ${shown.command || shown.description}`}</Text>
              {parent ? <Text>{`Subagent:  ${parent.subagentType || parent.description} subagent`}</Text> : null}
            </Box>
            <Box flexDirection="column" marginTop={1}>
              <Text bold>Output</Text>
              <Text color={theme.secondary}>{(shown.outputFile && tailFile(shown.outputFile)) || "No output yet"}</Text>
            </Box>
          </>
        )}
        {hint(`← to go back${stop}${isAgent(shown) ? " · f to foreground" : ""} · Enter/Space to close · Esc to close`)}
      </Box>
    );
  }

  const nameWidth = Math.min(40, Math.max(0, ...[...rows, ...(expanded ? earlier : [])].map((t) => taskName(t).length)));
  const fit = (name: string) => (name.length > nameWidth ? name.slice(0, nameWidth - 1) + "…" : name).padEnd(nameWidth);
  const marker = (picked: boolean) => <Text color={theme.permission}>{picked ? "❯ " : "  "}</Text>;
  const row = (t: Task) => {
    const picked = t === pick;
    const parent = t.parentTaskId ? tasks.get(t.parentTaskId) : undefined;
    const extra = isAgent(t) ? t.model : parent ? `${parent.subagentType || parent.description} subagent` : "";
    const name = taskName(t);
    return (
      <Text key={t.id} wrap="truncate-end">
        {marker(picked)}
        <Text color={theme.secondary}>⏺ </Text>
        <Text color={picked ? theme.permission : undefined}>{fit(name)}</Text>
        <Text color={theme.secondary}>{`   ${[t.status, extra].filter(Boolean).join(" · ")}`}</Text>
      </Text>
    );
  };
  const ago = (time: number) => `${duration(Date.now() - time)} ago`;
  const ended = (t: Task) => {
    const picked = t === pick;
    const when = [t.subagentType, t.status === "completed" ? "" : t.status, `started ${ago(t.startedAt)}`, `last active ${ago(t.endedAt || t.startedAt)}`];
    return (
      <Text key={t.id} wrap="truncate-end">
        {marker(picked)}
        <Text color={picked ? theme.permission : undefined}>{`  ${fit(taskName(t))}`}</Text>
        <Text color={theme.secondary}>{`   ${when.filter(Boolean).join(" · ")}`}</Text>
      </Text>
    );
  };
  const actions =
    pick === "earlier"
      ? earlier.length
        ? ` · Enter to ${expanded ? "collapse" : "expand"}`
        : ""
      : `${pick?.status === "running" ? " · x to stop" : ""} · Enter to view`;
  return (
    <Box flexDirection="column" paddingX={2} marginTop={1}>
      <Text bold color={theme.permission}>
        Background
      </Text>
      <Text color={theme.secondary}>{taskLabel(rows)}</Text>
      {/* Headings only when both kinds run, as in Claude Code */}
      {shells.length && agents.length ? <Text bold>{"  Shells"}</Text> : null}
      {shells.map(row)}
      {shells.length && agents.length ? <Text bold>{"  Background agents"}</Text> : null}
      {agents.map(row)}
      <Text bold={expanded}>
        {marker(pick === "earlier")}
        {`${expanded ? "" : "  "}Earlier in this session (${earlier.length})`}
      </Text>
      {expanded ? earlier.map(ended) : null}
      {hint(`↑/↓ to navigate${actions} · Esc to close`)}
    </Box>
  );
}
