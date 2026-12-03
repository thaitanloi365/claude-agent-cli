/** The Claude Agent SDK side: options, the long-lived interactive session, and one-shot runs. */

import {
  query,
  type CanUseTool,
  type ModelInfo,
  type Options,
  type Query,
  type SDKMessage,
  type SDKRateLimitInfo,
  type SDKResultMessage,
  type SDKUserMessage,
  type SlashCommand,
} from "@anthropic-ai/claude-agent-sdk";
import { execFile } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, renameSync, statSync, unwatchFile, watchFile, writeFileSync, type Stats } from "node:fs";
import { join, resolve } from "node:path";
import { CONFIG_FILE, getApiKey, getSavedApiKey, loadConfig, promptSuggestionsEnabled, readJson, resolveModelName, usesSavedKey, type CagentConfig } from "./config.ts";
import { getActiveMcpServers } from "./mcp.ts";
import { asPermissionMode, createPermissionCallback, normalizePermissionMode, type Ask } from "./permissions.ts";
import { syncSkillsToClaudeHome } from "./skills.ts";
import { getAgentDefinitions, getAgentSpec } from "./subagents.ts";
import { createInprocessMcpServer } from "./tools.ts";
import { getSessionSpent, recordUsage, tokensOf, type QueryUsage } from "./usage.ts";

export const VERSION = "0.2.0";

export class MissingApiKeyError extends Error {
  constructor() {
    super("Anthropic API Key not found! Run 'cagent auth login' or export ANTHROPIC_API_KEY.");
  }
}

