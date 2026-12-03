/** REPL helpers with no UI: slash commands, completions, history, `!` shell, clipboard images, git and limits. */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import type { ModelInfo, SDKRateLimitInfo, SlashCommand } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { resolveModelName } from "./config.ts";
import { table } from "./render.ts";
import { BUILTIN_AGENTS } from "./subagents.ts";

// name -> [argument hint, description]; one table drives the menu and /help.
export const COMMANDS: Record<string, [string, string]> = {
  "/help": ["", "Show commands and shortcuts"],
  "/model": ["[name]", "Show or switch the model"],
  "/agent": ["[name]", "Show or switch the agent persona"],
  "/permission": ["[mode]", "Show or change the permission mode"],
  "/thinking": ["[on|off]", "Show or hide Claude's live reasoning"],
  "/rewind": ["", "Go back to before an earlier prompt: code, conversation or both"],
  "/resume": ["[id]", "Carry on an earlier conversation from this folder"],
  "/credits": ["", "Spend recorded by cagent and where to see the real balance"],
  "/cost": ["", "Total cost across all queries"],
  "/skills": ["", "List discovered skills"],
  "/mcp": ["", "List configured MCP servers"],
  "/clear": ["", "Clear the screen"],
  "/exit": ["", "Exit cagent"],
};
export const ALIASES: Record<string, string> = { "/?": "/help", "/balance": "/credits", "/usage": "/cost", "/quit": "/exit" };

export const PERMISSION_CHOICES: [string, string][] = [
  ["ask", "Ask before each tool runs"],
  ["acceptEdits", "Auto-accept file edits, ask for the rest"],
  ["plan", "Read-only: Claude plans, nothing changes"],
  ["bypass", "Run every tool without asking"],
];

/** Footer label and colour for each mode, as Claude Code shows them. */
/** Each mode's label, and its colour as a theme key, so it follows the theme. */
export const MODE_LABELS: Record<string, ["acceptEdits" | "plan" | "error" | undefined, string]> = {
  default: [undefined, "ask before tools"],
  acceptEdits: ["acceptEdits", "⏵⏵ accept edits on"],
  plan: ["plan", "⏸ plan mode on"],
  bypassPermissions: ["error", "⏵⏵ bypass permissions on"],
};

export const EXAMPLE_PROMPTS = [
  "fix the failing tests",
  "explain how this project is laid out",
  "review my uncommitted changes",
  "find dead code",
  "add a test for the last bug fix",
];

/** True for '/model opus', false for a pasted path like '/var/folders/x.png describe this'. */
export function isSlashCommand(text: string): boolean {
  const first = text.trim().split(/\s+/, 1)[0] ?? "";
  return first.startsWith("/") && !first.slice(1).includes("/");
}

export function firstSentence(text: string, limit = 80): string {
  const sentence = text.split(". ")[0]!.trim();
  return sentence.length <= limit ? sentence : sentence.slice(0, limit - 1) + "…";
}

export type Completion = { value: string; label: string; meta: string; start: number };

const SKIP_PATHS = new Set([".git", ".venv", "node_modules", "__pycache__", ".DS_Store"]);

/** Files under cwd: git's list when it is a repo, else a bounded walk. Read once per session. */
export function listFiles(cwd: string, limit = 20_000): string[] {
  try {
    const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    });
    return out
      .split("\n")
      .filter((path) => path && !path.split("/").some((part) => SKIP_PATHS.has(part)))
      .slice(0, limit);
  } catch {
    const files: string[] = [];
    const walk = (dir: string, depth: number) => {
      if (files.length >= limit || depth > 8) return;
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (SKIP_PATHS.has(name)) continue;
        const path = join(dir, name);
        files.push(relative(cwd, path));
        walk(path, depth + 1);
      }
    };
    walk(cwd, 0);
    return files;
  }
}

/** Paths matching what follows @: a substring match, ranked by basename hits, then by shortness. */
export function matchFiles(files: string[], needle: string, limit = 15): string[] {
  const q = needle.toLowerCase();
  const dirs = new Set<string>();
  for (const file of files) {
    for (let i = file.indexOf("/"); i > 0; i = file.indexOf("/", i + 1)) dirs.add(file.slice(0, i + 1));
  }
  const candidates = [...dirs, ...files].filter((path) => path.toLowerCase().includes(q));
  const score = (path: string) => {
    const name = basename(path).toLowerCase();
    return (name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2) * 10_000 + path.length;
  };
  return candidates.sort((a, b) => score(a) - score(b)).slice(0, limit);
}

