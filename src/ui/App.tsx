/** The interactive REPL, laid out like Claude Code: transcript in scrollback, then live work, the prompt and a footer. */

import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { Box, Static, Text, useAnimation, useApp, useInput, useStdout, useWindowSize } from "ink";
import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { MissingApiKeyError, type AgentSession } from "../agent.ts";
import { HISTORY_FILE, HOME, resolveModelName } from "../config.ts";
import { discoverAllMcpServers, renderMcpTable } from "../mcp.ts";
import { normalizePermissionMode, type Ask, type PermissionChoice, type PermissionRequest } from "../permissions.ts";
import { costLine, markdown, shortCount, tail } from "../render.ts";
import {
  ALIASES,
  appendHistory,
  clipboardImage,
  COMMANDS,
  EXAMPLE_PROMPTS,
  gitLocation,
  helpTable,
  isSlashCommand,
  limitCountdown,
  listFiles,
  loadHistory,
  MODE_LABELS,
  runShell,
  sdkCommandNames,
  SHORTCUTS,
  type CompletionSource,
} from "../repl.ts";
import { getSessions, listPrompts, oneLine, isCompactSummary, sessionLabel, sessionMessages, sessionTitle, typedText } from "../sessions.ts";
import { discoverAllSkills, renderSkillsTable } from "../skills.ts";
import { TranscriptBuilder, type Item, type Live, type Sink } from "../stream.ts";
import { BUILTIN_AGENTS } from "../subagents.ts";
import { duration, taskLabel, Tasks, type Task } from "../tasks.ts";
import { creditDashboard, getTotalSpent, spendOnKey, type KeySpend, type QueryUsage } from "../usage.ts";
import { PermissionDialog, PickerDialog, TasksDialog } from "./Dialogs.tsx";
import * as ed from "./editor.ts";
import { agentTranscript, collapsedAs, ItemView, plural, ToolGroupView, ToolLine, type Entry, type ToolEntry, type ToolGroup } from "./ItemView.tsx";
import { PromptInput } from "./PromptInput.tsx";
import type { Option } from "./Select.tsx";
import { Spinner } from "./Spinner.tsx";
import { onThemeChange, theme } from "./theme.ts";

/** Lets the session ask permission questions through whichever App is on screen. */
export function askBridge() {
  let handler: Ask | null = null;
  return {
    ask: ((request) => (handler ? handler(request) : Promise.resolve<PermissionChoice>("d"))) as Ask,
    set(next: Ask | null) {
      handler = next;
    },
  };
}

type Dialog =
  | { kind: "permission"; request: PermissionRequest; resolve(choice: PermissionChoice): void }
  | { kind: "picker"; title: string; options: Option<any>[]; initial?: number; resolve(value: any): void }
  | { kind: "tasks" };

const REWIND_LIST = 20; // newest prompts offered; older ones scroll off a small terminal
const RESUME_LIST = 20;
const CTRL_C_EXIT_MS = 2000;

export type AppProps = {
  session: AgentSession;
  bridge: ReturnType<typeof askBridge>;
  /** stdin is a terminal: the prompt, dialogs and Esc work. */
  interactive: boolean;
  /** One-shot: send this prompt, show the turn, then exit. */
  once?: string;
  showThinking?: boolean;
  onExit?: (result?: SDKResultMessage) => void;
};