export const OUTPUT_FORMATS = ["text", "json", "stream-json"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

/** Writes messages to stdout as `claude -p --output-format …` does. */
export function printModeWriter(format: OutputFormat, write: (line: string) => void = (line) => process.stdout.write(line + "\n")) {
  return (data: Record<string, any>) => {
    const kind = String(data.type ?? "");
    if (kind.startsWith("control_") || kind === "keep_alive" || data.sdk_host_only === true) return; // the SDK's own protocol
    if (format === "stream-json" || (format === "json" && kind === "result")) write(JSON.stringify(data));
    else if (format === "text" && kind === "result") write(data.result ?? "");
  };
}

/** How often a session on the saved key looks for a new one, and Claude's own refresh of it should that look miss. */
const CONFIG_POLL_MS = 2000;
const KEY_HELPER_TTL_MS = "60000";

const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * Claude's apiKeyHelper for a session on the saved key: this cagent printing it (`auth print-key`), so a new saved key needs no restart.
 * The entry runs alone when it can (dist/cli.js behind /opt/homebrew/bin/cagent finds node by its shebang, so a Node upgrade can't break it); a source file needs the runtime.
 */
export function keyHelperCommand(entry = process.argv[1] ?? "", runtime = process.execPath): string {
  const script = resolve(entry);
  const alone = !/\.(ts|tsx|mts)$/.test(script) && runsAlone(script);
  return alone ? `${shellQuote(script)} auth print-key` : `${shellQuote(runtime)} ${shellQuote(script)} auth print-key`;
}

function runsAlone(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** True when `helper` prints `key`: Claude drops the key it holds before it asks, so a helper that fails would leave it none. */
function helperPrints(helper: string, key: string): Promise<boolean> {
  return new Promise((done) =>
    execFile("/bin/sh", ["-c", helper], { timeout: 10_000 }, (error, stdout) => done(!error && String(stdout).trim() === key)),
  );
}

/**
 * Claude Code's settings (when cagent reuses them) plus the helper, in an owner-only file under cagent's Claude home: a path, since the
 * SDK puts a settings object on claude's command line, where `ps` shows it (settings can hold MCP servers' tokens).
 */
function writeFlagSettings(config: CagentConfig, claudeSettings: string | undefined, helper: string): string {
  mkdirSync(config.claude_home, { recursive: true });
  const path = join(config.claude_home, "flag-settings.json");
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...(claudeSettings ? (readJson(claudeSettings) ?? {}) : {}), apiKeyHelper: helper }), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  return path;
}

export type SessionSettings = {
  config: CagentConfig;
  apiKey: string;
  /** Set for a session on the saved key: Claude asks this command for the key instead of reading ANTHROPIC_API_KEY. */
  keyHelper?: string | null;
  model: string;
  agentName: string;
  cwd: string;
  permissionMode: () => string;
  canUseTool: CanUseTool;
  skillsFilter?: string[] | null;
  mcpFilter?: string[] | null;
  resume?: string | null;
  includePartialMessages: boolean;
};

export function buildOptions(s: SessionSettings): Options {
  const { config } = s;
  const model = resolveModelName(s.model);
  const spec = getAgentSpec(s.agentName, s.cwd);
  let append = spec ? `\n\n[Active Agent Persona: ${s.agentName.toUpperCase()}]\n${spec.prompt}` : "";
  if (config.append_system_prompt) append += `\n\n${config.append_system_prompt}`;

  syncSkillsToClaudeHome(config.claude_home);
  let skills: string[] | "all" = "all";
  if (s.skillsFilter?.length && !s.skillsFilter.includes("all")) {
    skills = s.skillsFilter.some((name) => name === "none" || name === "off") ? [] : s.skillsFilter;
  }
  const settingsPath = config.claude_settings_path;
  const claudeSettings = config.reuse_claude_cli_config && settingsPath && existsSync(settingsPath) ? settingsPath : undefined;
  const mode = asPermissionMode(s.permissionMode());

  const options: Options = {
    model,
    fallbackModel: config.fallback_model ? resolveModelName(config.fallback_model) : undefined,
    cwd: s.cwd,
    // A persona that can run commands can also start subagents and stop background tasks, as Claude Code can.
    tools: spec?.tools?.includes("Bash") ? [...spec.tools, "Agent", "TaskStop"] : spec?.tools,
    allowedTools: config.allowed_tools ?? [],
    disallowedTools: config.disallowed_tools ?? [],
    additionalDirectories: config.add_dirs ?? [],
    permissionMode: mode,
    // Lets /permission and Shift+Tab reach bypass later; it bypasses nothing by itself.
    allowDangerouslySkipPermissions: true,
    canUseTool: s.canUseTool,
    thinking: !config.extended_thinking
      ? { type: "disabled" }
      : config.thinking_budget_tokens
        ? { type: "enabled", budgetTokens: config.thinking_budget_tokens }
        : { type: "adaptive" },
    effort: (config.effort ?? undefined) as Options["effort"],
    maxBudgetUsd: config.max_budget_per_run_usd ?? undefined,
    agents: getAgentDefinitions(model, s.cwd),
    mcpServers: { ...getActiveMcpServers(s.mcpFilter, s.cwd), "cagent-system-tools": createInprocessMcpServer(s.cwd) } as Options["mcpServers"],
    skills,
    settingSources: ["user", "project", "local"],
    settings: s.keyHelper ? writeFlagSettings(config, claudeSettings, s.keyHelper) : claudeSettings,
    resume: s.resume ?? undefined,
    includePartialMessages: s.includePartialMessages,
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: s.apiKey,
      // cagent's own Claude home, so your Claude Code login is never touched.
      CLAUDE_CONFIG_DIR: config.claude_home,
      CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
      CLAUDE_AGENT_SDK_CLIENT_APP: `cagent/${VERSION}`,
    },
  };
  if (s.keyHelper) {
    // ANTHROPIC_API_KEY would win over the helper, even one from cagent's own environment.
    delete options.env!.ANTHROPIC_API_KEY;
    options.env!.CLAUDE_CODE_API_KEY_HELPER_TTL_MS = KEY_HELPER_TTL_MS;
  }
  if (append) options.systemPrompt = { type: "preset", preset: "claude_code", append };
  return options;
}