export type CompletionSource = {
  sdkCommands: SlashCommand[];
  models: ModelInfo[];
  files: () => string[];
};

export function sdkCommandNames(commands: SlashCommand[]): Set<string> {
  return new Set(commands.map((c) => c.name).filter(Boolean));
}

function commandItems(sdk: SlashCommand[]): [string, string, string][] {
  const items: [string, string, string][] = Object.entries(COMMANDS).map(([name, [hint, desc]]) => [name, `${name} ${hint}`.trim(), desc]);
  for (const c of sdk) {
    const name = "/" + String(c.name ?? "").split(" ")[0];
    // No argumentHint: some run past 100 columns and push the descriptions off screen.
    if (!(name in COMMANDS) && !(name in ALIASES)) items.push([name, name, firstSentence(c.description ?? "")]);
  }
  return items;
}

function argumentItems(cmd: string, models: ModelInfo[]): [string, string][] {
  if (cmd === "/model") {
    if (models.length) return models.filter((m) => m.value).map((m) => [m.value, m.description || m.displayName || ""]);
    return ["opus", "sonnet", "haiku"].map((alias) => [alias, resolveModelName(alias)]);
  }
  if (cmd === "/agent") return Object.entries(BUILTIN_AGENTS).map(([name, spec]) => [name, firstSentence(spec.description, 60)]);
  if (cmd === "/permission") return PERMISSION_CHOICES;
  if (cmd === "/thinking") return [["on", "Stream Claude's reasoning live"], ["off", "Hide the reasoning stream"]];
  return [];
}

/** The menu for the text before the cursor: slash commands, their arguments, or @file paths. */
export function complete(before: string, source: CompletionSource): Completion[] {
  if (before.startsWith("/") && !/\s/.test(before)) {
    const needle = before.slice(1).toLowerCase();
    const hits = commandItems(source.sdkCommands).filter(([name]) => name.slice(1).toLowerCase().includes(needle));
    hits.sort((a, b) => Number(!a[0].slice(1).toLowerCase().startsWith(needle)) - Number(!b[0].slice(1).toLowerCase().startsWith(needle)));
    return hits.map(([name, label, meta]) => ({ value: name, label, meta, start: 0 }));
  }
  const space = before.indexOf(" ");
  if (space > 0) {
    const cmd = before.slice(0, space).toLowerCase();
    const arg = before.slice(space + 1);
    if (!arg.includes(" ") && cmd in COMMANDS) {
      return argumentItems(cmd, source.models)
        .filter(([value]) => value.toLowerCase().startsWith(arg.toLowerCase()))
        .map(([value, meta]) => ({ value, label: value, meta, start: space + 1 }));
    }
  }
  const mention = /(?:^|\s)@(\S*)$/.exec(before);
  if (mention) {
    const start = before.length - mention[1]!.length;
    return matchFiles(source.files(), mention[1]!).map((path) => ({ value: path, label: path, meta: "", start }));
  }
  return [];
}

/** prompt_toolkit's FileHistory format, shared with the Python cagent: "# time" then one "+line" per line. */
export function loadHistory(path: string): string[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const entries: string[] = [];
  let lines: string[] = [];
  const flush = () => {
    if (lines.length) entries.push(lines.join("\n"));
    lines = [];
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("+")) lines.push(line.slice(1));
    else flush();
  }
  flush();
  return entries;
}

export function appendHistory(path: string, entry: string, now = new Date()): void {
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().replace("T", " ").slice(0, -1);
  try {
    appendFileSync(path, `\n# ${stamp}\n${entry.split("\n").map((l) => "+" + l).join("\n")}\n`);
  } catch {
    // history is a convenience; never fail a prompt over it
  }
}

export const SHELL_NOTE_LIMIT = 30_000; // characters of `!cmd` output Claude gets: the tail, where errors land

/** Run a `!command` as Claude Code's bash mode does; resolves to its output, exit code and the note Claude gets next turn. */
export function runShell(command: string, cwd: string): Promise<{ output: string; code: number; note: string }> {
  return new Promise((done) => {
    let output = "";
    const child = spawn(process.env.SHELL || "/bin/sh", ["-c", command], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const finish = (code: number, extra = "") => {
      output = (output + extra).trimEnd();
      done({ output, code, note: `[I ran \`${command}\` in the shell (exit code ${code}). Its output:]\n${output.slice(-SHELL_NOTE_LIMIT)}\n\n` });
    };
    child.on("error", (error) => finish(127, String(error.message)));
    child.on("close", (code) => finish(code ?? 1));
  });
}

/** 'main', 'main (worktree feat)' in a linked worktree, or '' outside a git repo. */
export function gitLocation(cwd: string): string {
  const git = (...args: string[]) => {
    const out = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 2000 });
    return out.status === 0 ? out.stdout : undefined;
  };
  const paths = git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir")?.trim().split("\n");
  if (!paths || paths.length !== 3) return ""; // not a repo, or a bare one
  const [top, gitDir, commonDir] = paths as [string, string, string];
  const branch = git("branch", "--show-current")?.trim() || "detached";
  return gitDir === commonDir ? branch : `${branch} (worktree ${basename(top)})`;
}

