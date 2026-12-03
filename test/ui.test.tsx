import { describe, expect, mock, test } from "bun:test";
import { render } from "ink-testing-library";
import React, { useState } from "react";
import { stripVTControlCharacters } from "node:util";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentSession } from "../src/agent.ts";
import { defaultConfig } from "../src/config.ts";
import { App, askBridge } from "../src/ui/App.tsx";
import * as ed from "../src/ui/editor.ts";
import { findInHistory, PromptInput, type PromptKeys } from "../src/ui/PromptInput.tsx";
import { fakeSdk, result, tick } from "./fake.ts";

const KEYS = { enter: "\r", esc: "\x1b", tab: "\t", shiftTab: "\x1b[Z", up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", ctrlC: "\x03", ctrlJ: "\n", optEnter: "\x1b\r", backspace: "\x7f" };

describe("editor", () => {
  test("inserts, deletes and moves by word and line", () => {
    let b = ed.insert(ed.empty, "hello world");
    expect(ed.deleteWordBefore(b)).toEqual({ text: "hello ", cursor: 6 });
    expect(ed.wordLeft(b).cursor).toBe(6);
    b = ed.insert(b, "\nsecond");
    expect(ed.position(b)).toEqual({ row: 1, col: 6, rows: 2 });
    expect(ed.vertical(b, -1)).toEqual({ text: b.text, cursor: 6 });
    expect(ed.vertical(b, 1)).toBeNull();
    expect(ed.lineStart(b).cursor).toBe(12);
    expect(ed.killToLineStart(b)).toEqual({ text: "hello world\n", cursor: 12 });
    expect(ed.backspace(ed.at("a😀"))).toEqual({ text: "a", cursor: 1 });
  });

  test("history search finds the newest match, then older ones", () => {
    const history = ["git status", "make test", "git push"];
    expect(findInHistory(history, "git", 0)).toBe("git push");
    expect(findInHistory(history, "git", 1)).toBe("git status");
    expect(findInHistory(history, "nope", 0)).toBeUndefined();
  });
});

function Harness(props: Partial<PromptKeys> & { suggestion?: string; history?: string[]; initial?: string }) {
  const [buffer, setBuffer] = useState(ed.at(props.initial ?? ""));
  const noop = () => {};
  return (
    <PromptInput
      buffer={buffer}
      setBuffer={setBuffer}
      placeholder="Try it"
      suggestion={props.suggestion ?? ""}
      history={props.history ?? []}
      source={{ sdkCommands: [], models: [], files: () => ["calc.py", "src/app.ts"] }}
      isActive
      width={60}
      onSubmit={props.onSubmit ?? noop}
      onCycleMode={props.onCycleMode ?? noop}
      onRewind={props.onRewind ?? noop}
      onInterrupt={props.onInterrupt ?? (() => false)}
      onCtrlC={props.onCtrlC ?? noop}
      onExit={props.onExit ?? noop}
      onPasteImage={props.onPasteImage ?? (() => null)}
      onToggleShortcuts={props.onToggleShortcuts ?? noop}
    />
  );
}

async function type(stdin: { write(s: string): void }, ...chunks: string[]) {
  for (const chunk of chunks) {
    stdin.write(chunk);
    await tick(chunk === KEYS.esc ? 60 : 5); // a lone Esc waits out the escape-sequence timeout
  }
}

describe("PromptInput", () => {
  test("Enter sends; Ctrl+J, Option+Enter and a trailing backslash add lines", async () => {
    const onSubmit = mock((_: string) => {});
    const { stdin } = render(<Harness onSubmit={onSubmit} />);
    await type(stdin, "a", KEYS.ctrlJ, "b", KEYS.optEnter, "c\\", KEYS.enter, "d", KEYS.enter);
    expect(onSubmit).toHaveBeenCalledWith("a\nb\nc\nd");
  });

  test("text and Enter arriving in one chunk still sends", async () => {
    const onSubmit = mock((_: string) => {});
    const { stdin } = render(<Harness onSubmit={onSubmit} />);
    await type(stdin, "fix it\r");
    expect(onSubmit).toHaveBeenCalledWith("fix it");
  });

  test("Tab or Right on an empty prompt takes the suggestion", async () => {
    for (const key of [KEYS.tab, KEYS.right]) {
      const onSubmit = mock((_: string) => {});
      const { stdin, lastFrame } = render(<Harness suggestion="run the tests" onSubmit={onSubmit} />);
      expect(lastFrame()).toContain("Try it");
      await type(stdin, key, KEYS.enter);
      expect(onSubmit).toHaveBeenCalledWith("run the tests");
    }
  });

  test("the / menu shows commands; Enter runs the top match", async () => {
    const onSubmit = mock((_: string) => {});
    const { stdin, lastFrame } = render(<Harness onSubmit={onSubmit} />);
    await type(stdin, "/he");
    expect(lastFrame()).toContain("Show commands and shortcuts");
    await type(stdin, KEYS.enter);
    expect(onSubmit).toHaveBeenCalledWith("/help");
  });

  test("Enter on an @file picks it without sending", async () => {
    const onSubmit = mock((_: string) => {});
    const { stdin, lastFrame } = render(<Harness onSubmit={onSubmit} />);
    await type(stdin, "read @cal", KEYS.enter);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(lastFrame()).toContain("read @calc.py");
  });

  test("Esc Esc on an empty prompt opens rewind; with text it clears", async () => {
    const onRewind = mock(() => {});
    const { stdin, lastFrame } = render(<Harness onRewind={onRewind} />);
    await type(stdin, KEYS.esc, KEYS.esc);
    expect(onRewind).toHaveBeenCalledTimes(1);
    await type(stdin, "draft", KEYS.esc, KEYS.esc);
    expect(lastFrame()).not.toContain("draft");
  });

  test("Esc while Claude works interrupts instead", async () => {
    const onRewind = mock(() => {});
    const onInterrupt = mock(() => true);
    const { stdin } = render(<Harness onRewind={onRewind} onInterrupt={onInterrupt} />);
    await type(stdin, KEYS.esc, KEYS.esc);
    expect(onInterrupt).toHaveBeenCalledTimes(2);
    expect(onRewind).not.toHaveBeenCalled();
  });

  test("Shift+Tab cycles the mode; Ctrl+V attaches an image", async () => {
    const onCycleMode = mock(() => {});
    const { stdin, lastFrame } = render(<Harness onCycleMode={onCycleMode} onPasteImage={() => "[Image #1]"} />);
    await type(stdin, KEYS.shiftTab, "\x16");
    expect(onCycleMode).toHaveBeenCalledTimes(1);
    expect(lastFrame()).toContain("[Image #1]");
  });

  test("Up and Down browse history, keeping the draft", async () => {
    const onSubmit = mock((_: string) => {});
    const { stdin, lastFrame } = render(<Harness history={["one", "two"]} onSubmit={onSubmit} />);
    await type(stdin, "dr", KEYS.up);
    expect(lastFrame()).toContain("two");
    await type(stdin, KEYS.up, KEYS.down, KEYS.down);
    expect(lastFrame()).toContain("dr");
    await type(stdin, KEYS.up, KEYS.up, KEYS.enter);
    expect(onSubmit).toHaveBeenCalledWith("one");
  });

  test("Ctrl+R searches history", async () => {
    const onSubmit = mock((_: string) => {});
    const { stdin } = render(<Harness history={["git status", "make test"]} onSubmit={onSubmit} />);
    await type(stdin, "\x12", "mak", KEYS.enter);
    expect(onSubmit).toHaveBeenCalledWith("make test");
  });
});

describe("App", () => {
  function app(reply: Parameters<typeof fakeSdk>[0]) {
    const sdk = fakeSdk(reply);
    const bridge = askBridge();
    const session = new AgentSession({ config: { ...defaultConfig(), claude_settings_path: null }, apiKey: "k", cwd: "/tmp", query: sdk.query, ask: bridge.ask, permissionMode: "ask" });
    const view = render(<App session={session} bridge={bridge} interactive />);
    return { sdk, session, ...view };
  }

  test("a turn shows the prompt, the tool call with its result, the reply and its cost", async () => {
    const { stdin, lastFrame, frames, session } = app(() => [
      { type: "system", subtype: "init", session_id: "s1" } as any,
      { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "t1", name: "WebFetch", input: { url: "https://example.test" } }] } } as any,
      { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "calc.py" }] } } as any,
      { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Done **now**." }] } } as any,
      result({ total_cost_usd: 0.0123 }),
    ]);
    await tick(30);
    await type(stdin, "list files", KEYS.enter);
    await tick(30);
    const screen = frames.join("\n");
    expect(screen).toContain("> list files");
    expect(screen).toContain("WebFetch(https://example.test)");
    expect(screen).toContain("⎿  calc.py");
    expect(screen).toContain("Done now.");
    expect(screen).toContain("✻ $0.0123");
    expect(lastFrame()).toContain("$0.0123 · month");
    session.close();
  });

  test("--resume shows the conversation so far, a compacted part as one line", async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "cagent-resume-")));
    const id = crypto.randomUUID();
    const dir = join(defaultConfig().claude_home, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(dir, { recursive: true });
    let parentUuid: string | null = null;
    const entry = (type: string, content: unknown) => {
      const uuid = crypto.randomUUID();
      const line = JSON.stringify({ type, uuid, parentUuid, sessionId: id, isSidechain: false, timestamp: new Date().toISOString(), cwd, message: { role: type, content } });
      parentUuid = uuid;
      return line;
    };
    writeFileSync(
      join(dir, `${id}.jsonl`),
      [
        entry("user", "This session is being continued from a previous conversation that ran out of context."),
        entry("user", "list files"),
        entry("assistant", [{ type: "tool_use", id: "t1", name: "WebFetch", input: { url: "https://example.test" } }]),
        entry("user", [{ type: "tool_result", tool_use_id: "t1", content: "calc.py" }]),
        entry("assistant", [{ type: "text", text: "Done **now**." }]),
      ].join("\n") + "\n",
    );
    const bridge = askBridge();
    const session = new AgentSession({ config: { ...defaultConfig(), claude_settings_path: null }, apiKey: "k", cwd, resume: id, query: fakeSdk().query, ask: bridge.ask });
    const { frames } = render(<App session={session} bridge={bridge} interactive />);
    await tick(100);
    const screen = frames.join("\n");
    expect(screen).toContain("✻ Conversation compacted");
    expect(screen).not.toContain("> This session is being continued");
    expect(screen).toContain("> list files");
    expect(screen).toContain("WebFetch(https://example.test)");
    expect(screen).toContain("⎿  calc.py");
    expect(screen).toContain("Done now.");
    session.close();
  });

  test("reads, listings and shell commands between two replies are one line, as Claude Code collapses them", async () => {
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name, input }] } }) as any;
    const done = (id: string) => ({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }) as any;
    const { stdin, lastFrame, frames, sdk, session } = app(() => [
      { type: "system", subtype: "init", session_id: "s1" } as any,
      call("t1", "Bash", { command: "ls", description: "List files" }),
      done("t1"),
      call("t2", "Read", { file_path: "/tmp/a.py" }),
      done("t2"),
      call("t3", "Bash", { command: "sleep 3", description: "Pause for 3 seconds" }),
    ]);
    await tick(30);
    await type(stdin, "go", KEYS.enter);
    await tick(50);
    // While a call runs: its description, and the command under it.
    expect(stripVTControlCharacters(lastFrame()!)).toMatch(/⏺ Pause for 3 seconds\n  ⎿  \$ sleep 3\n/);
    sdk.instances[0]!.emit(done("t3"));
    sdk.instances[0]!.emit(call("t4", "Edit", { file_path: "/tmp/a.py", old_string: "a", new_string: "b" })); // another kind of tool ends the group
    sdk.instances[0]!.emit(done("t4"));
    sdk.instances[0]!.emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Finished." }] } } as any);
    sdk.instances[0]!.emit(result());
    await tick(50);
    const screen = stripVTControlCharacters(frames.join("\n"));
    expect(screen).toMatch(/  Read 1 file, listed 1 directory, ran 1 shell command\n[^]*Update\(\/tmp\/a\.py\)[^]*Finished\./);
    expect(screen).not.toContain("Bash(");
    session.close();
  });

  test("an Edit shows Claude Code's counts over the CLI's patch; a new file shows its first 10 lines", async () => {
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name, input }] } }) as any;
    const done = (id: string, meta: Record<string, unknown>) => ({ type: "user", parent_tool_use_id: null, tool_use_result: meta, message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }) as any;
    const content = Array.from({ length: 15 }, (_, i) => `n${i + 1}`).join("\n") + "\n";
    const { stdin, frames, session } = app(() => [
      { type: "system", subtype: "init", session_id: "s1" } as any,
      call("t1", "Edit", { file_path: "/tmp/a.txt", old_string: "l6", new_string: "L6\nnew" }),
      done("t1", { filePath: "/tmp/a.txt", structuredPatch: [{ oldStart: 5, oldLines: 3, newStart: 5, newLines: 4, lines: [" l5", "-l6", "+L6", "+new", " l7"] }] }),
      call("t2", "Write", { file_path: "/tmp/b.txt", content }),
      done("t2", { type: "create", filePath: "/tmp/b.txt", content, structuredPatch: [] }),
      call("t3", "Write", { file_path: "/tmp/c.txt", content: "short\n" }),
      done("t3", { type: "update", filePath: "/tmp/c.txt", content: "short\n", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-keep", "+short"] }] }),
      result(),
    ]);
    await tick(30);
    await type(stdin, "go", KEYS.enter);
    await tick(50);
    const screen = stripVTControlCharacters(frames.join("\n"));
    expect(screen).toMatch(/⏺ Update\(\/tmp\/a\.txt\)\n  ⎿  Added 2 lines, removed 1 line\n      5  l5\n      6 -l6\n      6 \+L6\n      7 \+new\n      8  l7\n/); // one digit wide, as the biggest number is
    expect(screen).toMatch(/⏺ Write\(\/tmp\/b\.txt\)\n  ⎿  Wrote 15 lines to \/tmp\/b\.txt\n       1 n1\n[^]*      10 n10\n     … \+5 lines\n/);
    expect(screen).toMatch(/⏺ Write\(\/tmp\/c\.txt\)\n  ⎿  Added 1 line, removed 1 line\n      1 -keep\n      1 \+short\n/);
    session.close();
  });

  test("the footer is Claude Code's: a status line, then the mode alone on the last line", async () => {
    const { lastFrame, session } = app(() => []);
    await tick(30);
    const [status, mode] = stripVTControlCharacters(lastFrame()!).split("\n").slice(-2) as [string, string];
    expect(status).toMatch(/^  \S+ \| \/tmp \| .*\$0\.0000 · month \$/);
    expect(mode.trimEnd()).toBe("  ask before tools (shift+tab to cycle) · ? for shortcuts");
    session.close();
  });

  test("background shells and agents show as in Claude Code: the footer count, ↓ Enter for the list, x to stop, Earlier", async () => {
    const shell = { task_id: "b1", task_type: "local_bash", description: "Sleep a while" };
    const agent = { task_id: "a1", task_type: "local_agent", subagent_type: "general-purpose", description: "Wait a bit" };
    const { stdin, lastFrame, frames, sdk, session } = app(() => [
      { type: "system", subtype: "init", session_id: "s1" } as any,
      { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "sleep 40", run_in_background: true } }] } } as any,
      { type: "system", subtype: "background_tasks_changed", tasks: [shell] } as any,
      { type: "system", subtype: "task_started", ...shell, tool_use_id: "t1", is_backgrounded: true } as any,
      { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "Command running in background with ID: b1. Output is being written to: /tmp/none" }] } } as any,
      { type: "system", subtype: "background_tasks_changed", tasks: [shell, agent] } as any,
      { type: "system", subtype: "task_started", ...agent, tool_use_id: "t2", is_backgrounded: true, prompt: "Run sleep 15" } as any,
      result(),
    ]);
    await tick(30);
    await type(stdin, "go", KEYS.enter);
    await tick(50);
    const plain = () => stripVTControlCharacters(lastFrame()!);
    expect(frames.map(stripVTControlCharacters).join("\n")).toContain("  Ran 1 shell command\n"); // backgrounded, it still joins Claude Code's group
    expect(plain()).toContain("✻ Waiting for 1 background agent to finish");
    expect(plain()).toContain("ask before tools · 2 background tasks · ↓ to manage");
    expect(plain()).toMatch(/⏺ main\n\s+◯ general-purpose  Wait a bit\s+\d+s/);
    sdk.instances[0]!.emit({ type: "system", subtype: "task_progress", task_id: "a1", description: "Running sleep 15", summary: "Polling task output for completion", usage: { total_tokens: 36100, tool_uses: 2, duration_ms: 30_000 } } as any);
    await tick(1100); // the rows redraw each second
    expect(plain()).toMatch(/◯ general-purpose  Polling task output for completion\s+\d+s · ↓ 36\.1k tokens/);
    sdk.instances[0]!.emit({ type: "assistant", parent_tool_use_id: "t2", message: { content: [{ type: "tool_use", id: "t8", name: "Agent", input: { description: "Nested" } }] } } as any);
    await tick(1100);
    expect(plain()).toMatch(/◯ general-purpose  Polling task output for completion\s+waiting$/); // only its own subagent in flight
    sdk.instances[0]!.emit({ type: "user", parent_tool_use_id: "t2", message: { content: [{ type: "tool_result", tool_use_id: "t8", content: "done" }] } } as any);
    await tick(1100);
    expect(plain()).toMatch(/Polling task output for completion\s+\d+s · ↓ 36\.1k tokens/);
    await type(stdin, KEYS.down);
    expect(plain()).toContain("2 background tasks · enter to view tasks");
    await type(stdin, KEYS.enter);
    await tick(20);
    expect(plain()).toMatch(/  Background\n  2 background tasks\n    Shells\n  ❯ ⏺ sleep 40 +running\n    Background agents\n    ⏺ Wait a bit +running\n      Earlier in this session \(0\)/);
    await type(stdin, KEYS.down, "x");
    expect(sdk.instances[0]!.stopTask).toHaveBeenCalledWith("a1");
    await type(stdin, KEYS.enter);
    expect(plain()).toContain("Wait a bit\n  general-purpose · ");
    expect(plain()).toContain("Run sleep 15");
    await type(stdin, KEYS.esc);
    await tick(20);
    expect(plain()).not.toContain("Earlier in this session");
    expect(plain()).toContain("↓ to manage");

    // A finished agent folds under Earlier in this session; Enter opens the fold, then the agent.
    sdk.instances[0]!.emit({ type: "system", subtype: "task_notification", task_id: "a1", status: "completed", summary: "done", usage: { total_tokens: 900, tool_uses: 0, duration_ms: 3000 } } as any);
    sdk.instances[0]!.emit({ type: "system", subtype: "background_tasks_changed", tasks: [shell] } as any);
    await tick(30);
    expect(plain()).toContain('⏺ Agent "Wait a bit" finished · 3s');
    expect(plain()).toContain("ask before tools · 1 shell · ↓ to manage");
    await type(stdin, KEYS.down, KEYS.enter);
    await tick(20);
    expect(plain()).toContain("  sleep 40\n  shell\n"); // the only task opens at once
    await type(stdin, KEYS.left);
    expect(plain()).toMatch(/  Background\n  1 shell\n  ❯ ⏺ sleep 40 +running\n/); // one kind: no Shells heading
    expect(plain()).toContain("\n      Earlier in this session (1)\n");
    await type(stdin, KEYS.down);
    expect(plain()).toContain("  ❯   Earlier in this session (1)\n  ↑/↓ to navigate · Enter to expand · Esc to close");
    await type(stdin, KEYS.enter);
    expect(plain()).toMatch(/\n    Earlier in this session \(1\)\n  ❯   Wait a bit +general-purpose · started \d+s ago · last active \d+s ago\n  ↑\/↓ to navigate · Enter to view · Esc/);
    await type(stdin, KEYS.up, KEYS.enter); // Enter on the heading folds it again
    expect(plain()).toContain("  ❯   Earlier in this session (1)\n  ↑/↓ to navigate · Enter to expand");
    await type(stdin, KEYS.enter, KEYS.enter); // unfold; Enter on the finished agent opens its view, as in Claude Code
    await tick(150);
    expect(plain()).toContain('Viewing "Wait a bit" · ← to return to main');
    const ran = plain().match(/⏺ general-purpose  Polling task output for completion +(\d+s) · ↓ 900 tokens$/)?.[1];
    expect(ran).toBeDefined();
    await tick(1100);
    expect(plain()).toEndWith(`${ran} · ↓ 900 tokens`); // finished: how long it ran, not a clock still counting
    await type(stdin, KEYS.left);
    await tick(150);
    expect(plain()).not.toContain("Viewing");
    session.close();
  }, 15_000); // waits out the rows' one-second redraws

  test("an agent waiting on its own background shell shows Claude Code's waiting row", async () => {
    const agent = { task_id: "a1", task_type: "local_agent", subagent_type: "general-purpose", description: "Wait a bit" };
    const own = { task_id: "b9", task_type: "local_bash", description: "Sleep 30", parent_task_id: "a1" };
    const { stdin, lastFrame, session } = app(() => [
      { type: "system", subtype: "init", session_id: "s1" } as any,
      { type: "system", subtype: "background_tasks_changed", tasks: [agent] } as any,
      { type: "system", subtype: "task_started", ...agent, tool_use_id: "t2", is_backgrounded: true } as any,
      { type: "system", subtype: "background_tasks_changed", tasks: [agent, own] } as any,
      { type: "system", subtype: "task_started", ...own, owned_by_subagent: true, tool_use_id: "t5", is_backgrounded: true } as any,
      { type: "system", subtype: "task_notification", task_id: "a1", status: "completed", summary: "Ending my turn", usage: { total_tokens: 1, tool_uses: 1, duration_ms: 2000 } } as any,
      { type: "system", subtype: "background_tasks_changed", tasks: [own] } as any,
      result(),
    ]);
    await tick(30);
    await type(stdin, "go", KEYS.enter);
    await tick(50);
    const plain = stripVTControlCharacters(lastFrame()!);
    expect(plain).toContain("ask before tools · 1 shell · ↓ to manage");
    expect(plain).toMatch(/⏺ main\n  ◯ general-purpose  waiting on 1 shell · Wait a bit · since \d{1,2}:\d\d [AP]M *\n?$/);
    expect(plain).not.toContain("finished");
    session.close();
  });

  test("f on an agent shows its own conversation in place of main, read-only; ← brings main back", async () => {
    const agent = { task_id: "a1", task_type: "local_agent", subagent_type: "general-purpose", description: "Wait a bit" };
    const sub = (content: any[], type = "assistant") => ({ type, parent_tool_use_id: "t2", message: { content } }) as any;
    const { stdin, lastFrame, frames, session } = app(() => [
      { type: "system", subtype: "init", session_id: "s1" } as any,
      { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "t2", name: "Agent", input: { description: "Wait a bit", run_in_background: true } }] } } as any,
      { type: "system", subtype: "background_tasks_changed", tasks: [agent] } as any,
      { type: "system", subtype: "task_started", ...agent, tool_use_id: "t2", is_backgrounded: true, prompt: "Run sleep 15, then reply done." } as any,
      { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "Async agent launched successfully." }] } } as any,
      sub([{ type: "text", text: "Starting the sleep." }, { type: "tool_use", id: "t3", name: "Bash", input: { command: "sleep 15" } }]),
      sub([{ type: "tool_result", tool_use_id: "t3", content: "slept" }], "user"),
      sub([{ type: "tool_use", id: "t4", name: "Bash", input: { command: "echo still going" } }]),
      result(),
    ]);
    await tick(30);
    await type(stdin, "go", KEYS.enter);
    await tick(50);
    await type(stdin, KEYS.down, KEYS.enter); // the only task opens at once
    await tick(20);
    const plain = () => stripVTControlCharacters(lastFrame()!);
    expect(plain()).toContain("← to go back · x to stop · f to foreground · Enter/Space to close · Esc to close");
    await type(stdin, "f");
    await tick(150);
    const clear = "\x1b[2J\x1b[3J\x1b[H";
    const drawn = () => stripVTControlCharacters(frames.slice(frames.lastIndexOf(clear)).join("\n"));
    expect(drawn()).toContain("> Run sleep 15, then reply done.");
    expect(drawn()).toContain("⏺ Starting the sleep.");
    expect(drawn()).not.toContain("> go"); // main's transcript is off the screen
    // Its two commands are one line, as Claude Code collapses them; still running: drawn live, not in scrollback yet.
    expect(plain()).toMatch(/⏺ Running 2 shell commands…\n  ⎿  \$ echo still going\n/);
    expect(plain()).toContain('Viewing "Wait a bit" · ← to return to main');
    expect(plain()).toMatch(/\n[·✢✳✶✻✽] \S+… \(\d+s\)\n/); // the agent's own spinner, no esc hint: esc leaves the view
    expect(plain()).toMatch(/◯ main\n  ⏺ general-purpose  Wait a bit/);
    await type(stdin, "x"); // typing does nothing here: the view is read-only
    expect(plain()).toContain('Viewing "Wait a bit"');
    await type(stdin, KEYS.left);
    await tick(150);
    expect(drawn()).toContain("> go");
    expect(drawn()).not.toContain("> Run sleep 15");
    expect(plain()).not.toMatch(/… \(\d+s\)/);
    expect(plain()).toMatch(/⏺ main\n  ◯ general-purpose  Wait a bit/);
    expect(plain()).not.toContain("Viewing");
    session.close();
  });

  test("a permission question takes the prompt's place and the answer goes back to Claude", async () => {
    let decision: any;
    const { stdin, lastFrame, sdk, session } = app((_, fake) => {
      void (async () => {
        decision = await fake.options.canUseTool!("Bash", { command: "rm -rf build", description: "Clean" }, { signal: new AbortController().signal } as any);
        fake.emit(result());
      })();
      return [{ type: "system", subtype: "init", session_id: "s1" } as any];
    });
    await tick(30);
    await type(stdin, "clean up", KEYS.enter);
    await tick(30);
    expect(lastFrame()).toContain("Bash command");
    expect(lastFrame()).toContain("rm -rf build");
    expect(lastFrame()).toContain("Do you want to proceed?");
    await type(stdin, "2");
    await tick(20);
    expect(decision).toMatchObject({ behavior: "allow", updatedPermissions: [{ rules: [{ toolName: "Bash" }] }] });
    expect(lastFrame()).not.toContain("Do you want to proceed?");
    expect(sdk.instances).toHaveLength(1);
    session.close();
  });

  test("a narrower terminal wipes the scrollback and prints the transcript again", async () => {
    const { stdout, frames, session } = app(() => [{ type: "system", subtype: "init", session_id: "s1" } as any]);
    await tick(30);
    const clear = "\x1b[2J\x1b[3J\x1b[H";
    expect(frames).not.toContain(clear);
    Object.defineProperty(stdout, "columns", { value: 40 });
    stdout.emit("resize");
    stdout.emit("resize");
    await tick(150);
    expect(frames.filter((f) => f === clear)).toHaveLength(1);
    expect(frames.slice(frames.indexOf(clear)).join("\n")).toContain("cagent · Claude Agent SDK");
    session.close();
  });

  test("/help draws its table again at the new width", async () => {
    const { stdin, stdout, frames, session } = app(() => [{ type: "system", subtype: "init", session_id: "s1" } as any]);
    await tick(30);
    await type(stdin, "/help", KEYS.enter);
    await tick(30);
    Object.defineProperty(stdout, "columns", { value: 40 });
    stdout.emit("resize");
    await tick(150);
    const after = frames.slice(frames.lastIndexOf("\x1b[2J\x1b[3J\x1b[H")).join("\n").split("\n");
    const top = after.find((line) => line.startsWith("┌"));
    expect(top).toMatch(/^┌─+┬─+┐$/);
    expect(top!.length).toBe(40);
    session.close();
  });

  test("Esc interrupts a running turn", async () => {
    const { stdin, sdk, session, lastFrame } = app(() => [{ type: "system", subtype: "init", session_id: "s1" } as any]);
    await tick(30);
    await type(stdin, "long job", KEYS.enter);
    await tick(20);
    expect(lastFrame()).toContain("esc to interrupt");
    await type(stdin, KEYS.esc);
    expect(sdk.instances[0]!.interrupt).toHaveBeenCalledTimes(1);
    sdk.instances[0]!.emit(result({ subtype: "error_during_execution", errors: [] } as any));
    await tick(20);
    expect(lastFrame()).toContain("Interrupted · What should Claude do instead?");
    session.close();
  });
});