/** A user message with the pending note and pasted PNGs (base64) before the typed text, so /rewind can find what was typed. */
export function userMessage(text: string, note = "", images: readonly string[] = [], priority?: "next"): SDKUserMessage {
  const blocks: any[] = note ? [{ type: "text", text: note }] : [];
  for (const data of images) blocks.push({ type: "image", source: { type: "base64", media_type: "image/png", data } });
  const content = blocks.length ? [...blocks, { type: "text", text }] : text;
  return { type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...(priority ? { priority } : {}) } as SDKUserMessage;
}

/** An async iterable we can push prompts into: the stream-input side of one query(). */
export class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private wake?: () => void;
  private closed = false;

  push(message: SDKUserMessage): void {
    this.items.push(message);
    this.wake?.();
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (true) {
      while (this.items.length) yield this.items.shift()!;
      if (this.closed) return;
      await new Promise<void>((done) => (this.wake = done));
      this.wake = undefined;
    }
  }
}

export type SessionListener = {
  message(msg: SDKMessage): void;
  turnEnd(usage: QueryUsage, result: SDKResultMessage): void;
  busy(busy: boolean): void;
  suggestion(text: string): void;
  /** The session now bills another key (a new saved key). */
  keyChanged(): void;
  ended(error?: unknown): void;
};

const quiet: SessionListener = { message() {}, turnEnd() {}, busy() {}, suggestion() {}, keyChanged() {}, ended() {} };

export type SessionInit = {
  config?: CagentConfig;
  apiKey?: string | null;
  model?: string | null;
  agentName?: string | null;
  cwd?: string;
  permissionMode?: string | null;
  skillsFilter?: string[] | null;
  mcpFilter?: string[] | null;
  resume?: string | null;
  ask?: Ask | null;
  /** For tests: stands in for the SDK's query(). */
  query?: typeof query;
};

/** One conversation, kept on a single SDK connection that is read the whole time, turn or no turn. */
export class AgentSession {
  config: CagentConfig;
  apiKey: string;
  /** Set when the session bills to the saved key: Claude gets it from this command, and a new saved key reaches it at once. */
  keyHelper: string | null;
  /** The running Claude asks keyHelper for its key (false: it was given apiKey, as when the saved key was gone at its start). */
  private onHelper = false;
  model: string;
  agentName: string;
  cwd: string;
  permissionMode: string;
  skillsFilter?: string[] | null;
  mcpFilter?: string[] | null;
  resume: string | null;
  activeSessionId: string | null = null;
  lastResult: SDKResultMessage | null = null;
  rateLimit: SDKRateLimitInfo | null = null; // sent only when the auth has a usage window
  /** The CLI's cost is a running total for the connection; a resumed session's starts from its saved spend. */
  sessionSpent: number;
  nextNote = ""; // rides on the next message: a persona switch, or `!cmd` output
  resumeAt: string | null = null; // set by rewind: the next start loads the conversation only up to here
  suggestion = "";
  busy = false;
  commands: SlashCommand[] = [];
  models: ModelInfo[] = [];
  listener: SessionListener = quiet;

  private q: Query | null = null;
  private input = new InputQueue();
  private generation = 0;
  private turnPrompts: string[] = [];
  private canUseTool: CanUseTool;
  private query: typeof query;

  constructor(init: SessionInit = {}) {
    this.config = init.config ?? loadConfig();
    const key = getApiKey(init.apiKey);
    if (!key) throw new MissingApiKeyError();
    this.apiKey = key;
    this.keyHelper = usesSavedKey(init.apiKey) ? keyHelperCommand() : null;
    this.model = init.model || this.config.default_model;
    this.agentName = init.agentName || this.config.default_agent;
    this.cwd = resolve(init.cwd ?? process.cwd());
    this.permissionMode = normalizePermissionMode(init.permissionMode || this.config.permission_mode);
    this.skillsFilter = init.skillsFilter;
    this.mcpFilter = init.mcpFilter;
    this.resume = init.resume ?? null;
    this.sessionSpent = this.resume ? getSessionSpent(this.resume) : 0;
    this.canUseTool = createPermissionCallback(() => this.permissionMode, init.ask ?? null);
    this.query = init.query ?? query;
  }

