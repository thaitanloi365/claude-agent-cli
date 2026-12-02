/** An arrow-key or number menu, as Claude Code's dialogs use. Esc picks `cancel` when given. */

import { Box, Text, useInput } from "ink";
import React, { useState } from "react";
import { theme } from "./theme.ts";

export type Option<T> = { value: T; label: string; hint?: string };

export function Select<T>({
  options,
  initial = 0,
  onPick,
  onCancel,
  visible = 10,
  color = theme.permission,
}: {
  options: Option<T>[];
  initial?: number;
  onPick: (value: T) => void;
  onCancel?: () => void;
  visible?: number;
  color?: string;
}) {
  const [index, setIndex] = useState(Math.min(Math.max(0, initial), options.length - 1));

  useInput((input, key) => {
    if (key.upArrow || (key.ctrl && input === "p")) setIndex((i) => (i - 1 + options.length) % options.length);
    else if (key.downArrow || (key.ctrl && input === "n") || (key.tab && !key.shift)) setIndex((i) => (i + 1) % options.length);
    else if (key.return) onPick(options[index]!.value);
    else if (key.escape || (key.ctrl && input === "c")) onCancel?.();
    else if (/^[1-9]$/.test(input) && Number(input) <= options.length) onPick(options[Number(input) - 1]!.value);
  });

  // Keep the highlighted option in a window of `visible` rows.
  const start = Math.min(Math.max(0, index - Math.floor(visible / 2)), Math.max(0, options.length - visible));
  const shown = options.slice(start, start + visible);
  return (
    <Box flexDirection="column">
      {start > 0 && <Text color={theme.secondary}>{"  ↑ more"}</Text>}
      {shown.map((option, i) => {
        const n = start + i;
        const active = n === index;
        return (
          <Text key={n} wrap="truncate-end">
            <Text color={active ? color : undefined}>{active ? "❯ " : "  "}</Text>
            <Text color={active ? color : theme.secondary}>{`${n + 1}. `}</Text>
            <Text color={active ? color : undefined}>{option.label}</Text>
            {option.hint ? <Text color={theme.secondary}>{`  ${option.hint}`}</Text> : null}
          </Text>
        );
      })}
      {start + visible < options.length && <Text color={theme.secondary}>{"  ↓ more"}</Text>}
    </Box>
  );
}
