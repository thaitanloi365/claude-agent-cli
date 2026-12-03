#!/usr/bin/env node
/** cagent's command line: the REPL, one-shot and -p runs, and the auth / config / agents / skills / mcp / sessions commands. */

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import chalk from "chalk";
import { render, renderToString } from "ink";
import React from "react";
import { AgentSession, MissingApiKeyError, OUTPUT_FORMATS, runSingleTurn, VERSION, type OutputFormat } from "./agent.ts";
import {
  CLAUDE_CLI_SETTINGS,
  CONFIG_FILE,
  detectClaudeCliDefaults,
  EFFORTS,
  getApiKey,
  getSavedApiKey,
  loadConfig,
  loadDotEnv,
  maskApiKey,
  resolveModelName,
  saveConfig,
  themeName,
  type CagentConfig,
} from "./config.ts";
import { discoverAllMcpServers, renderMcpTable } from "./mcp.ts";
import { costLine, panel, table } from "./render.ts";
import { getSessions, renderSessionsTable } from "./sessions.ts";
import { discoverAllSkills, renderSkillsTable, syncSkillsToClaudeHome } from "./skills.ts";
import { TranscriptBuilder, type Item } from "./stream.ts";
import { BUILTIN_AGENTS, getAgentSpec, loadCustomAgents } from "./subagents.ts";
import { App, askBridge } from "./ui/App.tsx";
import { setTheme, terminalBackground, watchTerminalTheme } from "./ui/theme.ts";
import { ItemView } from "./ui/ItemView.tsx";
import { creditDashboard, recentActivity } from "./usage.ts";