  get connected(): boolean {
    return this.q !== null;
  }

  async start(): Promise<void> {
    // On the saved key only while the helper prints it; else the key this session already holds, never none.
    const saved = this.keyHelper ? getSavedApiKey() : null;
    this.onHelper = saved !== null && (await helperPrints(this.keyHelper!, saved));
    if (this.onHelper) this.apiKey = saved!;
    const options = buildOptions({
      config: this.config,
      apiKey: this.apiKey,
      keyHelper: this.onHelper ? this.keyHelper : null,
      model: this.model,
      agentName: this.agentName,
      cwd: this.cwd,
      permissionMode: () => this.permissionMode,
      canUseTool: this.canUseTool,
      skillsFilter: this.skillsFilter,
      mcpFilter: this.mcpFilter,
      resume: this.resume,
      includePartialMessages: true,
    });
    options.enableFileCheckpointing = true; // lets rewind undo Claude's file edits
    // A short line on what each subagent is doing, for its footer row as in Claude Code; CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES=1 turns it off.
    options.agentProgressSummaries = true;
    options.forwardSubagentText = true; // a subagent's own replies too, for its read-only view (f in the Background list)
    options.resumeSessionAt = this.resumeAt ?? undefined;
    this.resumeAt = null;
    if (promptSuggestionsEnabled(this.config)) {
      options.promptSuggestions = true;
      // Without this the CLI's remote feature flag keeps suggestions off in SDK sessions.
      options.env!.CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION = process.env.CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION ?? "1";
    }
    const generation = ++this.generation;
    const input = (this.input = new InputQueue());
    const q = (this.q = this.query({ prompt: input, options }));
    void (async () => {
      try {
        for await (const msg of q) {
          if (generation !== this.generation) return;
          this.handle(msg);
        }
        if (generation === this.generation) this.connectionLost();
      } catch (error) {
        if (generation === this.generation) this.connectionLost(error);
      }
    })();
    const init = await q.initializationResult();
    this.commands = init.commands ?? [];
    this.models = init.models ?? [];
    if (this.onHelper && !this.watching) {
      this.watching = (curr: Stats, prev: Stats) => {
        if (curr.mtimeMs !== prev.mtimeMs) void this.savedKeyChanged();
      };
      // Never what keeps cagent running: the session's own Claude does that.
      watchFile(CONFIG_FILE, { interval: CONFIG_POLL_MS }, this.watching).unref();
    }
  }

  private watching: ((curr: Stats, prev: Stats) => void) | null = null;

  /** The saved key changed (cagent auth login, AuraPod): Claude drops the key it holds and asks the helper again at its next request. */
  async savedKeyChanged(): Promise<void> {
    if (!this.onHelper || !this.keyHelper) return;
    const key = getSavedApiKey();
    if (!key || key === this.apiKey) return;
    if (!(await helperPrints(this.keyHelper, key))) {
      process.stderr.write("cagent: the new saved key can't be read back through `cagent auth print-key`; this session keeps its key\n");
      return;
    }
    this.apiKey = key;
    this.listener.keyChanged();
    try {
      await this.q?.applyFlagSettings({ apiKeyHelper: this.keyHelper });
    } catch (error) {
      // Claude's own refresh (KEY_HELPER_TTL_MS) still moves it within a minute.
      process.stderr.write(`cagent: could not hand Claude the new saved key: ${error instanceof Error ? error.message : error}\n`);
    }
  }

  private connectionLost(error?: unknown): void {
    this.q = null;
    this.setBusy(false);
    this.listener.ended(error);
  }

  private setBusy(busy: boolean): void {
    if (this.busy !== busy) {
      this.busy = busy;
      this.listener.busy(busy);
    }
  }