/** 'five hour resets in 2h 05m' from the CLI's latest rate-limit event; '' when unknown or past. */
export function limitCountdown(info: SDKRateLimitInfo | null | undefined, now = Date.now() / 1000): string {
  if (!info?.resetsAt) return "";
  const left = Math.floor(info.resetsAt - now);
  if (left <= 0) return "";
  const minutes = Math.floor(left / 60);
  return `${(info.rateLimitType ?? "limit").replaceAll("_", " ")} resets in ${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export const IMAGE_MAX_EDGE = 1568;

/** The clipboard's image as PNG bytes, or null. macOS, or Linux with wl-paste or xclip. */
// shortcut: no Windows support, and Linux images aren't shrunk; add PowerShell / a resize step if needed.
export function clipboardImage(run: typeof spawnSync = spawnSync): Buffer | null {
  try {
    if (process.platform === "darwin") {
      const dir = mkdtempSync(join(tmpdir(), "cagent-clip-"));
      try {
        const path = join(dir, "clipboard.png");
        const script = [
          "set png to (the clipboard as «class PNGf»)", // fails when the clipboard holds no image
          `set f to open for access POSIX file "${path}" with write permission`,
          "write png to f",
          "close access f",
        ];
        if (run("osascript", script.flatMap((line) => ["-e", line]), { timeout: 5000 }).status !== 0) return null;
        const png = readFileSync(path);
        // Retina screenshots can pass the API's 5 MB image limit; 1568 px is the long edge Anthropic suggests.
        // sips -Z also enlarges smaller images, so it runs only when the PNG header says the image is bigger.
        if (Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) > IMAGE_MAX_EDGE) {
          run("sips", ["-Z", String(IMAGE_MAX_EDGE), path], { timeout: 10_000 });
          return readFileSync(path);
        }
        return png;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    const cmd: [string, string[]] = process.env.WAYLAND_DISPLAY
      ? ["wl-paste", ["--type", "image/png"]]
      : ["xclip", ["-selection", "clipboard", "-t", "image/png", "-o"]];
    const out = run(cmd[0], cmd[1], { timeout: 5000 });
    const data = out.stdout as unknown as Buffer;
    return out.status === 0 && Buffer.isBuffer(data) && data.subarray(0, 4).toString("latin1") === "\x89PNG" ? data : null;
  } catch {
    return null;
  }
}

export function helpTable(sdkCommands: number, columns?: number): string {
  const rows = Object.entries(COMMANDS).map(([name, [hint, desc]]) => {
    const names = [name, ...Object.entries(ALIASES).filter(([, target]) => target === name).map(([alias]) => alias)].join(", ");
    return [chalk.bold(`${names} ${hint}`.trim()), chalk.dim(desc)];
  });
  if (sdkCommands) rows.push([chalk.bold("/compact, /init, …"), chalk.dim(`${sdkCommands} Claude Code commands and skills; type / to browse`)]);
  rows.push(...SHORTCUTS.map(([key, desc]) => [chalk.bold(key), chalk.dim(desc)]));
  return table("Slash Commands", ["Command", "Description"], rows, columns);
}

export const SHORTCUTS: [string, string][] = [
  ["@path", "Mention a file; Tab or arrows pick from the menu"],
  ["!command", "Run a shell command; Claude sees its output with your next message"],
  ["Ctrl+V", "Attach the image on the clipboard, e.g. a screenshot"],
  ["Tab / → on empty prompt", "Take the dim suggested next prompt"],
  ["Shift+Tab", "Cycle permission mode: ask, accept edits, plan"],
  ["Enter while Claude works", "Send a message Claude reads at its next step"],
  ["Esc / Ctrl+C", "Interrupt Claude while a turn runs"],
  ["Esc Esc on empty prompt", "Rewind to an earlier prompt (/rewind)"],
  ["Ctrl+R", "Search prompt history"],
  ["↓ then Enter", "Background shells and subagents; x stops one"],
  ["Option+Enter, Ctrl+J, \\+Enter", "New line in the prompt"],
];
