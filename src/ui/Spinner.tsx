/** The working indicator above the prompt: "✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt)". */

import { Box, Text, useAnimation } from "ink";
import React, { useMemo } from "react";
import { shortCount } from "../render.ts";
import { theme } from "./theme.ts";

const GLYPHS = ["·", "✢", "✳", "✶", "✻", "✽"];
const FRAMES = [...GLYPHS, ...[...GLYPHS].reverse()];

export const VERBS = [
  "Thinking", "Working", "Pondering", "Brewing", "Tinkering", "Crafting", "Mulling", "Noodling",
  "Percolating", "Cooking", "Weaving", "Computing", "Untangling", "Hatching", "Conjuring", "Whittling",
];

/** `hint` ends the parenthesis ("esc to interrupt"); an agent's view has none, as in Claude Code. */
export function Spinner({ startedAt, tokens, hint }: { startedAt: number; tokens: number; hint?: string }) {
  const { frame } = useAnimation({ interval: 120 });
  const verb = useMemo(() => VERBS[Math.floor(Math.random() * VERBS.length)]!, [startedAt]);
  const seconds = Math.floor((Date.now() - startedAt) / 1000);
  // A light band moves across the verb, like Claude Code's shimmer.
  const band = frame % (verb.length + 6);
  return (
    <Box marginTop={1}>
      <Text color={theme.claude}>{FRAMES[frame % FRAMES.length]} </Text>
      <Text>
        {[...`${verb}…`].map((ch, i) => (
          <Text key={i} color={Math.abs(i - band) <= 1 ? theme.shimmer : theme.claude}>
            {ch}
          </Text>
        ))}
      </Text>
      <Text color={theme.secondary}>
        {` (${seconds}s`}
        {tokens > 0 ? ` · ↓ ${shortCount(tokens)} tokens` : ""}
        {hint ? ` · ${hint})` : ")"}
      </Text>
    </Box>
  );
}