  private handle(msg: SDKMessage): void {
    const m = msg as any;
    if (msg.type === "system" && m.subtype === "init") {
      this.activeSessionId = msg.session_id;
      this.setBusy(true);
    } else if ((msg.type === "stream_event" || msg.type === "assistant") && msg.parent_tool_use_id == null) {
      this.setBusy(true); // also a turn Claude began on its own, e.g. when a background task finished
    } else if (msg.type === "rate_limit_event") {
      this.rateLimit = msg.rate_limit_info;
    } else if (msg.type === "prompt_suggestion") {
      this.suggestion = msg.suggestion ?? "";
      this.listener.suggestion(this.suggestion);
    } else if (msg.type === "conversation_reset") {
      this.sessionSpent = 0;
    }
    this.listener.message(msg);
    if (msg.type === "result") this.endTurn(msg);
  }

  private endTurn(result: SDKResultMessage): void {
    this.activeSessionId = result.session_id;
    this.lastResult = result;
    const running = result.total_cost_usd || 0;
    // Error results can report 0, so the baseline never falls; resets come as conversation_reset.
    const cost = Math.max(0, running - this.sessionSpent);
    this.sessionSpent = Math.max(this.sessionSpent, running);
    const usage = recordUsage({
      session_id: result.session_id,
      apiKey: this.apiKey, // the key at the turn's end: a turn that spans a switch counts on the new one
      model: this.model,
      agent: this.agentName,
      prompt: this.turnPrompts.join("\n"),
      duration_ms: result.duration_ms,
      ...tokensOf(result.usage),
      cost_usd: cost,
    });
    this.turnPrompts = [];
    if (!(result as any).queued_turn_count) this.setBusy(false);
    this.listener.turnEnd(usage, result);
  }

  /** Send a prompt. While Claude works it joins the running turn at the next chance, as in Claude Code. */
  send(text: string, images: readonly string[] = []): void {
    if (!this.q) throw new Error("Agent session is not started. Call start() first.");
    this.input.push(userMessage(text, this.nextNote, images, this.busy ? "next" : undefined));
    this.nextNote = "";
    this.suggestion = "";
    this.turnPrompts.push(text);
    this.setBusy(true);
  }

  async interrupt(): Promise<void> {
    try {
      await this.q?.interrupt();
    } catch {
      // nothing running, or the connection is gone
    }
  }

  /** Stop a background shell or subagent; its task_notification says when it has. */
  async stopTask(taskId: string): Promise<void> {
    await this.q?.stopTask(taskId);
  }

  async setPermissionMode(mode: string): Promise<void> {
    this.permissionMode = normalizePermissionMode(mode);
    await this.q?.setPermissionMode(asPermissionMode(this.permissionMode));
  }

  async setModel(model: string): Promise<void> {
    await this.q?.setModel(model);
    this.model = model;
  }

  /** Reconnect with the current settings, keeping the conversation. */
  async restart(): Promise<void> {
    if (this.activeSessionId) this.resume = this.activeSessionId;
    this.close();
    await this.start();
  }

  /**
   * Change persona mid-conversation. A resumed session keeps the system prompt saved in its transcript,
   * so the new persona's instructions ride on the next message; the restart applies its tools.
   */
  async switchAgent(name: string): Promise<void> {
    const previous = this.agentName;
    this.agentName = name;
    try {
      await this.restart();
    } catch (error) {
      this.agentName = previous;
      throw error;
    }
    const spec = getAgentSpec(name, this.cwd);
    if (spec && this.activeSessionId) {
      this.nextNote += `[Agent persona switched to ${name.toUpperCase()}. These instructions replace any earlier persona.]\n${spec.prompt}\n\n`;
    }
  }

  /** Undo from one prompt on: Claude's file edits since it, the conversation from it, or both. */
  async rewind(promptUuid: string, before: string | null, what: { files: boolean; conversation: boolean }): Promise<void> {
    if (what.files && this.q) {
      const done = await this.q.rewindFiles(promptUuid); // first: it needs the connection that saw the prompt
      if (!done.canRewind) throw new Error(done.error ?? "These files can't be rewound.");
    }
    if (what.conversation) {
      if (before === null) {
        // rewinding to the first prompt leaves nothing to keep
        this.activeSessionId = this.resume = null;
        this.sessionSpent = 0;
      }
      this.resumeAt = before;
      await this.restart();
    }
    this.suggestion = "";
  }