const OPTIONS = {
  model: { type: "string", short: "m" },
  agent: { type: "string", short: "a" },
  "permission-mode": { type: "string" },
  mode: { type: "string" },
  "dangerously-skip-permissions": { type: "boolean" },
  skills: { type: "string" },
  mcp: { type: "string" },
  "api-key": { type: "string", short: "k" },
  key: { type: "string" },
  cwd: { type: "string" },
  resume: { type: "string", short: "r" },
  continue: { type: "boolean", short: "c" },
  effort: { type: "string" },
  "add-dir": { type: "string", multiple: true },
  "allowed-tools": { type: "string", multiple: true },
  allowedTools: { type: "string", multiple: true },
  "disallowed-tools": { type: "string", multiple: true },
  disallowedTools: { type: "string", multiple: true },
  "append-system-prompt": { type: "string" },
  print: { type: "boolean", short: "p" },
  "output-format": { type: "string" },
  "no-stream": { type: "boolean" },
  stream: { type: "boolean" },
  "no-thinking": { type: "boolean" },
  thinking: { type: "boolean" },
  limit: { type: "string", short: "n" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

type Flags = ReturnType<typeof parse>["values"];

function parse(argv: string[]) {
  return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
}

class UsageError extends Error {}

const HELP = `${chalk.bold("cagent")} ${VERSION} · Claude Code-style coding agent that bills your Anthropic API key

${chalk.bold("Usage")}
  cagent                          Interactive session
  cagent "prompt"                 Run one prompt and exit (also: cagent run "prompt")
  cagent -p "prompt"              Print only the final reply, for scripts
  git diff | cagent "review this" Pipe input in

${chalk.bold("Options")}
  -m, --model <name>              Model: opus, sonnet, haiku or a full ID
  -a, --agent <name>              Persona: ${Object.keys(BUILTIN_AGENTS).join(", ")}
  --mode, --permission-mode <m>   ask, acceptEdits, plan or bypass
  --dangerously-skip-permissions  Same as --mode bypass
  -c, --continue                  Continue the latest conversation in this folder
  -r, --resume <id>               Resume a conversation by ID
  --effort <level>                ${EFFORTS.join(", ")}
  --add-dir <dir>                 Another directory Claude may use (repeatable)
  --allowedTools <rules>          Tools to run without asking, e.g. "Bash(git *),Edit"
  --disallowedTools <rules>       Tools to deny, e.g. "Bash(rm *)"
  --append-system-prompt <text>   Text added to the end of the system prompt
  -p, --print                     Print only Claude's final reply; tools that need permission are denied
  --output-format <f>             Implies -p: text, json or stream-json
  --skills <all|off|a,b>          Skills to enable
  --mcp <all|off|a,b>             MCP servers to enable
  -k, --api-key <key>             API key (overrides env and saved config)
  --cwd <dir>                     Working directory
  --no-stream, --no-thinking      One-shot runs: no token streaming / no live reasoning
  -h, --help, -v, --version

${chalk.bold("Commands")}
  auth login|status|logout        Save or check the API key
  credits (balance, usage)        Spend recorded by cagent
  config show|set-model|set-effort|set-agent|set-mode|sync-claude
  agents list|show <name>         Personas
  skills list|show <name>|sync    Skills found in ~/.claude, ~/.agents, ~/.gemini
  mcp list|show <name>            MCP servers found in your configs
  sessions list|resume <id>       Saved conversations in this folder
`;

const filterList = (value?: string) => (value ? value.split(",").map((s) => s.trim()).filter(Boolean) : null);

/** Saved config with this run's flags on top. */
function sessionConfig(f: Flags): CagentConfig {
  if (f.effort && !(EFFORTS as readonly string[]).includes(f.effort)) throw new UsageError(`--effort: choose from ${EFFORTS.join(", ")}.`);
  const config = loadConfig();
  setTheme(themeName(config)); // before anything is drawn
  if (f.effort) config.effort = f.effort;
  if (f["add-dir"]?.length) config.add_dirs = f["add-dir"];
  const allowed = [...(f["allowed-tools"] ?? []), ...(f.allowedTools ?? [])];
  const disallowed = [...(f["disallowed-tools"] ?? []), ...(f.disallowedTools ?? [])];
  if (allowed.length) config.allowed_tools = allowed;
  if (disallowed.length) config.disallowed_tools = disallowed;
  if (f["append-system-prompt"]) config.append_system_prompt = f["append-system-prompt"];
  return config;
}

/** For "auto", the terminal's own answer on its background beats COLORFGBG, as in Claude Code; asked before Ink takes stdin. */
async function askBackground(config: CagentConfig): Promise<void> {
  if (themeName(config) === "auto") setTheme("auto", process.env.COLORFGBG, await terminalBackground());
}

/** For "auto", follow the terminal's theme changes while the UI runs; returns how to stop. */
function watchBackground(config: CagentConfig): () => void {
  return themeName(config) === "auto" ? watchTerminalTheme() : () => {};
}

function outputFormat(f: Flags): OutputFormat | null {
  const format = f["output-format"];
  if (format && !(OUTPUT_FORMATS as readonly string[]).includes(format)) throw new UsageError(`--output-format: choose from ${OUTPUT_FORMATS.join(", ")}.`);
  return (format as OutputFormat) ?? (f.print ? "text" : null);
}

function printError(title: string, message: string, hint?: string): void {
  process.stderr.write(
    panel([chalk.bold.red(message), ...(hint ? ["", `${chalk.cyan("Tip:")} ${hint}`] : [])], { title: chalk.bold.red(`✖ ${title}`), color: "red" }) + "\n",
  );
}

const AUTH_HINT = "Run 'cagent auth login' to save your Anthropic API key.";

/** --resume as given, or with --continue the newest session in the working directory. */
async function resumeId(f: Flags): Promise<string | null> {
  if (f.resume || !f.continue) return f.resume ?? null;
  const [latest] = await getSessions(f.cwd ?? process.cwd(), 1);
  if (!latest) {
    printError("Nothing to Continue", "No earlier conversation in this folder.");
    process.exit(1);
  }
  return latest.sessionId;
}

/** Piped input, read to EOF; like claude -p, it goes on without it when nothing arrives for a few seconds. */
export function readStdin(stdin: NodeJS.ReadStream = process.stdin, waitMs = 3000): Promise<string> {
  if (stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let data = "";
    const done = (text: string) => {
      clearTimeout(timer);
      stdin.off("data", onData).off("end", onEnd).off("error", onEnd);
      stdin.pause();
      resolve(text.trim());
    };
    const onData = (chunk: string) => {
      data += chunk;
      clearTimeout(timer);
    };
    const onEnd = () => done(data);
    const timer = setTimeout(() => {
      process.stderr.write(chalk.dim(`No stdin data received in ${waitMs / 1000}s, going on without it.\n`));
      done("");
    }, waitMs);
    stdin.setEncoding("utf8");
    stdin.on("data", onData).on("end", onEnd).on("error", onEnd);
  });
}

function permissionMode(f: Flags): string | null {
  return f["dangerously-skip-permissions"] ? "bypass" : (f["permission-mode"] ?? f.mode ?? null);
}

/** Flags that shape a session, carried into the resume command; API keys never are. */
const RESUME_FLAGS = ["model", "agent", "effort", "skills", "mcp", "add-dir", "allowed-tools", "allowedTools", "disallowed-tools", "disallowedTools", "append-system-prompt"] as const;

const shellWord = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);

