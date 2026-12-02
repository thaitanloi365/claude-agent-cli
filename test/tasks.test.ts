import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resultPreview } from "../src/render.ts";
import { duration, tailFile, taskLabel, Tasks } from "../src/tasks.ts";
import { agentTranscript, collapsedAs, groupSummary, type ToolEntry } from "../src/ui/ItemView.tsx";

const sys = (subtype: string, fields: Record<string, unknown>) => ({ type: "system", subtype, ...fields }) as any;
const call = (id: string, name: string, input: Record<string, unknown>, parent: string | null = null) =>
  ({ type: "assistant", parent_tool_use_id: parent, message: { content: [{ type: "tool_use", id, name, input }] } }) as any;
const shell = { task_id: "b1", task_type: "local_bash", description: "Sleep a while" };
const agent = { task_id: "a1", task_type: "local_agent", subagent_type: "general-purpose", description: "Wait a bit" };

// The order the CLI sent them in a recorded run: a background shell, a background agent, and the agent's own foreground shell.
function recorded(tasks: Tasks) {
  const lines: (string | null)[] = [];
  const feed = (m: any) => lines.push(tasks.handle(m));
  feed(call("t1", "Bash", { command: "sleep 40", run_in_background: true }));
  feed(call("t2", "Agent", { description: "Wait a bit", prompt: "Run sleep 15", run_in_background: true }));
  feed(sys("background_tasks_changed", { tasks: [shell] }));
  feed(sys("task_started", { ...shell, tool_use_id: "t1", is_backgrounded: true }));
  feed({ type: "user", tool_use_result: { backgroundTaskId: "b1", backgroundOutputPath: "/tmp/b1.output" } });
  feed(sys("background_tasks_changed", { tasks: [shell, agent] }));
  feed(sys("task_started", { ...agent, tool_use_id: "t2", is_backgrounded: true, prompt: "Run sleep 15" }));
  feed({ type: "user", tool_use_result: { agentId: "a1", resolvedModel: "claude-sonnet-5-5" } });
  feed(call("t3", "Bash", { command: "sleep 15" }, "t2"));
  feed(sys("task_progress", { task_id: "a1", description: "Running sleep 15", usage: { total_tokens: 8150, tool_uses: 1, duration_ms: 1474 } }));
  feed(sys("task_started", { task_id: "b2", task_type: "local_bash", tool_use_id: "t3", description: "sleep 15", is_backgrounded: false, parent_task_id: "a1" }));
  feed(sys("task_notification", { task_id: "b2", owned_by_subagent: true, status: "completed", summary: "sleep 15" }));
  return { lines, feed };
}