  /** Carry on an earlier conversation (/resume) in place of this one. */
  async switchSession(sessionId: string): Promise<void> {
    const previous = [this.activeSessionId, this.resume, this.sessionSpent] as const;
    this.activeSessionId = this.resume = sessionId;
    this.sessionSpent = getSessionSpent(sessionId); // the CLI's running total starts from its old spend
    try {
      await this.restart();
    } catch (error) {
      [this.activeSessionId, this.resume, this.sessionSpent] = previous;
      await this.restart(); // back to the conversation we were in, so a bad ID doesn't leave cagent unconnected
      throw error;
    }
    this.suggestion = "";
  }

  close(): void {
    if (this.watching) unwatchFile(CONFIG_FILE, this.watching);
    this.watching = null;
    this.generation++;
    this.input.close();
    this.q?.close();
    this.q = null;
    this.turnPrompts = [];
    this.setBusy(false);
  }
}

export type SingleTurn = {
  prompt: string;
  config?: CagentConfig;
  apiKey?: string | null;
  model?: string | null;
  agentName?: string | null;
  cwd?: string;
  permissionMode?: string | null;
  skillsFilter?: string[] | null;
  mcpFilter?: string[] | null;
  resume?: string | null;
  stream?: boolean;
  outputFormat?: OutputFormat | null;
  ask?: Ask | null;
  onMessage?: (msg: SDKMessage) => void;
  onUsage?: (usage: QueryUsage) => void;
  /** Where -p output goes; stdout by default. */
  write?: (line: string) => void;
  query?: typeof query;
};

/**
 * One prompt, one turn. With outputFormat it runs as `claude -p` does: only that output on stdout,
 * and a tool that needs permission is denied rather than asked about.
 */
export async function runSingleTurn(t: SingleTurn): Promise<SDKResultMessage | undefined> {
  const config = t.config ?? loadConfig();
  const apiKey = getApiKey(t.apiKey);
  if (!apiKey) throw new MissingApiKeyError();
  const agentName = t.agentName || config.default_agent;
  const model = t.model || config.default_model;
  const mode = t.permissionMode || config.permission_mode;
  const options = buildOptions({
    config,
    apiKey,
    model,
    agentName,
    cwd: resolve(t.cwd ?? process.cwd()),
    permissionMode: () => mode,
    canUseTool: createPermissionCallback(() => mode, t.outputFormat ? null : (t.ask ?? null)),
    skillsFilter: t.skillsFilter,
    mcpFilter: t.mcpFilter,
    resume: t.resume,
    includePartialMessages: (t.stream ?? true) && !t.outputFormat,
  });
  const write = t.outputFormat ? printModeWriter(t.outputFormat, t.write) : undefined;
  // A resumed session's total_cost_usd includes its earlier turns, which the ledger already holds.
  const alreadySpent = t.resume ? getSessionSpent(t.resume) : 0;
  let result: SDKResultMessage | undefined;
  // Stream input keeps the connection open for permission callbacks; the input ends once the turn does.
  const input = new InputQueue();
  input.push(userMessage(t.prompt));
  for await (const msg of (t.query ?? query)({ prompt: input, options })) {
    write?.(msg as any);
    t.onMessage?.(msg);
    if (msg.type === "result") {
      result = msg;
      const usage = recordUsage({
        session_id: msg.session_id,
        apiKey,
        model,
        agent: agentName,
        prompt: t.prompt,
        duration_ms: msg.duration_ms,
        ...tokensOf(msg.usage),
        cost_usd: Math.max(0, (msg.total_cost_usd || 0) - alreadySpent),
      });
      t.onUsage?.(usage);
      input.close();
    }
  }
  return result;
}
