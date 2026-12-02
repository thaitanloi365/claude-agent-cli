/** Background shells and subagents, from the SDK's task events, for the footer and the Background dialog (Claude Code's ↓ to manage). */

import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { toolPreview } from "./render.ts";

export type TaskStatus = "running" | "completed" | "failed" | "stopped";

export type Task = {
  id: string;
  type: string; // local_bash, local_agent, …
  description: string;
  summary: string; // the CLI's latest line on what a subagent is doing (agentProgressSummaries)
  subagentType: string;
  prompt: string;
  command: string;
  outputFile: string;
  model: string;
  toolUseId: string;
  parentTaskId: string;
  backgrounded: boolean;
  quiet: boolean; // ambient or skip_transcript: housekeeping, not activity
  status: TaskStatus;
  startedAt: number;
  endedAt: number;
  tokens: number;
  toolUses: number;
  steps: string[]; // a subagent's tool calls, "Bash(sleep 60)"
  inFlight: Map<string, { name: string; at: number }>; // a subagent's tool calls still waiting for their result, by id, with when each began
  // shortcut: kept for the whole session so f can show any agent; cap it if long sessions run many large agents.
  messages: SDKMessage[]; // a subagent's own conversation, as the SDK sent it
};

const STATUS: Record<string, TaskStatus> = { completed: "completed", failed: "failed", killed: "stopped", stopped: "stopped" };

/** 21s, 1m 6s, 2h 5m: Claude Code's durations. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
}

/** Claude Code's name for a set of tasks: "1 shell", "2 background agents", or "3 background tasks" when they are mixed. */
export function taskLabel(list: Task[]): string {
  const type = list.every((t) => t.type === list[0]?.type) ? list[0]?.type : "";
  const word = type === "local_bash" ? "shell" : type === "local_agent" ? "background agent" : "background task";
  return `${list.length} ${word}${list.length === 1 ? "" : "s"}`;
}