/** The command that picks this conversation back up: from its folder (sessions are saved per folder, e.g. a worktree) with the flags it started with. */
export function resumeCommand(f: Flags, id: string, cwd: string): string {
  const mode = permissionMode(f);
  const flags = RESUME_FLAGS.flatMap((name) =>
    [f[name] ?? []].flat().flatMap((v) => (v.startsWith("-") ? [`--${name}=${v}`] : [`--${name}`, v])), // '=' keeps a value like '-x' from reading as a flag
  );
  const words = ["cagent", "--resume", id, ...(mode ? ["--mode", mode] : []), ...flags];
  return `cd ${shellWord(cwd)} && ${words.map(shellWord).join(" ")}`;
}

async function runRepl(f: Flags, resume: string | null): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printError("Needs a Terminal", "The interactive session needs a terminal.", 'Use cagent -p "prompt", or pipe a prompt in.');
    process.exit(1);
  }
  const bridge = askBridge();
  let session: AgentSession;
  try {
    session = new AgentSession({
      config: sessionConfig(f),
      apiKey: f["api-key"],
      model: f.model,
      agentName: f.agent,
      cwd: f.cwd,
      permissionMode: permissionMode(f),
      skillsFilter: filterList(f.skills),
      mcpFilter: filterList(f.mcp),
      resume,
      ask: bridge.ask,
    });
  } catch (error) {
    if (!(error instanceof MissingApiKeyError)) throw error;
    printError("Authentication Required", error.message, AUTH_HINT);
    process.exit(1);
  }
  await askBackground(session.config);
  const app = render(<App session={session} bridge={bridge} interactive />, { exitOnCtrlC: false, kittyKeyboard: { mode: "auto" } });
  const unwatch = watchBackground(session.config);
  await app.waitUntilExit();
  unwatch();
  session.close();
  const id = session.activeSessionId ?? session.resume;
  if (id) process.stdout.write(`${chalk.dim("Resume this session with:")} ${resumeCommand(f, id, session.cwd)}\n`);
  process.exit(0);
}

