/** Dialogs that take the prompt's place: the permission question and pickers (/rewind, /resume). */

import { Box, Text } from "ink";
import React from "react";
import type { PermissionChoice, PermissionRequest } from "../permissions.ts";
import { editDiff, lineOf } from "../render.ts";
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
    const { lines } = editDiff(before, String(input.new_string ?? ""), 20, lineOf(String(input.file_path), before));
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