/** The last `lines` lines of a file, reading at most its last 16 KB; "" when it is missing. */
export function tailFile(path: string, lines = 10): string {
  try {
    const size = statSync(path).size;
    const length = Math.min(size, 16_384);
    const buffer = Buffer.alloc(length);
    const fd = openSync(path, "r");
    try {
      readSync(fd, buffer, 0, length, size - length);
    } finally {
      closeSync(fd);
    }
    return buffer.toString("utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "";
  }
}

export class Tasks {
  private all = new Map<string, Task>();
  private live = new Set<string>(); // background_tasks_changed: the CLI's own list of what runs in the background
  private seen = new Set<string>(); // every task that was ever listed there
  private calls = new Map<string, { name: string; input: Record<string, unknown> }>();

  private task(id: string): Task {
    let t = this.all.get(id);
    if (!t) {
      t = { id, type: "", description: "", summary: "", subagentType: "", prompt: "", command: "", outputFile: "", model: "", toolUseId: "", parentTaskId: "", backgrounded: false, quiet: false, status: "running", startedAt: Date.now(), endedAt: 0, tokens: 0, toolUses: 0, steps: [], inFlight: new Map(), messages: [] };
      this.all.set(id, t);
    }
    return t;
  }

  /** Live background tasks, oldest first. */
  get background(): Task[] {
    return [...this.live].map((id) => this.all.get(id)!).filter((t) => !t.quiet);
  }

  /** Background subagents that have ended this session; Claude Code's Earlier list leaves out shells, and agents still waiting. */
  get earlier(): Task[] {
    return [...this.seen].filter((id) => !this.live.has(id)).map((id) => this.all.get(id)!).filter((t) => !t.quiet && t.type === "local_agent" && !this.waitingOn(t));
  }

  /** Subagents whose turn has ended while their own background work runs: the CLI wakes them when it lands. */
  get held(): Task[] {
    return [...this.all.values()].filter((t) => !this.live.has(t.id) && this.waitingOn(t));
  }

  /** Why a held subagent waits, as Claude Code words it ("waiting on 1 shell, 2 subagents"), and since when; null when it is not held. */
  waitingOn(agent: Task): { label: string; since: number } | null {
    if (agent.type !== "local_agent" || agent.status === "running") return null;
    const mine = [...this.all.values()].filter((t) => t.parentTaskId === agent.id && (this.live.has(t.id) || this.waitingOn(t)));
    const shells = mine.filter((t) => t.type === "local_bash");
    const agents = mine.filter((t) => t.type === "local_agent");
    if (!mine.length) return null;
    const parts = [shells.length ? taskLabel(shells) : "", agents.length ? `${agents.length} subagent${agents.length === 1 ? "" : "s"}` : ""];
    return { label: `waiting on ${parts.filter(Boolean).join(", ")}`, since: Math.min(...mine.map((t) => t.startedAt)) };
  }

  get(id: string): Task | undefined {
    return this.all.get(id);
  }

  /** The CLI process ended: its tasks went with it. */
  reset(): void {
    this.live.clear();
  }

  /** Feeds one SDK message; returns the transcript line for a background task that just ended, or null. */
  /** Claude Code's idle subagent: still running, but every call it waits on is a subagent of its own. */
  idle(t: Task): boolean {
    return t.status === "running" && t.inFlight.size > 0 && [...t.inFlight.values()].every((c) => c.name === "Agent");
  }

  handle(msg: SDKMessage): string | null {
    const m = msg as any;
    const parent = m.parent_tool_use_id ? [...this.all.values()].find((t) => t.toolUseId === m.parent_tool_use_id) : undefined;
    if (parent && (m.type === "assistant" || m.type === "user")) parent.messages.push(msg);
    if (m.type === "assistant") {
      for (const b of m.message?.content ?? []) {
        if (b.type !== "tool_use") continue;
        this.calls.set(b.id, { name: b.name, input: b.input ?? {} });
        parent?.steps.push(`${b.name}(${toolPreview(b.input ?? {})})`);
        parent?.inFlight.set(b.id, { name: b.name, at: Date.now() });
      }
    } else if (m.type === "user") {
      for (const b of Array.isArray(m.message?.content) ? m.message.content : []) if (b.type === "tool_result") parent?.inFlight.delete(b.tool_use_id);
      const r = m.tool_use_result;
      if (r?.backgroundTaskId) this.task(r.backgroundTaskId).outputFile = r.backgroundOutputPath ?? "";
      if (r?.agentId) Object.assign(this.task(r.agentId), { model: r.resolvedModel ?? "", outputFile: r.outputFile ?? "" });
    } else if (m.type === "system") {
      return this.system(m);
    }
    return null;
  }

  private system(m: any): string | null {
    if (m.subtype === "background_tasks_changed") {
      this.live = new Set((m.tasks ?? []).map((e: any) => e.task_id));
      for (const e of m.tasks ?? []) {
        const t = this.task(e.task_id);
        t.type ||= e.task_type ?? "";
        t.description ||= e.description ?? "";
        t.subagentType ||= e.subagent_type ?? "";
        t.parentTaskId ||= e.parent_task_id ?? "";
        t.quiet = Boolean(e.ambient);
        t.backgrounded = true;
        this.seen.add(e.task_id);
      }
      return null;
    }
    if (!m.task_id || !String(m.subtype).startsWith("task_")) return null;
    const t = this.task(m.task_id);
    if (m.subtype === "task_started") {
      const call = this.calls.get(m.tool_use_id);
      Object.assign(t, {
        type: m.task_type ?? t.type,
        description: m.description ?? t.description,
        subagentType: m.subagent_type ?? t.subagentType,
        prompt: m.prompt ?? t.prompt,
        command: call?.name === "Bash" ? String(call.input.command ?? "") : t.command,
        toolUseId: m.tool_use_id ?? t.toolUseId,
        parentTaskId: m.parent_task_id ?? t.parentTaskId,
        backgrounded: t.backgrounded || Boolean(m.is_backgrounded),
        quiet: Boolean(m.ambient || m.skip_transcript),
        status: "running",
        startedAt: Date.now(),
      });
    } else if (m.subtype === "task_progress") {
      if (m.summary) t.summary = m.summary; // not m.description: that names the latest tool call, which Claude Code's row never shows
      t.tokens = m.usage?.total_tokens ?? t.tokens;
      t.toolUses = m.usage?.tool_uses ?? t.toolUses;
    } else if (m.subtype === "task_updated") {
      const p = m.patch ?? {};
      if (p.is_backgrounded) t.backgrounded = true;
      if (STATUS[p.status]) Object.assign(t, { status: STATUS[p.status], endedAt: t.endedAt || Date.now() });
    } else if (m.subtype === "task_notification") {
      Object.assign(t, { status: STATUS[m.status] ?? "completed", endedAt: t.endedAt || Date.now() });
      t.tokens = m.usage?.total_tokens ?? t.tokens;
      t.toolUses = m.usage?.tool_uses ?? t.toolUses;
      // Only what Claude backgrounded from the main thread gets a line, as in Claude Code; a held agent has not finished.
      if (!t.backgrounded || t.parentTaskId || m.owned_by_subagent || t.quiet || m.skip_transcript || this.waitingOn(t)) return null;
      const verb = t.status === "completed" ? "finished" : t.status;
      if (t.type === "local_agent") return `Agent "${t.description}" ${verb} · ${duration(m.usage?.duration_ms ?? t.endedAt - t.startedAt)}`;
      // A stopped shell's summary is only its description; a finished one's carries the exit code.
      return t.status !== "stopped" && m.summary ? m.summary : `Background command "${t.description}" ${verb}`;
    }
    return null;
  }
}
