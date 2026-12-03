/** Saved conversations: listing them for /resume and --continue, and finding the prompts /rewind offers. */

import { getSessionInfo, getSessionMessages, listSessions, type SDKSessionInfo, type SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { loadConfig } from "./config.ts";
import { shortDate, table } from "./render.ts";

/** Transcripts live in cagent's own Claude home, and the SDK finds them through CLAUDE_CONFIG_DIR. */
function useCagentHome(): void {
  process.env.CLAUDE_CONFIG_DIR = loadConfig().claude_home;
}

export async function getSessions(directory = process.cwd(), limit = 15): Promise<SDKSessionInfo[]> {
  useCagentHome();
  try {
    return await listSessions({ dir: directory, limit });
  } catch {
    return [];
  }
}


const oneLine = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");

/** The session's title: its /rename title, the title the CLI wrote for it, or its first prompt. */
export async function sessionTitle(sessionId: string, directory: string): Promise<string | null> {
  useCagentHome();
  const info = await getSessionInfo(sessionId, { dir: directory }).catch(() => undefined);
  return info?.summary ? oneLine(info.summary) : null;
}

/** 'Oct 25 14:02 · fix the login bug', for the /resume menu. */
export function sessionLabel(s: SDKSessionInfo): string {
  const title = oneLine(s.customTitle || s.firstPrompt || s.summary || "Interactive conversation");
  return `${shortDate(s.lastModified || s.createdAt || 0)} · ${title.slice(0, 70)}`;
}

export type Prompt = {
  uuid: string; // what rewindFiles takes
  before: string | null; // the entry just before it, where a conversation rewind cuts; null for the first prompt
  text: string;
};

/** The summary the CLI puts in place of a compacted conversation's earlier turns. */
export const isCompactSummary = (content: unknown) => typeof content === "string" && content.startsWith("This session is being continued from a previous conversation");

/** What the user typed in a transcript user entry; null for tool results and entries the CLI injects. */
export function typedText(content: unknown): string | null {
  if (Array.isArray(content)) {
    if (content.some((block) => block?.type === "tool_result")) return null;
    const texts = content.filter((block) => block?.type === "text").map((block) => String(block.text ?? ""));
    content = texts.length ? texts[texts.length - 1] : "(image)"; // a pending note goes first, the typed text last
  }
  // shortcut: injected entries are spotted by their markers, so a prompt typed as "<tag>…" is skipped too.
  if (typeof content !== "string" || content.startsWith("<") || content.startsWith("[Request interrupted") || isCompactSummary(content)) return null;
  return content;
}

/** A session's current conversation, oldest first. */
export async function sessionMessages(sessionId: string, directory: string): Promise<SessionMessage[]> {
  useCagentHome();
  return getSessionMessages(sessionId, { dir: directory });
}

/** The user's prompts in a session's current conversation, oldest first. */
export async function listPrompts(sessionId: string, directory: string): Promise<Prompt[]> {
  const messages = await sessionMessages(sessionId, directory);
  const prompts: Prompt[] = [];
  messages.forEach((msg, i) => {
    const text = msg.type === "user" ? typedText((msg.message as any)?.content) : null;
    if (text !== null) prompts.push({ uuid: msg.uuid, before: i ? messages[i - 1]!.uuid : null, text });
  });
  return prompts;
}

export function renderSessionsTable(sessions: SDKSessionInfo[]): string {
  const rows = sessions.length
    ? sessions.map((s) => {
        let summary = oneLine(s.customTitle || s.firstPrompt || s.summary || "Interactive conversation");
        if (summary.length > 45) summary = summary.slice(0, 42) + "...";
        const when = s.createdAt || s.lastModified;
        return [chalk.bold.yellow(s.sessionId), chalk.dim(when ? shortDate(when) : "-"), chalk.green(s.gitBranch || "-"), summary];
      })
    : [["-", "-", "-", "No recorded sessions found in this workspace."]];
  return table("Saved Agent Sessions", ["Session ID", "Created / Modified", "Branch", "Summary / First Prompt"], rows);
}

export { oneLine };