describe("Tasks", () => {
  test("tracks the background shell and agent from the CLI's task events", () => {
    const tasks = new Tasks();
    const { lines } = recorded(tasks);
    expect(lines.every((l) => l === null)).toBe(true); // a subagent's own shell gets no line
    expect(tasks.background.map((t) => t.id)).toEqual(["b1", "a1"]);
    // Named as Claude Code names them: by kind when they are all one kind.
    const [b1, a1] = tasks.background as [any, any];
    expect([taskLabel([b1]), taskLabel([b1, b1]), taskLabel([a1]), taskLabel([a1, a1]), taskLabel([b1, a1]), taskLabel([])]).toEqual(["1 shell", "2 shells", "1 background agent", "2 background agents", "2 background tasks", "0 background tasks"]);
    const [sh, ag] = tasks.background;
    expect(sh).toMatchObject({ command: "sleep 40", outputFile: "/tmp/b1.output", status: "running" });
    expect(ag).toMatchObject({ subagentType: "general-purpose", summary: "", tokens: 8150, toolUses: 1, model: "claude-sonnet-5-5", prompt: "Run sleep 15", steps: ["Bash(sleep 15)"] });
  });

  test("a finished background task leaves the list with Claude Code's line", () => {
    const tasks = new Tasks();
    const { lines, feed } = recorded(tasks);
    feed(sys("task_updated", { task_id: "a1", patch: { status: "completed" } }));
    feed(sys("task_notification", { task_id: "a1", status: "completed", summary: "done", usage: { total_tokens: 8802, tool_uses: 1, duration_ms: 66_000 } }));
    feed(sys("background_tasks_changed", { tasks: [shell] }));
    feed(sys("task_notification", { task_id: "b1", status: "completed", summary: 'Background command "Sleep a while" completed (exit code 0)' }));
    feed(sys("background_tasks_changed", { tasks: [] }));
    expect(lines.filter(Boolean)).toEqual(['Agent "Wait a bit" finished · 1m 6s', 'Background command "Sleep a while" completed (exit code 0)']);
    expect(tasks.background).toEqual([]);
    expect(tasks.earlier.map((t) => [t.id, t.status])).toEqual([["a1", "completed"]]); // agents only, as in Claude Code
  });

  test("a subagent's progress summary is kept; a progress event without one leaves it", () => {
    const tasks = new Tasks();
    const { feed } = recorded(tasks);
    feed(sys("task_progress", { task_id: "a1", description: "Running sleep 15", summary: "Polling task output for completion", usage: { total_tokens: 9000, tool_uses: 2, duration_ms: 30_000 } }));
    feed(sys("task_progress", { task_id: "a1", description: "Running cat out.txt", usage: { total_tokens: 9100, tool_uses: 3, duration_ms: 31_000 } }));
    expect(tasks.get("a1")).toMatchObject({ summary: "Polling task output for completion", tokens: 9100, toolUses: 3 });
  });

  test("an agent whose turn ended while its own shell runs is held: waiting, not finished, until it wakes", () => {
    // As recorded: the agent backgrounds a shell and ends its turn; the CLI marks it completed and drops it from the live list.
    const tasks = new Tasks();
    const lines: (string | null)[] = [];
    const feed = (m: any) => lines.push(tasks.handle(m));
    const own = { task_id: "b9", task_type: "local_bash", description: "Sleep 30 seconds in background", parent_task_id: "a1" };
    feed(sys("background_tasks_changed", { tasks: [agent] }));
    feed(sys("task_started", { ...agent, tool_use_id: "t2", is_backgrounded: true }));
    feed(sys("background_tasks_changed", { tasks: [agent, own] }));
    feed(sys("task_started", { ...own, owned_by_subagent: true, tool_use_id: "t5", is_backgrounded: true }));
    feed(sys("task_updated", { task_id: "a1", patch: { status: "completed" } }));
    feed(sys("task_notification", { task_id: "a1", status: "completed", summary: "Ending my turn", usage: { total_tokens: 8991, tool_uses: 1, duration_ms: 2287 } }));
    feed(sys("background_tasks_changed", { tasks: [own] }));
    expect(lines.filter(Boolean)).toEqual([]);
    expect(tasks.held.map((t) => t.id)).toEqual(["a1"]);
    expect(tasks.waitingOn(tasks.get("a1")!)?.label).toBe("waiting on 1 shell");
    expect(tasks.earlier).toEqual([]);
    // The shell lands and wakes the agent: a new run of the same task, then it really finishes.
    feed(sys("task_notification", { task_id: "b9", owned_by_subagent: true, status: "completed", summary: "done" }));
    feed(sys("background_tasks_changed", { tasks: [agent] }));
    feed(sys("task_started", { ...agent, tool_use_id: "t2", is_backgrounded: true }));
    expect(tasks.held).toEqual([]);
    expect(tasks.background.map((t) => [t.id, t.status])).toEqual([["a1", "running"]]);
    feed(sys("task_notification", { task_id: "a1", status: "completed", summary: "done", usage: { total_tokens: 9500, tool_uses: 1, duration_ms: 4000 } }));
    feed(sys("background_tasks_changed", { tasks: [] }));
    expect(lines.filter(Boolean)).toEqual(['Agent "Wait a bit" finished · 4s']);
    expect(tasks.earlier.map((t) => t.id)).toEqual(["a1"]);
  });

  test("an agent whose only calls in flight are its own subagents is idle, as Claude Code counts it", () => {
    const tasks = new Tasks();
    const { feed } = recorded(tasks); // a1 ran Bash t3 and got its result
    const a1 = tasks.get("a1")!;
    const result = (id: string) => ({ type: "user", parent_tool_use_id: "t2", message: { content: [{ type: "tool_result", tool_use_id: id, content: "" }] } });
    feed({ type: "user", parent_tool_use_id: "t2", message: { content: [{ type: "tool_result", tool_use_id: "t3", content: "" }] } });
    expect(tasks.idle(a1)).toBe(false);
    feed(call("t6", "Agent", { description: "Nested" }, "t2"));
    expect(tasks.idle(a1)).toBe(true);
    feed(call("t7", "Bash", { command: "ls" }, "t2"));
    expect(tasks.idle(a1)).toBe(false); // busy with a tool of its own too
    feed(result("t7"));
    expect(tasks.idle(a1)).toBe(true);
    feed(result("t6"));
    expect(tasks.idle(a1)).toBe(false);
  });

  test("an agent's own conversation becomes its transcript; its last group of calls stays live until the agent says something or ends", () => {
    const tasks = new Tasks();
    const { feed } = recorded(tasks); // a1 called Bash t3
    const a1 = tasks.get("a1")!;
    const steps = (entries: any[]) => entries.map((e) => (e.kind === "toolGroup" ? e.calls.map((c: ToolEntry) => `${c.call.args.command} ${c.status}`) : e.kind));
    expect(steps(agentTranscript(a1, true).open)).toEqual([["sleep 15 running"]]);
    expect(agentTranscript(a1, true).open[0]).toMatchObject({ calls: [{ startedAt: a1.inFlight.get("t3")!.at }] });
    feed({ type: "user", parent_tool_use_id: "t2", message: { content: [{ type: "tool_result", tool_use_id: "t3", content: "" }] } });
    expect(steps(agentTranscript(a1, true).open)).toEqual([["sleep 15 done"]]); // the agent's next command may join it
    feed({ type: "assistant", parent_tool_use_id: "t2", message: { content: [{ type: "text", text: "Now the second one." }] } });
    feed(call("t9", "Bash", { command: "sleep 99" }, "t2"));
    let view = agentTranscript(a1, true);
    expect(steps(view.done)).toEqual(["user", ["sleep 15 done"], "assistant"]);
    expect(steps(view.open)).toEqual([["sleep 99 running"]]);
    feed(sys("task_notification", { task_id: "a1", status: "stopped", summary: "", usage: { total_tokens: 1, tool_uses: 2, duration_ms: 1000 } }));
    view = agentTranscript(a1, true);
    expect(view.open).toEqual([]);
    expect(steps(view.done).at(-1)).toEqual(["sleep 99 stopped"]);
  });

  test("reads, searches, listings and shell commands are counted in Claude Code's words", () => {
    const tool = (name: string, args: Record<string, unknown>) => ({ kind: "tool", id: JSON.stringify(args), name, args, parentId: null }) as const;
    const bash = (command: string) => tool("Bash", { command });
    const commands = ["ls -la src", "cat a | head -5", "grep -rn x . 2>/dev/null", "find . -name '*.ts'", "echo hi && wc -l a", "sleep 20", "cat a > b", "find . -delete", "cd src && ls", "npm test"];
    expect(commands.map((c) => collapsedAs(bash(c)))).toEqual(["list", "read", "search", "search", "read", "shell", "shell", "shell", "shell", "shell"]);
    expect([collapsedAs(tool("Edit", {})), collapsedAs(tool("Agent", {})), collapsedAs(tool("Glob", {}))]).toEqual([null, null, "search"]);
    const entry = (call: ReturnType<typeof tool>): ToolEntry => ({ kind: "toolEntry", call, subs: [], status: "done" });
    const read = (path: string) => entry(tool("Read", { file_path: path }));
    expect(groupSummary([read("a"), read("a"), read("b"), entry(bash("sleep 1"))], false)).toBe("Read 2 files, ran 1 shell command"); // a file read twice counts once
    expect(groupSummary([entry(bash("ls")), entry(bash("sleep 20")), entry(bash("sleep 20"))], true)).toBe("Listing 1 directory, running 2 shell commands");
    expect(groupSummary([entry(tool("Grep", { pattern: "x" })), entry(bash("ls a")), entry(bash("ls b"))], false)).toBe("Searched for 1 pattern, listed 2 directories");
  });

  test("a stopped agent says so; a lost connection empties the list", () => {
    const tasks = new Tasks();
    const { lines, feed } = recorded(tasks);
    feed(sys("task_notification", { task_id: "a1", status: "stopped", summary: "", usage: { total_tokens: 1, tool_uses: 0, duration_ms: 5000 } }));
    expect(lines.at(-1)).toBe('Agent "Wait a bit" stopped · 5s');
    feed(sys("task_notification", { task_id: "b1", status: "stopped", summary: "Sleep a while" }));
    expect(lines.at(-1)).toBe('Background command "Sleep a while" stopped');
    tasks.reset();
    expect(tasks.background).toEqual([]);
  });
});

test("durations, file tails and backgrounded results read as in Claude Code", () => {
  expect([duration(21_400), duration(66_000), duration(7_500_000)]).toEqual(["21s", "1m 6s", "2h 5m"]);
  const file = join(mkdtempSync(join(tmpdir(), "cagent-")), "out");
  writeFileSync(file, Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") + "\n");
  expect(tailFile(file, 2)).toBe("line 28\nline 29");
  expect(tailFile(join(file, "missing"))).toBe("");
  expect(resultPreview("Bash", "Command running in background with ID: b1. Output is being written to: /tmp/x", false)).toEqual(["Running in the background (↓ to manage)"]);
  expect(resultPreview("Agent", "Async agent launched successfully.\nagentId: a1", false)).toEqual(["Backgrounded agent (↓ to manage)"]);
});