export function App({ session, bridge, interactive, once, showThinking, onExit }: AppProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const width = Math.max(20, columns);

  const banner: Extract<Item, { kind: "banner" }> = { kind: "banner", model: resolveModelName(session.model), agent: session.agentName, mode: session.permissionMode, cwd: session.cwd };
  const [items, setItems] = useState<Entry[]>(once ? [] : [banner]);
  const [staticKey, setStaticKey] = useState(0);
  const { stdout } = useStdout();
  /** Wipe the screen and scrollback, then print the transcript again from the top. */
  const reprint = () => {
    stdout.write("\x1b[2J\x1b[3J\x1b[H");
    setStaticKey((k) => k + 1);
  };
  // Scrollback keeps the old width's line breaks, and the terminal rewraps them into a mess (a desktop session opened on a phone).
  const resized = useRef(false);
  useEffect(() => {
    if (!resized.current) return void (resized.current = true); // skip the first width
    const timer = setTimeout(reprint, 100); // a window drag sends many resizes; reprint once they stop
    return () => clearTimeout(timer);
  }, [columns]);
  useEffect(() => onThemeChange(reprint), []); // the terminal went light or dark: scrollback is drawn again in the new colours
  // The tab shows the conversation's title, as in Claude Code, not the command that started cagent.
  const [title, setTitle] = useState("cagent");
  const refreshTitle = () => {
    const id = session.activeSessionId ?? session.resume;
    if (id) void sessionTitle(id, session.cwd).then((t) => t && setTitle(t));
  };
  useEffect(() => {
    stdout.write("\x1b[22;0t"); // save the terminal's own title; given back on exit where the terminal keeps a title stack
    return () => void stdout.write("\x1b[23;0t");
  }, []);
  useEffect(() => void stdout.write(`\x1b]0;✳ ${title.replace(/[\x00-\x1f\x7f-\x9f]/g, "").slice(0, 80)}\x07`), [title]);
  const pending = useRef<(ToolEntry | ToolGroup)[]>([]);
  const openGroup = useRef<ToolGroup | null>(null); // the group Claude's next read or command joins
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [live, setLive] = useState<Live>({ text: "", thinking: "" });
  const [busy, setBusy] = useState(false);
  const [turnStart, setTurnStart] = useState(Date.now());
  const [interrupting, setInterrupting] = useState(false);
  const [status, setStatus] = useState<string | null>(once ? null : "Connecting…");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [buffer, setBuffer] = useState<ed.Buffer>(ed.empty);
  const [shortcuts, setShortcuts] = useState(false);
  const tasks = useMemo(() => new Tasks(), []);
  const [tasksFocus, setTasksFocus] = useState(false); // ↓ from the prompt selects the footer's task count
  const [viewing, setViewing] = useState<string | null>(null); // a subagent shown in place of the main transcript (f)
  const [suggestion, setSuggestion] = useState("");
  const [mode, setMode] = useState(session.permissionMode);
  const [model, setModel] = useState(session.model);
  const [agent, setAgent] = useState(session.agentName);
  const [branch, setBranch] = useState(() => gitLocation(session.cwd));
  const [spent, setSpent] = useState(() => keySpend(session));
  const [ctrlCAt, setCtrlCAt] = useState(0);
  const [history, setHistory] = useState(() => loadHistory(HISTORY_FILE));
  const [hadTurn, setHadTurn] = useState(Boolean(session.resume));
  const [exiting, setExiting] = useState(false);
  /** Let the last frame (cost line, no spinner) render before Ink unmounts. */
  const leave = () => {
    setExiting(true);
    setTimeout(() => exit(), 0);
  };
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const pasted = useRef<string[]>([]); // base64 PNGs from Ctrl+V; the prompt shows each as [Image #N]
  const interruptRef = useRef(false);
  const example = useMemo(() => EXAMPLE_PROMPTS[Math.floor(Math.random() * EXAMPLE_PROMPTS.length)]!, []);
  const modes = useMemo(() => {
    const cycle = ["default", "acceptEdits", "plan"];
    if (!cycle.includes(session.permissionMode)) cycle.push(session.permissionMode); // bypass stays only when the session started in it
    return cycle;
  }, []);

  const add = (...entries: Entry[]) => setItems((list) => [...list, ...entries]);
  const clearTranscript = () => {
    setItems([{ ...banner, model: resolveModelName(session.model), agent: session.agentName, mode: session.permissionMode }]);
    reprint();
  };
  const note = (text: string, color?: string) => add({ kind: "note", text, color });
  const fail = (title: string, error: unknown, hint?: string) =>
    add({ kind: "error", title, message: error instanceof Error ? error.message : String(error), hint });

  // A group goes to scrollback once it is closed (Claude said something, or called another kind of tool) and none of its calls runs.
  const settle = () => {
    for (const g of [...pending.current])
      if (g.kind === "toolGroup" && g !== openGroup.current && g.calls.every((c) => c.status !== "running")) {
        pending.current.splice(pending.current.indexOf(g), 1);
        add(g);
      }
  };
  const closeGroup = () => {
    openGroup.current = null;
    settle();
  };

  // Tool calls wait in the live area until their result arrives, then go to scrollback with it; a grouped one waits for its group.
  const finishTool = (id: string, update: Partial<ToolEntry>) => {
    const index = pending.current.findIndex((e) => e.kind === "toolEntry" && e.call.id === id);
    if (index >= 0) {
      const [entry] = pending.current.splice(index, 1);
      add({ ...(entry as ToolEntry), ...update });
    } else {
      const grouped = pending.current.flatMap((e) => (e.kind === "toolGroup" ? e.calls : [])).find((e) => e.call.id === id);
      if (!grouped) return false;
      Object.assign(grouped, update);
      settle();
    }
    redraw();
    return true;
  };
  const stopPending = () => {
    closeGroup();
    const running = pending.current.flatMap((e) => (e.kind === "toolGroup" ? e.calls.filter((c) => c.status === "running") : [e]));
    for (const entry of running) finishTool(entry.call.id, { status: "stopped" });
  };

  const sink = useMemo<Sink>(
    () => ({
      commit(item) {
        if (item.kind === "tool") {
          if (item.parentId) {
            // none for a background agent: the Background dialog shows its steps
            const parent = pending.current.find((e): e is ToolEntry => e.kind === "toolEntry" && e.call.id === item.parentId);
            if (parent) parent.subs.push(item);
          } else {
            const entry: ToolEntry = { kind: "toolEntry", call: item, subs: [], status: "running", startedAt: Date.now() };
            if (!collapsedAs(item)) {
              closeGroup();
              pending.current.push(entry);
            } else if (openGroup.current) openGroup.current.calls.push(entry);
            else pending.current.push((openGroup.current = { kind: "toolGroup", calls: [entry] }));
          }
          return redraw();
        }
        if (item.kind === "result" && item.toolUseId) {
          if (item.parentId) return redraw(); // a subagent's step; its Task shows the count
          // A call stopped by Esc reads "Interrupted", not the CLI's long note to Claude.
          const stopped = item.isError && interruptRef.current;
          if (finishTool(item.toolUseId, stopped ? { status: "stopped" } : { result: item, status: item.isError ? "error" : "done" })) return;
        }
        closeGroup();
        add(item);
      },
      live: setLive,
    }),
    [],
  );
  const builder = useMemo(() => new TranscriptBuilder(sink, showThinking ?? session.config.show_thinking), []);

  /** A resumed conversation's earlier turns, shown again as Claude Code does. */
  async function replay(id: string): Promise<void> {
    for (const msg of await sessionMessages(id, session.cwd).catch(() => [])) {
      const content = msg.type === "user" ? (msg.message as any)?.content : undefined;
      const text = content === undefined ? null : typedText(content);
      if (text !== null) add({ kind: "user", text });
      else if (isCompactSummary(content)) note("✻ Conversation compacted", theme.secondary);
      else builder.handle(msg as any);
    }
    builder.endBlocks();
    stopPending(); // a call cut off mid-turn has no result coming
  }

  const showTurnEnd = (usage: QueryUsage) => {
    stopPending();
    if (interruptRef.current) note("  ⎿  Interrupted · What should Claude do instead?", theme.error);
    interruptRef.current = false;
    setInterrupting(false);
    add({ kind: "note", text: costLine(usage, once ? undefined : session.sessionSpent), color: theme.secondary });
    const waiting = tasks.background.filter((t) => t.type === "local_agent" && !t.parentTaskId).length;
    if (waiting) note(`✻ Waiting for ${plural(waiting, "background agent")} to finish`, theme.secondary);
    setSpent(keySpend(session));
    setBranch(gitLocation(session.cwd));
    setHadTurn(true);
    refreshTitle();
  };

  // Wire the session to the screen, and connect.
  useEffect(() => {
    bridge.set(
      (request) =>
        new Promise<PermissionChoice>((resolve) => {
          const done = (choice: PermissionChoice) => {
            request.signal.removeEventListener("abort", cancel);
            setDialog(null);
            resolve(choice);
          };
          const cancel = () => done("c");
          request.signal.addEventListener("abort", cancel);
          setDialog({ kind: "permission", request, resolve: done });
        }),
    );
    session.listener = {
      message: (msg) => {
        builder.handle(msg);
        const ended = tasks.handle(msg);
        if (ended) add({ kind: "note", text: `⏺ ${ended}` });
        if ((msg.type === "system" && /^(task_|background_tasks)/.test((msg as any).subtype)) || (msg as any).parent_tool_use_id) redraw();
      },
      turnEnd: (usage, result) => {
        showTurnEnd(usage);
        if (once) {
          session.close();
          onExit?.(result);
          leave();
        }
      },
      busy: (now) => {
        setBusy(now);
        if (now) {
          setTurnStart(Date.now());
          builder.streamedChars = 0;
        }
      },
      suggestion: setSuggestion,
      keyChanged: () => setSpent(keySpend(session)),
      ended: (error) => {
        builder.endBlocks();
        tasks.reset();
        if (error) fail("Connection Lost", error, "Your next message reconnects and carries on the conversation.");
        if (once) {
          onExit?.(undefined);
          leave();
        }
      },
    };
    (async () => {
      try {
        if (once) {
          await session.start();
          add({ kind: "user", text: once });
          session.send(once);
        } else {
          if (session.resume) await replay(session.resume); // --resume / --continue
          await session.start();
          setStatus(null);
          refreshTitle();
        }
      } catch (error) {
        setStatus(null);
        fail("Connection Error", error, error instanceof MissingApiKeyError ? "Run 'cagent auth login' to save your Anthropic API key." : undefined);
        if (once) {
          onExit?.(undefined);
          leave();
        }
      }
    })();
    const timer = setInterval(tick, 60_000); // keeps the limit countdown current
    return () => {
      clearInterval(timer);
      bridge.set(null);
    };
  }, []);

  const source = useMemo<CompletionSource>(() => {
    let files: string[] | undefined;
    return {
      get sdkCommands() {
        return session.commands;
      },
      get models() {
        return session.models;
      },
      files: () => (files ??= listFiles(session.cwd)),
    };
  }, []);

  const pick = <T,>(title: string, options: Option<T>[], initial?: number) =>
    new Promise<T | null>((resolve) => {
      setDialog({
        kind: "picker",
        title,
        options,
        initial,
        resolve: (value: T | null) => {
          setDialog(null);
          resolve(value);
        },
      });
    });

  const withStatus = async <T,>(label: string, work: () => Promise<T>): Promise<T> => {
    setStatus(label);
    try {
      return await work();
    } finally {
      setStatus(null);
    }
  };

  const quit = () => {
    session.close();
    onExit?.(undefined);
    leave(); // the prompt and footer go; the transcript stays in scrollback
  };

  async function rewind(): Promise<void> {
    const id = session.activeSessionId ?? session.resume;
    const prompts = id ? (await listPrompts(id, session.cwd).catch(() => [])).slice(-REWIND_LIST) : [];
    if (!prompts.length) return note("Nothing to rewind yet.", theme.secondary);
    const labels = prompts.map((p) => oneLine(p.text).slice(0, 80));
    const index = await pick("Rewind to just before:", labels.map((label, i) => ({ value: i, label })), labels.length - 1);
    if (index === null) return;
    const what = await pick("Restore:", [
      { value: "both", label: "Restore code and conversation" },
      { value: "conversation", label: "Restore conversation" },
      { value: "code", label: "Restore code" },
      { value: "cancel", label: "Never mind" },
    ]);
    if (!what || what === "cancel") return;
    const picked = prompts[index]!;
    const files = what === "both" || what === "code";
    const conversation = what === "both" || what === "conversation";
    try {
      await withStatus("Rewinding…", () => session.rewind(picked.uuid, picked.before, { files, conversation }));
    } catch (error) {
      return fail("Rewind Failed", error);
    }
    const done = { both: "Code and conversation", conversation: "Conversation", code: "Code" }[what as "both"];
    note(`${chalk.green(`✔ ${done} restored to just before:`)} ${labels[index]}`);
    if (files) note("Only edits made with Claude's file tools are undone; Bash changes stay.", theme.secondary);
    setSuggestion("");
    if (conversation) setBuffer(ed.at(picked.text));
  }

  async function resume(id: string): Promise<void> {
    if (!id) {
      const current = session.activeSessionId ?? session.resume;
      const found = (await getSessions(session.cwd, RESUME_LIST + 1)).filter((s) => s.sessionId !== current).slice(0, RESUME_LIST);
      if (!found.length) return note("No earlier conversations in this folder.", theme.secondary);
      const picked = await pick("Resume which conversation?", found.map((s) => ({ value: s.sessionId, label: sessionLabel(s) })));
      if (!picked) return;
      id = picked;
    }
    try {
      await withStatus("Loading conversation…", () => session.switchSession(id));
    } catch (error) {
      return fail("Resume Failed", error);
    }
    setSuggestion("");
    setHadTurn(true);
    refreshTitle();
    clearTranscript();
    await replay(id);
  }

  async function command(cmd: string, arg: string): Promise<boolean> {
    switch (cmd) {
      case "/exit":
        quit();
        return true;
      case "/help": {
        const count = session.commands.length;
        add({ kind: "ansi", render: (columns) => helpTable(count, columns) });
        return true;
      }
      case "/credits":
        add({ kind: "ansi", render: creditDashboard(session.apiKey) });
        return true;
      case "/cost":
        note(`${chalk.bold("Total spent so far:")} ${chalk.bold.red(`$${getTotalSpent().toFixed(4)}`)}`);
        return true;
      case "/skills": {
        const skills = discoverAllSkills(session.cwd);
        add({ kind: "ansi", render: (columns) => renderSkillsTable(skills, columns) });
        return true;
      }
      case "/mcp": {
        const servers = discoverAllMcpServers(session.cwd);
        add({ kind: "ansi", render: (columns) => renderMcpTable(servers, columns) });
        return true;
      }
      case "/clear":
        clearTranscript();
        return true;
      case "/model":
        if (!arg) {
          note(`${chalk.cyan("Current model:")} ${session.model}`);
          return true;
        }
        try {
          const next = resolveModelName(arg);
          await session.setModel(next);
          setModel(next);
          note(`${chalk.cyan("Switched model to:")} ${next}`);
        } catch (error) {
          fail("Model Switch Failed", error);
        }
        return true;
      case "/agent":
        if (!arg) {
          note(`${chalk.cyan("Current agent:")} ${chalk.bold(session.agentName)}`);
          return true;
        }
        if (!(arg in BUILTIN_AGENTS)) {
          note(`Unknown agent '${arg}'. Available: ${Object.keys(BUILTIN_AGENTS).join(", ")}`, "red");
          return true;
        }
        try {
          await withStatus("Switching agent…", () => session.switchAgent(arg));
          setAgent(arg);
          note(`${chalk.cyan("Switched active agent persona to:")} ${chalk.bold(arg)}`);
        } catch (error) {
          fail("Agent Switch Failed", error);
        }
        return true;
      case "/permission":
        if (!arg) {
          note(`${chalk.cyan("Current permission mode:")} ${session.permissionMode}`);
          return true;
        }
        try {
          await session.setPermissionMode(arg);
          setMode(session.permissionMode);
          note(`${chalk.cyan("Permission mode updated to:")} ${chalk.bold(session.permissionMode)}`);
        } catch (error) {
          note(`Failed to update permission mode: ${error instanceof Error ? error.message : error}`, "red");
        }
        return true;
      case "/rewind":
        await rewind();
        return true;
      case "/resume":
        await resume(arg);
        return true;
      case "/thinking": {
        const value = arg.toLowerCase();
        if (["on", "true", "yes", "1", "enable"].includes(value)) {
          builder.showThinking = true;
          note("✔ Live reasoning/thinking stream enabled.", "green");
        } else if (["off", "false", "no", "0", "disable"].includes(value)) {
          builder.showThinking = false;
          note("✔ Live reasoning/thinking stream hidden.", "yellow");
        } else if (value) {
          note("Invalid argument. Use: /thinking on or /thinking off", "red");
        } else {
          note(`${chalk.cyan("Live thinking stream is currently:")} ${builder.showThinking ? chalk.green("enabled") : chalk.yellow("hidden")}`);
        }
        return true;
      }
    }
    return false;
  }

  async function submit(raw: string): Promise<void> {
    setBuffer(ed.empty);
    setShortcuts(false);
    const text = raw.trim();
    // An image goes only while its placeholder is still in the prompt, as in Claude Code.
    const images = pasted.current.filter((_, i) => text.includes(`[Image #${i + 1}]`));
    pasted.current = [];
    if (!text) return;
    if (history[history.length - 1] !== raw) {
      appendHistory(HISTORY_FILE, raw);
      setHistory((h) => [...h, raw]);
    }

    if (text.startsWith("!")) {
      const commandLine = text.slice(1).trim();
      if (!commandLine) return;
      const done = await withStatus("Running…", () => runShell(commandLine, session.cwd));
      add({ kind: "shell", command: commandLine, output: done.output, code: done.code });
      session.nextNote += done.note;
      return;
    }

    if (isSlashCommand(text)) {
      const [first, ...rest] = text.split(/\s+/);
      const cmd = ALIASES[first!.toLowerCase()] ?? first!.toLowerCase();
      if (cmd in COMMANDS) {
        add({ kind: "user", text });
        await command(cmd, rest.join(" ").trim());
        return;
      }
      if (!sdkCommandNames(session.commands).has(cmd.slice(1))) {
        note(`Unknown command '${cmd}'. Type /help for assistance.`, "red");
        return;
      }
      // Anything else is a Claude Code command or skill (/compact, /init, …); Claude runs it.
    }

    add({ kind: "user", text });
    setSuggestion("");
    setHadTurn(true);
    try {
      if (!session.connected) await withStatus("Reconnecting…", () => session.restart());
      session.send(text, images);
    } catch (error) {
      fail("Query Failed", error);
    }
  }

  const interrupt = (): boolean => {
    if (!busy) return false;
    if (!interruptRef.current) {
      interruptRef.current = true;
      setInterrupting(true);
      void session.interrupt();
    } else {
      // Claude did not stop: drop the turn so cagent stays usable; the conversation carries on.
      interruptRef.current = false;
      setInterrupting(false);
      builder.endBlocks();
      stopPending();
      note("Query cancelled.", "yellow");
      void withStatus("Reconnecting…", () => session.restart()).catch((error) => fail("Reconnect Failed", error));
    }
    return true;
  };

  // Esc and Ctrl+C still interrupt in one-shot mode, where there is no prompt.
  useInput(
    (input, key) => {
      if (key.escape || (key.ctrl && input === "c")) {
        if (!interrupt() && key.ctrl) quit();
      }
    },
    { isActive: interactive && Boolean(once) && !dialog },
  );

  const placeholder = suggestion || (!hadTurn ? `Try "${example}"` : "");
  const liveRows = Math.max(4, rows - 9 - pending.current.length * 2);
  const background = tasks.background;
  const focused = tasksFocus && background.length > 0 && !dialog;
  const viewed = viewing ? tasks.get(viewing) : undefined;
  const agentView = useMemo(
    () => (viewed ? agentTranscript(viewed, showThinking ?? session.config.show_thinking) : null),
    [viewed, viewed?.messages.length, viewed?.status],
  );
  /** Show a subagent's conversation instead of the main one, or the main one again: the scrollback is drawn anew. */
  const view = (id: string | null) => {
    setDialog(null);
    setViewing(id);
    reprint();
  };
  useInput(
    (_, key) => {
      if (key.leftArrow || key.escape) view(null);
      else if (key.downArrow && background.length) setTasksFocus(true);
    },
    { isActive: interactive && Boolean(viewed) && !dialog && !focused },
  );
  useInput(
    (_, key) => {
      if (key.downArrow) return;
      setTasksFocus(false); // ↑, Esc or any other key goes back to the prompt
      if (key.return) setDialog({ kind: "tasks" });
    },
    { isActive: interactive && focused },
  );

  return (
    <>
      <Static key={staticKey} items={agentView?.done ?? items}>
        {(item, i) => (
          <Box key={i} flexDirection="column" width={width}>
            <ItemView item={item} width={width} />
          </Box>
        )}
      </Static>

      {agentView?.open.map((entry, i) =>
        entry.kind === "toolEntry" ? <RunningTool key={entry.call.id} entry={entry} /> : <ItemView key={i} item={entry} width={width} />,
      )}
      {agentView
        ? null
        : pending.current.map((entry) =>
            entry.kind === "toolGroup" ? <ToolGroupView key={entry.calls[0]!.call.id} group={entry} /> : <RunningTool key={entry.call.id} entry={entry} />,
          )}

      {agentView ? null : live.thinking ? (
        <Box flexDirection="column" marginTop={1}>
          <Text color={theme.secondary} italic>
            ✻ Thinking…
          </Text>
          <Box paddingLeft={2}>
            <Text color={theme.secondary} italic>
              {tail(live.thinking, width - 2, Math.min(6, liveRows))}
            </Text>
          </Box>
        </Box>
      ) : null}
      {!agentView && live.text ? (
        <Box marginTop={1}>
          <Box width={2} flexShrink={0}>
            <Text>⏺</Text>
          </Box>
          <Text>{tail(markdown(live.text, width - 2), width - 2, liveRows)}</Text>
        </Box>
      ) : null}

      {busy && !agentView && !dialog && !exiting ? (
        <Spinner startedAt={turnStart} tokens={Math.round(builder.streamedChars / 4)} hint={interrupting ? "esc again to force" : "esc to interrupt"} />
      ) : null}
      {viewed?.status === "running" && !dialog && !exiting ? <Spinner startedAt={viewed.startedAt} tokens={viewed.tokens} /> : null}
      {status ? <StatusLine text={status} /> : null}

      {dialog?.kind === "permission" ? <PermissionDialog request={dialog.request} onAnswer={dialog.resolve} /> : null}
      {dialog?.kind === "picker" ? <PickerDialog title={dialog.title} options={dialog.options} initial={dialog.initial} onPick={dialog.resolve} /> : null}
      {dialog?.kind === "tasks" ? (
        <TasksDialog
          tasks={tasks}
          onStop={(id) => void session.stopTask(id).catch((error) => note(`Failed to stop the task: ${error?.message ?? error}`, "red"))}
          onForeground={view}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {!once && !dialog && interactive && !exiting ? (
        <Box flexDirection="column" marginTop={1}>
          {viewed ? (
            // Read-only: the SDK has no way to send a message to a subagent.
            <Box borderStyle="round" borderColor={theme.subtle} paddingX={1} width={width}>
              <Text color={theme.secondary} wrap="truncate-end">{`Viewing "${viewed.description}" · ← to return to main`}</Text>
            </Box>
          ) : (
            <PromptInput
              buffer={buffer}
              setBuffer={setBuffer}
              placeholder={placeholder}
              suggestion={suggestion}
              history={history}
              source={source}
              isActive={!dialog && !focused}
              width={width}
              onDownPastEnd={() => {
                if (!background.length) return false;
                setTasksFocus(true);
                return true;
              }}
              onSubmit={(text) => void submit(text)}
              onCycleMode={() => {
                const next = modes[(modes.indexOf(session.permissionMode) + 1) % modes.length] ?? modes[0]!;
                setMode(next);
                session.setPermissionMode(next).catch((error) => note(`Failed to update permission mode: ${error?.message ?? error}`, "red"));
              }}
              onRewind={() => void rewind()}
              onInterrupt={interrupt}
              onCtrlC={() => {
                if (interrupt()) return;
                if (Date.now() - ctrlCAt < CTRL_C_EXIT_MS) return quit();
                setCtrlCAt(Date.now());
                setTimeout(() => setCtrlCAt(0), CTRL_C_EXIT_MS);
              }}
              onExit={quit}
              onPasteImage={() => {
                const png = clipboardImage();
                if (!png) return null;
                pasted.current.push(png.toString("base64"));
                return `[Image #${pasted.current.length}]`;
              }}
              onToggleShortcuts={setShortcuts}
            />
          )}
          {shortcuts ? (
            <Shortcuts />
          ) : (
            <Footer
              mode={mode}
              model={model}
              agent={agent}
              spent={spent}
              cwd={session.cwd}
              count={background.length ? taskLabel(background) : ""}
              focused={focused}
              agents={[...new Set([...background.filter((t) => t.type === "local_agent"), ...tasks.held, ...(viewed ? [viewed] : [])])]}
              tasks={tasks}
              viewing={viewing}
              branch={branch}
              limit={limitCountdown(session.rateLimit)}
              hint={ctrlCAt ? "Press Ctrl-C again to exit" : ""}
              width={width}
            />
          )}
        </Box>
      ) : null}
    </>
  );
}

function RunningTool({ entry }: { entry: ToolEntry }) {
  const { frame } = useAnimation({ interval: 500 });
  return (
    <Box flexDirection="column" marginTop={1}>
      <ToolLine call={entry.call} dot={<Text color={frame % 2 ? theme.secondary : undefined}>⏺</Text>} />
      {entry.subs.slice(-3).map((sub) => (
        <Box key={sub.id} paddingLeft={5}>
          <ToolLine call={sub} dot={<Text color={theme.secondary}>⎿</Text>} />
        </Box>
      ))}
      {entry.subs.length > 3 ? <Text color={theme.secondary}>{`     +${entry.subs.length - 3} more tool uses`}</Text> : null}
    </Box>
  );
}

function StatusLine({ text }: { text: string }) {
  const { frame } = useAnimation({ interval: 120 });
  return (
    <Box marginTop={1}>
      <Text color={theme.claude}>{["·", "✢", "✳", "✶", "✻", "✽"][frame % 6]} </Text>
      <Text color={theme.secondary}>{text}</Text>
    </Box>
  );
}

/** What the footer shows: the session's and this month's spend on the key the session bills now, so a switch shows the new key's. */
const keySpend = (s: AgentSession) => spendOnKey(s.apiKey, s.activeSessionId ?? s.resume);

/** Claude Code's footer: a status line (model | folder | branch | …), then the mode on its own, so the right side stays empty. */
function Footer(p: { mode: string; model: string; agent: string; spent: KeySpend; cwd: string; count: string; focused: boolean; agents: Task[]; tasks: Tasks; viewing: string | null; branch: string; limit: string; hint: string; width: number }) {
  const [color, label] = MODE_LABELS[normalizePermissionMode(p.mode)] ?? [undefined, p.mode];
  const cwd = p.cwd === HOME || p.cwd.startsWith(HOME + "/") ? "~" + p.cwd.slice(HOME.length) : p.cwd;
  const parts: [string, string][] = [
    [resolveModelName(p.model), "cyan"],
    [cwd, "blue"],
    [p.branch, "yellow"],
    [p.agent, "magenta"],
    [`key …${p.spent.key.slice(-4)} · $${p.spent.session.toFixed(4)} · month $${p.spent.month.toFixed(2)}`, "green"],
    [p.limit, "gray"],
  ];
  const room = p.width - 4 - label.length;
  const extra = room >= 39 ? " (shift+tab to cycle) · ? for shortcuts" : room >= 21 ? " (shift+tab to cycle)" : "";
  return (
    <Box flexDirection="column" paddingX={2} width={p.width}>
      <Text wrap="truncate-end">
        {parts
          .filter(([text]) => text)
          .map(([text, c], i) => (
            <Text key={c}>
              {i ? <Text dimColor>{" | "}</Text> : null}
              <Text color={c} dimColor>
                {text}
              </Text>
            </Text>
          ))}
      </Text>
      {p.hint ? (
        <Text color={theme.warning}>{p.hint}</Text>
      ) : (
        <Text wrap="truncate-end">
          <Text color={color ? theme[color] : theme.secondary}>{label}</Text>
          {p.count ? (
            <>
              <Text color={theme.secondary}> · </Text>
              <Text color={theme.background} inverse={p.focused}>
                {p.count}
              </Text>
              <Text color={theme.secondary}>{p.focused ? " · enter to view tasks" : " · ↓ to manage"}</Text>
            </>
          ) : (
            <Text color={theme.secondary}>{extra}</Text>
          )}
        </Text>
      )}
      {p.agents.length ? <AgentRows agents={p.agents} tasks={p.tasks} viewing={p.viewing} width={p.width - 4} /> : null}
    </Box>
  );
}

/** Under the footer while subagents run in the background: the main thread, then each agent with its time and tokens,
 * "waiting" while it only waits on subagents of its own, or what it waits on once its turn has ended
 * ("waiting on 1 shell · Wait a bit · since 1:24 AM"). */
function AgentRows({ agents, tasks, viewing, width }: { agents: Task[]; tasks: Tasks; viewing: string | null; width: number }) {
  useAnimation({ interval: 1000 });
  // shortcut: the time of day only, as Claude Code shows it for today; a wait from an earlier day shows no date.
  const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return (
    <>
      {/* ⏺ marks what the screen shows: main, or the agent opened with f */}
      <Text bold={!viewing} color={viewing ? theme.secondary : undefined}>{`${viewing ? "◯" : "⏺"} main`}</Text>
      {agents.map((t) => {
        const waiting = tasks.waitingOn(t);
        const what = waiting ? `${waiting.label} · ${t.description} · since ${clock(waiting.since)}` : t.summary || t.description;
        return (
          <Box key={t.id} width={width} justifyContent="space-between">
            <Text bold={t.id === viewing} color={t.id === viewing ? undefined : theme.secondary} wrap="truncate-end">{`${t.id === viewing ? "⏺" : "◯"} ${t.subagentType || "agent"}  ${what}`}</Text>
            {waiting ? null : (
              <Box flexShrink={0} marginLeft={2}>
                <Text color={theme.secondary}>
                  {/* a finished agent (the one on screen) shows how long it ran, as in Claude Code, not a clock still counting */}
                  {tasks.idle(t) ? "waiting" : `${duration((t.status === "running" ? Date.now() : t.endedAt) - t.startedAt)}${t.tokens ? ` · ↓ ${shortCount(t.tokens)} tokens` : ""}`}
                </Text>
              </Box>
            )}
          </Box>
        );
      })}
    </>
  );
}

function Shortcuts() {
  const half = Math.ceil(SHORTCUTS.length / 2);
  const column = (list: [string, string][]) => (
    <Box flexDirection="column" marginRight={4}>
      {list.map(([key, desc]) => (
        <Text key={key} color={theme.secondary}>
          <Text bold>{key}</Text>
          {`  ${desc}`}
        </Text>
      ))}
    </Box>
  );
  return (
    <Box paddingX={2} flexWrap="wrap">
      {column([["/", "commands"], ...SHORTCUTS.slice(0, half)] as [string, string][])}
      {column(SHORTCUTS.slice(half))}
    </Box>
  );
}