async function runOnce(f: Flags, prompt: string, resume: string | null): Promise<void> {
  const format = outputFormat(f);
  const config = sessionConfig(f);
  const common = {
    config,
    apiKey: f["api-key"],
    model: f.model,
    agentName: f.agent,
    cwd: f.cwd,
    permissionMode: permissionMode(f),
    skillsFilter: filterList(f.skills),
    mcpFilter: filterList(f.mcp),
    resume,
  };
  try {
    if (!format && process.stdout.isTTY) {
      // In a terminal: the same UI as the REPL, for one turn. Permission questions need a terminal on stdin too.
      const interactive = Boolean(process.stdin.isTTY);
      const bridge = askBridge();
      const session = new AgentSession({ ...common, ask: interactive ? bridge.ask : null });
      await askBackground(config);
      let result: any;
      const app = render(
        <App session={session} bridge={bridge} interactive={interactive} once={prompt} showThinking={!f["no-thinking"]} onExit={(r) => (result = r)} />,
        { exitOnCtrlC: false, stdin: interactive ? process.stdin : undefined },
      );
      const unwatch = interactive ? watchBackground(config) : () => {};
      await app.waitUntilExit();
      unwatch();
      process.exit(result && !result.is_error ? 0 : 1);
    }
    // Piped or -p: plain text, no UI.
    const builder = format
      ? null
      : new TranscriptBuilder(
          {
            commit: (item: Item) =>
              process.stdout.write((item.kind === "assistant" ? item.text : renderToString(<ItemView item={item} width={100} />)) + "\n"),
            live: () => {},
          },
          !f["no-thinking"],
        );
    const result = await runSingleTurn({
      ...common,
      prompt,
      stream: !f["no-stream"],
      outputFormat: format,
      onMessage: (msg) => builder?.handle(msg),
      onUsage: (usage) => builder && process.stdout.write(chalk.dim(costLine(usage)) + "\n"),
    });
    process.exit(format && (!result || result.is_error) ? 1 : 0);
  } catch (error) {
    if (error instanceof MissingApiKeyError) printError("Authentication Required", error.message, AUTH_HINT);
    else printError("Execution Error", error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    (rl as any)._writeToOutput = (s: string) => {
      if (s.includes(question)) process.stdout.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const fail = (message: string): never => {
  console.log(chalk.red(message));
  process.exit(1);
};

async function subcommand(name: string, args: string[], f: Flags): Promise<boolean> {
  const [action, target] = args;
  const cwd = f.cwd ?? process.cwd();
  switch (name) {
    case "credits":
    case "balance":
    case "usage":
      console.log(creditDashboard(getApiKey(f["api-key"]))() + "\n\n" + recentActivity());
      return true;
    case "auth":
      if (action === "login") {
        console.log(chalk.bold.cyan("Enter your Anthropic API Key (from platform.claude.com):"));
        const key = (f.key ?? f["api-key"] ?? (await promptHidden("API Key: "))).trim();
        if (!key) fail("API key cannot be empty.");
        const config = loadConfig();
        config.anthropic_api_key = key;
        saveConfig(config);
        console.log(chalk.bold.green("✔ Successfully saved Anthropic API Key!"));
        console.log(`Key configured: ${maskApiKey(key)}`);
        console.log("cagent queries now bill this key's Console org: Promotional credits first, then Credit balance.");
      } else if (action === "status") {
        const config = loadConfig();
        const source = process.env.ANTHROPIC_API_KEY ? "Environment (ANTHROPIC_API_KEY)" : config.anthropic_api_key ? `Config file (${CONFIG_FILE})` : "Not found";
        const key = getApiKey();
        console.log(table("Authentication Status", ["Setting", "Value"], [["API Key:", key ? maskApiKey(key) : chalk.red("Not configured")], ["Key Source:", source], ["Isolated Config Dir:", config.claude_home]]));
      } else if (action === "print-key") {
        // Claude's apiKeyHelper in sessions on the saved key: the key alone on stdout. Not in --help.
        const key = getSavedApiKey();
        if (key) process.stdout.write(`${key}\n`);
        else {
          process.stderr.write("no saved key\n");
          process.exitCode = 1;
        }
      } else if (action === "logout") {
        const config = loadConfig();
        config.anthropic_api_key = null;
        saveConfig(config);
        console.log(chalk.yellow("✔ Cleared saved API key from configuration."));
      } else throw new UsageError("cagent auth login|status|logout");
      return true;
    case "config": {
      const config = loadConfig();
      if (action === "show") {
        console.log(
          table("cagent Configuration", ["Setting", "Value"], [
            ["Default Model:", config.default_model],
            ["Default Agent:", config.default_agent],
            ["Permission Mode:", config.permission_mode],
            ["Extended Thinking:", String(config.extended_thinking)],
            ["Effort Level:", String(config.effort)],
            ["Reuse Claude CLI Config:", `${config.reuse_claude_cli_config} ${chalk.dim(`(${config.claude_settings_path})`)}`],
            ["Claude Home:", config.claude_home],
          ]),
        );
        return true;
      }
      if (action === "set-model" && target) {
        config.default_model = resolveModelName(args.slice(1).join(" "));
        saveConfig(config);
        console.log(chalk.green(`✔ Updated default model to '${config.default_model}'.`));
      } else if (action === "set-effort" && target) {
        const effort = target.toLowerCase().trim();
        if (!(EFFORTS as readonly string[]).includes(effort)) fail(`Invalid effort level. Choose from: ${EFFORTS.join(", ")}`);
        config.effort = effort;
        saveConfig(config);
        console.log(chalk.green(`✔ Updated thinking reasoning effort to '${effort}'.`));
      } else if (action === "sync-claude") {
        const detected = detectClaudeCliDefaults();
        config.default_model = detected.model;
        config.effort = detected.effort;
        saveConfig(config);
        console.log(chalk.bold.green(`✔ Successfully synced from ${CLAUDE_CLI_SETTINGS}:`));
        console.log(` - Default Model: ${chalk.bold.cyan(detected.model)}`);
        console.log(` - Reasoning Effort: ${chalk.bold.magenta(detected.effort)}`);
      } else if (action === "set-agent" && target) {
        config.default_agent = target;
        saveConfig(config);
        console.log(chalk.green(`✔ Updated default agent persona to '${target}'.`));
      } else if (action === "set-mode" && target) {
        if (!["acceptEdits", "ask", "bypass"].includes(target)) fail("Invalid mode. Must be 'acceptEdits', 'ask', or 'bypass'.");
        config.permission_mode = target;
        saveConfig(config);
        console.log(chalk.green(`✔ Updated default permission mode to '${target}'.`));
      } else throw new UsageError("cagent config show|set-model <m>|set-effort <e>|set-agent <a>|set-mode <m>|sync-claude");
      return true;
    }
    case "agents":
      if (action === "list" || !action) {
        const rows = Object.entries(BUILTIN_AGENTS).map(([n, s]) => [chalk.bold.cyan(n), chalk.green((s.tools ?? []).join(", ")), s.description]);
        for (const [n, s] of Object.entries(loadCustomAgents(cwd))) rows.push([chalk.bold.cyan(`${n} (custom)`), chalk.green((s.tools ?? []).join(", ")), s.description ?? ""]);
        console.log(table("Available Agent Profiles", ["Agent", "Tools", "Description"], rows));
      } else if (action === "show" && target) {
        const spec = getAgentSpec(target, cwd) ?? fail(`Agent '${target}' not found.`);
        console.log(`${chalk.bold.cyan("Agent:")} ${target}`);
        console.log(`${chalk.bold("Description:")} ${spec.description ?? ""}`);
        console.log(`${chalk.bold.green("Tools:")} ${(spec.tools ?? []).join(", ")}`);
        console.log(`\n${chalk.bold.magenta("System Persona Prompt:")}\n${spec.prompt ?? ""}`);
      } else throw new UsageError("cagent agents list|show <name>");
      return true;
    case "skills":
      if (action === "list" || !action) console.log(renderSkillsTable(discoverAllSkills(cwd)));
      else if (action === "sync") {
        const config = loadConfig();
        const linked = syncSkillsToClaudeHome(config.claude_home);
        console.log(chalk.bold.green(`✔ Successfully synced ${linked.length} skills into ${config.claude_home}/skills`));
      } else if (action === "show" && target) {
        const info = discoverAllSkills(cwd)[target] ?? fail(`Skill '${target}' not found.`);
        const path = `${info.path}/SKILL.md`;
        console.log(`${chalk.bold.cyan("Skill:")} ${target} ${chalk.dim(`(${path})`)}\n`);
        console.log(readFileSync(path, "utf8"));
      } else throw new UsageError("cagent skills list|show <name>|sync");
      return true;
    case "mcp":
      if (action === "list" || !action) console.log(renderMcpTable(discoverAllMcpServers(cwd)));
      else if (action === "show" && target) {
        const server = discoverAllMcpServers(cwd)[target] ?? fail(`MCP server '${target}' not found.`);
        console.log(`${chalk.bold.cyan("MCP Server:")} ${target}`);
        console.log(JSON.stringify(server, null, 2));
      } else throw new UsageError("cagent mcp list|show <name>");
      return true;
    case "sessions":
      if (action === "list" || !action) console.log(renderSessionsTable(await getSessions(cwd, Number(f.limit ?? 15))));
      else if (action === "resume" && target) await runRepl(f, target);
      else throw new UsageError("cagent sessions list|resume <id>");
      return true;
  }
  return false;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  loadDotEnv();
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    printError("Usage", error instanceof Error ? error.message : String(error), "cagent --help lists the options.");
    process.exit(2);
  }
  const f = parsed.values;
  const positionals = parsed.positionals;
  if (f.help) return void process.stdout.write(HELP);
  if (f.version) return void console.log(VERSION);
  try {
    const [first, ...rest] = positionals;
    if (first === "chat") return await runRepl(f, await resumeId(f));
    if (first && first !== "run" && (await subcommand(first, rest, f))) return;
    const words = first === "run" ? rest : positionals;
    const piped = await readStdin();
    let prompt = words.join(" ");
    if (piped) prompt = prompt ? `${prompt}\n\n[Piped Input]:\n${piped}` : piped;
    const resume = await resumeId(f);
    if (prompt) return await runOnce(f, prompt, resume);
    if (outputFormat(f)) {
      printError("Nothing to Print", '-p needs a prompt: cagent -p "…", or pipe one in.');
      process.exit(1);
    }
    await runRepl(f, resume);
  } catch (error) {
    if (error instanceof UsageError) {
      printError("Usage", error.message);
      process.exit(2);
    }
    throw error;
  }
}

if (import.meta.main ?? true) await main();
