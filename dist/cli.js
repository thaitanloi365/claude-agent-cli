#!/usr/bin/env node

// src/cli.tsx
import { readFileSync as readFileSync8 } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import chalk9 from "chalk";
import { render, renderToString } from "ink";

// src/agent.ts
import {
  query
} from "@anthropic-ai/claude-agent-sdk";
import { execFile } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync as existsSync3, mkdirSync as mkdirSync3, renameSync, statSync as statSync2, unwatchFile, watchFile, writeFileSync as writeFileSync3 } from "node:fs";
import { join as join6, resolve } from "node:path";

// src/config.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var HOME = process.env.HOME || homedir();
var CONFIG_DIR = join(HOME, ".claude-agent-cli");
var CONFIG_FILE = join(CONFIG_DIR, "config.json");
var CLAUDE_HOME = join(CONFIG_DIR, "claude_home");
var HISTORY_FILE = join(CONFIG_DIR, "history");
var CLAUDE_CLI_SETTINGS = join(HOME, ".claude", "settings.json");
var CLAUDE_CLI_CONFIG = join(HOME, ".claude.json");
var EFFORTS = ["low", "medium", "high", "xhigh", "max"];
var MODEL_ALIASES = {
  opus: "claude-opus-5-5",
  "opus 5.5": "claude-opus-5-5",
  "opus-5.5": "claude-opus-5-5",
  "opus5.5": "claude-opus-5-5",
  "opus-5": "claude-opus-5-5",
  "opus 5": "claude-opus-5-5",
  "claude-opus-5-5": "claude-opus-5-5",
  "claude-opus-5": "claude-opus-5-5",
  "opus-3": "claude-3-opus-20240229",
  "claude-3-opus": "claude-3-opus-20240229",
  sonnet: "claude-sonnet-5-5",
  "sonnet 5.5": "claude-sonnet-5-5",
  "sonnet-5.5": "claude-sonnet-5-5",
  "claude-sonnet-5-5": "claude-sonnet-5-5",
  "sonnet 5": "claude-sonnet-5",
  "claude-sonnet-5": "claude-sonnet-5",
  "sonnet 4.6": "claude-sonnet-4-6",
  "claude-sonnet-4-6": "claude-sonnet-4-6",
  haiku: "claude-haiku-5-5",
  "haiku 5.5": "claude-haiku-5-5",
  "haiku-5.5": "claude-haiku-5-5",
  "claude-haiku-5-5": "claude-haiku-5-5",
  "haiku 4.5": "claude-haiku-4-5-20251001"
};
function resolveModelName(model) {
  return MODEL_ALIASES[model.toLowerCase().trim()] ?? model.trim();
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return void 0;
  }
}
function detectClaudeCliDefaults(path = CLAUDE_CLI_SETTINGS) {
  let model = "claude-opus-5-5";
  let effort = "xhigh";
  const data = readJson(path);
  if (data && typeof data === "object") {
    const settings = data.modelSettings;
    if (settings && typeof settings === "object" && Object.keys(settings).length) {
      model = Object.keys(settings)[0];
      effort = settings[model]?.effortLevel || effort;
    }
    effort = data.effortLevel || effort;
    model = data.model || model;
  }
  return { model, effort };
}
var RUN_ONLY_KEYS = ["add_dirs", "allowed_tools", "disallowed_tools", "append_system_prompt"];
function defaultConfig() {
  const detected = detectClaudeCliDefaults();
  return {
    anthropic_api_key: null,
    default_model: detected.model,
    fallback_model: "claude-sonnet-5-5",
    default_agent: "coder",
    permission_mode: "acceptEdits",
    extended_thinking: true,
    thinking_budget_tokens: null,
    effort: detected.effort,
    show_thinking: true,
    stream: true,
    reuse_claude_cli_config: true,
    claude_settings_path: CLAUDE_CLI_SETTINGS,
    claude_home: CLAUDE_HOME,
    max_budget_per_run_usd: null,
    theme: null
  };
}
function ensureConfigDirs() {
  mkdirSync(CLAUDE_HOME, { recursive: true });
}
function loadConfig() {
  ensureConfigDirs();
  const data = readJson(CONFIG_FILE);
  return { ...defaultConfig(), ...data && typeof data === "object" ? data : {} };
}
function saveConfig(config) {
  ensureConfigDirs();
  const saved = { ...config };
  for (const key of RUN_ONLY_KEYS) delete saved[key];
  writeFileSync(CONFIG_FILE, JSON.stringify(saved, null, 2));
}
function promptSuggestionsEnabled(config) {
  const path = config.claude_settings_path;
  if (!config.reuse_claude_cli_config || !path || !existsSync(path)) return true;
  return readJson(path)?.promptSuggestionEnabled !== false;
}
function themeName(config) {
  return config.theme ?? (config.reuse_claude_cli_config ? readJson(CLAUDE_CLI_CONFIG)?.theme : void 0) ?? "dark";
}
function getApiKey(explicit) {
  if (explicit?.trim()) return explicit.trim();
  if (process.env.ANTHROPIC_API_KEY?.trim()) return process.env.ANTHROPIC_API_KEY.trim();
  return getSavedApiKey();
}
function getSavedApiKey() {
  return loadConfig().anthropic_api_key?.trim() || null;
}
function usesSavedKey(explicit) {
  return !explicit?.trim() && !process.env.ANTHROPIC_API_KEY?.trim() && getSavedApiKey() !== null;
}
function maskApiKey(key) {
  if (!key) return "Not configured";
  if (key.length <= 12) return "****";
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}
function loadDotEnv() {
  try {
    if (existsSync(".env")) process.loadEnvFile(".env");
  } catch {
  }
}

// src/mcp.ts
import { readFileSync as readFileSync3 } from "node:fs";
import { join as join2 } from "node:path";
import chalk2 from "chalk";

// src/render.ts
import { readFileSync as readFileSync2 } from "node:fs";
import { createRequire } from "node:module";
import { basename, extname, isAbsolute, relative, sep } from "node:path";
import chalk, { Chalk } from "chalk";
import Table from "cli-table3";
import { diffArrays, structuredPatch } from "diff";
import { Marked } from "marked";
import { markedTerminal } from "marked-terminal";
import stringWidth from "string-width";
import wrapAnsi from "wrap-ansi";

// src/ui/theme.ts
import { spawnSync } from "node:child_process";
var DARK = {
  light: false,
  daltonized: false,
  ansi: false,
  claude: "#d77757",
  shimmer: "#eb9f7f",
  permission: "#b1b9f9",
  success: "#4eba65",
  error: "#ff6b80",
  warning: "#ffc107",
  secondary: "#999999",
  subtle: "#505050",
  bash: "#fd5db1",
  plan: "#48968c",
  acceptEdits: "#af87ff",
  userBg: "#373737",
  background: "#00cccc"
  // the footer's background-task count
};
var LIGHT = {
  light: true,
  daltonized: false,
  ansi: false,
  claude: "#d77757",
  shimmer: "#f59575",
  permission: "#5769f7",
  success: "#2c7a39",
  error: "#ab2b3f",
  warning: "#966c1e",
  secondary: "#666666",
  subtle: "#afafaf",
  bash: "#ff0087",
  plan: "#006666",
  acceptEdits: "#8700ff",
  userBg: "#f0f0f0",
  background: "#009999"
};
var DARK_DALTONIZED = {
  ...DARK,
  daltonized: true,
  claude: "#ff9933",
  shimmer: "#ffb765",
  permission: "#99ccff",
  success: "#3399ff",
  error: "#ff6666",
  warning: "#ffcc00",
  bash: "#3399ff",
  plan: "#669999"
};
var LIGHT_DALTONIZED = {
  ...LIGHT,
  daltonized: true,
  claude: "#ff9933",
  shimmer: "#ffb765",
  permission: "#3366ff",
  success: "#006699",
  error: "#cc0000",
  warning: "#ff9900",
  bash: "#0066cc",
  plan: "#336666",
  userBg: "#dcdcdc"
};
var DARK_ANSI = {
  ...DARK,
  ansi: true,
  claude: "redBright",
  shimmer: "yellowBright",
  permission: "blueBright",
  success: "greenBright",
  error: "redBright",
  warning: "yellowBright",
  secondary: "white",
  subtle: "white",
  bash: "magentaBright",
  plan: "cyanBright",
  acceptEdits: "magentaBright",
  userBg: "blackBright",
  background: "cyanBright"
};
var LIGHT_ANSI = {
  ...LIGHT,
  ansi: true,
  claude: "redBright",
  shimmer: "yellowBright",
  permission: "blue",
  success: "green",
  error: "red",
  warning: "yellow",
  secondary: "blackBright",
  subtle: "blackBright",
  bash: "magenta",
  plan: "cyan",
  acceptEdits: "magenta",
  userBg: "white",
  background: "cyan"
};
var theme = { ...DARK };
function setTheme(name, colorfgbg = process.env.COLORFGBG, background) {
  const bg2 = Number(colorfgbg?.split(";").at(-1) || NaN);
  const fromEnv = Number.isInteger(bg2) && bg2 > 6 && bg2 <= 15 && bg2 !== 8;
  const light = name === "auto" ? background ? background === "light" : fromEnv : Boolean(name?.startsWith("light"));
  const kind = name?.endsWith("-daltonized") ? "daltonized" : name?.endsWith("-ansi") ? "ansi" : "";
  const palettes = light ? { daltonized: LIGHT_DALTONIZED, ansi: LIGHT_ANSI, "": LIGHT } : { daltonized: DARK_DALTONIZED, ansi: DARK_ANSI, "": DARK };
  Object.assign(theme, palettes[kind]);
}
function backgroundOf(spec) {
  const rgb = /^rgba?:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i.exec(spec)?.slice(1);
  const hex = /^#((?:[0-9a-f]{3})+)$/i.exec(spec)?.[1];
  const size = (hex?.length ?? 0) / 3;
  const parts = rgb ?? (hex ? [hex.slice(0, size), hex.slice(size, 2 * size), hex.slice(2 * size)] : void 0);
  if (!parts) return void 0;
  const [r, g, b] = parts.map((hex2) => parseInt(hex2, 16) / (16 ** hex2.length - 1));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? "light" : "dark";
}
var QUERY = "\x1B]11;?\x07";
var ANSWER = /\x1b\]11;([^\x07\x1b]*)(?:\x07|\x1b\\)/;
var ATTRIBUTES = /\x1b\[\?[\d;]*c/;
var UNFINISHED = /\x1b(?:\]1?1?(?:;[^\x07\x1b]*\x1b?)?|\[\?[\d;]*)$/;
function tmuxControlMode(env = process.env, ask = () => spawnSync("tmux", ["display-message", "-p", "#{client_control_mode}"], { encoding: "utf8", timeout: 2e3 })) {
  if (!env.TMUX) return false;
  const term = env.TERM ?? "";
  if (env.TERM_PROGRAM === "iTerm.app" && !term.startsWith("screen") && !term.startsWith("tmux")) return true;
  if (env.TERM_PROGRAM) return false;
  const answer2 = ask();
  return answer2.status === 0 && answer2.stdout.trim() === "1";
}
var controlMode;
function multiplexer() {
  if (!process.env.TMUX && !process.env.STY) return null;
  if (controlMode ??= tmuxControlMode()) return null;
  return process.env.TMUX ? "tmux" : "screen";
}
async function terminalBackground(input = process.stdin, output = process.stdout, timeoutMs = 1e3, mux = multiplexer(), muxTimeoutMs = 2e3) {
  if (!input.isTTY || !output.isTTY) return void 0;
  const wasRaw = input.isRaw;
  let reply = "";
  let check = () => {
  };
  const onReadable = () => {
    for (let chunk; (chunk = input.read()) !== null; ) {
      reply += typeof chunk === "string" ? Buffer.from(chunk, input.readableEncoding ?? "utf8").toString("latin1") : chunk.toString("latin1");
      check();
    }
  };
  const until = (ready, ms) => new Promise((resolve2) => {
    const finish = () => {
      clearTimeout(timer);
      check = () => {
      };
      resolve2();
    };
    const timer = setTimeout(finish, ms);
    check = () => {
      if (ready()) finish();
    };
    check();
  });
  input.setRawMode(true);
  input.on("readable", onReadable);
  try {
    if (mux) {
      output.write(`\x1BP${mux === "tmux" ? "tmux;" : ""}${QUERY.replaceAll("\x1B", "\x1B\x1B")}\x1B\\`);
      await until(() => ANSWER.test(reply), muxTimeoutMs);
      if (ANSWER.test(reply)) return backgroundOf(ANSWER.exec(reply)[1]);
    }
    output.write(`${QUERY}\x1B[c`);
    await until(() => ATTRIBUTES.test(reply), timeoutMs);
    if (UNFINISHED.test(reply)) await until(() => !UNFINISHED.test(reply), timeoutMs);
    return backgroundOf(ANSWER.exec(reply)?.[1] ?? "");
  } finally {
    input.off("readable", onReadable);
    input.setRawMode(wasRaw);
    attributes = ATTRIBUTES.exec(reply)?.[0] ?? attributes;
    const cut = UNFINISHED.exec(reply)?.[0];
    const keys = Buffer.from(reply.replace(new RegExp(ANSWER.source, "g"), "").replace(new RegExp(ATTRIBUTES.source, "g"), "").replace(UNFINISHED, ""), "latin1");
    if (keys.length) input.unshift(input.readableEncoding ? keys.toString(input.readableEncoding) : keys);
    if (cut && !cut.endsWith("\x1B") && (!cut.startsWith("\x1B[") || attributes?.startsWith(cut))) dropRest(input, cut, keys);
  }
}
var unwatchRest = () => {
};
var attributes;
function restLength(cut, text2) {
  if (cut.startsWith("\x1B[")) {
    const missing = attributes?.startsWith(cut) ? attributes.slice(cut.length) : "";
    return missing && text2.startsWith(missing) ? missing.length : 0;
  }
  const found = /^[0-9a-z:/#;]+(?:\x07|\x1b\\)/i.exec(text2)?.[0];
  const spec = found ? /^\x1b\]11;([^\x07\x1b]*)/.exec(cut + found)?.[1] : void 0;
  return spec && /^(?:rgba?:[0-9a-f]{1,4}(?:\/[0-9a-f]{1,4}){2,3}|#(?:[0-9a-f]{3})+)$/i.test(spec) ? found.length : 0;
}
function dropRest(input, cut, given) {
  unwatchRest();
  const read = input.read;
  let skip;
  unwatchRest = () => {
    input.read = read;
    unwatchRest = () => {
    };
  };
  input.read = function(size) {
    const chunk = read.call(input, size);
    if (chunk === null) return chunk;
    const text2 = typeof chunk === "string" ? chunk : chunk.toString("latin1");
    skip ??= typeof chunk === "string" ? given.toString(input.readableEncoding ?? "utf8").length : given.length;
    const at2 = Math.min(skip, text2.length);
    skip -= at2;
    const length = restLength(cut, text2.slice(at2));
    if (!length) return chunk;
    unwatchRest();
    const kept = text2.slice(0, at2) + text2.slice(at2 + length);
    if (!kept) return input.read(size);
    return typeof chunk === "string" ? kept : Buffer.from(kept, "latin1");
  };
}
var themeListeners = /* @__PURE__ */ new Set();
function onThemeChange(listener) {
  themeListeners.add(listener);
  return () => void themeListeners.delete(listener);
}
function watchTerminalTheme(input = process.stdin, output = process.stdout) {
  if (!input.isTTY || !output.isTTY) return () => {
  };
  let asking = false;
  const onData = async (chunk) => {
    if (asking || !/\x1b\[\?997;[12]n/.test(String(chunk))) return;
    asking = true;
    const ink = input.listeners("readable");
    for (const listener of ink) input.off("readable", listener);
    try {
      const background = await terminalBackground(input, output);
      const light = theme.light;
      setTheme("auto", process.env.COLORFGBG, background);
      if (theme.light !== light) for (const listener of themeListeners) listener();
    } finally {
      for (const listener of ink) input.on("readable", listener);
      asking = false;
    }
  };
  input.on("data", onData);
  output.write("\x1B[?2031h");
  return () => {
    input.off("data", onData);
    output.write("\x1B[?2031l");
  };
}

// src/render.ts
var markdownRenderers = /* @__PURE__ */ new Map();
function markdown(text2, width = process.stdout.columns || 80) {
  const key = `${width} ${theme.permission}`;
  let marked = markdownRenderers.get(key);
  if (!marked) {
    marked = new Marked().use(
      markedTerminal(
        {
          width,
          reflowText: false,
          showSectionPrefix: false,
          emoji: false,
          tab: 2,
          heading: chalk.bold,
          firstHeading: chalk.bold.underline,
          code: chalk.reset,
          codespan: colorOf(theme.permission),
          link: chalk.blue,
          href: chalk.blue.underline
        },
        {}
      )
    );
    markdownRenderers.set(key, marked);
  }
  return marked.parse(text2, { async: false }).replace(/\n+$/, "");
}
function tail(text2, width, rows) {
  const lines = wrapAnsi(text2, Math.max(1, width), { hard: true, trim: false }).split("\n");
  return lines.slice(-Math.max(1, rows)).join("\n");
}
function shortDate(when) {
  const d = new Date(when);
  if (Number.isNaN(d.getTime())) return "-";
  const month = d.toLocaleString("en-US", { month: "short" });
  const two = (n2) => String(n2).padStart(2, "0");
  return `${month} ${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
var colorOf = (name) => chalk[name] ?? chalk.hex(name);
function panel(lines, opts = {}) {
  const border = colorOf(opts.color ?? "gray");
  const pad = " ".repeat(opts.padding ?? 1);
  const room = (opts.columns ?? (process.stdout.columns || 100)) - 2 - pad.length * 2;
  lines = lines.flatMap((l) => wrapAnsi(l, Math.max(10, room), { hard: true }).split("\n"));
  const inner = Math.max(...lines.map((l) => stringWidth(l)), stringWidth(opts.title ?? "") + 2, stringWidth(opts.subtitle ?? "") + 2) + pad.length * 2;
  const edge = (left2, label, right2, centered) => {
    if (!label) return border(left2 + "\u2500".repeat(inner) + right2);
    const text2 = ` ${label} `;
    const free = inner - stringWidth(text2);
    const before = centered ? Math.floor(free / 2) : 1;
    return border(left2 + "\u2500".repeat(before)) + text2 + border("\u2500".repeat(free - before) + right2);
  };
  return [
    edge("\u256D", opts.title, "\u256E", false),
    ...lines.map((l) => border("\u2502") + pad + l + " ".repeat(inner - pad.length * 2 - stringWidth(l)) + pad + border("\u2502")),
    edge("\u2570", opts.subtitle, "\u256F", true)
  ].join("\n");
}
function table(title, head, rows, columns = process.stdout.columns || 100) {
  const widths = head.map((h, i) => Math.max(stringWidth(h), ...rows.map((r) => Math.max(...String(r[i] ?? "").split("\n").map((l) => stringWidth(l))))) + 2);
  const floors = head.map((h) => Math.max(12, ...h.split(/\s+/).map((word) => stringWidth(word) + 2)));
  for (let over = widths.reduce((a, b) => a + b, 0) + head.length + 1 - columns; over > 0; over--) {
    const room = widths.map((w, i) => w > floors[i] ? w : 0);
    const widest = room.indexOf(Math.max(...room));
    if (!room[widest]) break;
    widths[widest]--;
  }
  if (widths.reduce((a, b) => a + b, 0) + head.length + 1 > columns) {
    const fit = (text2, indent) => wrapAnsi(text2, Math.max(10, columns - indent.length), { hard: true }).replace(/^/gm, indent);
    const body2 = rows.map(([first = "", ...rest]) => [fit(first, ""), ...rest.map((cell, i) => fit(`${chalk.dim(`${head[i + 1]}:`)} ${cell}`, "  "))].join("\n"));
    return `${chalk.italic(title)}
${body2.join("\n")}`;
  }
  const t = new Table({
    head: head.map((h) => chalk.bold.cyan(h)),
    colWidths: widths,
    wordWrap: true,
    style: { head: [], border: [] },
    chars: { mid: "", "left-mid": "", "mid-mid": "", "right-mid": "" }
  });
  t.push(...rows.map((row) => row.map((cell, i) => wrapAnsi(String(cell), widths[i] - 2, { hard: true }))));
  const body = t.toString().split("\n").map((line) => line.replace(/[─│┌┐└┘├┤┬┴┼]+/g, (edge) => chalk.gray(edge))).join("\n");
  return `${chalk.italic(title)}
${body}`;
}
function toolPreview(args) {
  for (const key of ["command", "file_path", "pattern", "url", "query", "description", "skill", "prompt"]) {
    const value = args[key];
    if (key === "file_path" && value) return shownPath(String(value));
    if (value) {
      const lines = String(value).trim().split("\n");
      return lines[0] + (lines.length > 1 ? " \u2026" : "");
    }
  }
  return JSON.stringify(args);
}
function shownPath(path, cwd = process.cwd()) {
  const rel = relative(cwd, path);
  return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : path;
}
var CUBE = [0, 95, 135, 175, 215, 255];
function to256([r, g, b]) {
  const step = (x) => x < 48 ? 0 : x < 115 ? 1 : x < 155 ? 2 : x < 195 ? 3 : x < 235 ? 4 : 5;
  const [sr, sg, sb] = [step(r), step(g), step(b)];
  const cube = 16 + 36 * sr + 6 * sg + sb;
  const mean = Math.round((r + g + b) / 3);
  if (mean < 5) return 16;
  if (mean > 244 && sr === sg && sg === sb) return cube;
  const shade = Math.max(0, Math.min(23, Math.round((mean - 8) / 10)));
  const grey = 8 + shade * 10;
  const far = (x, y, z) => (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
  return far(grey, grey, grey) < far(CUBE[sr], CUBE[sg], CUBE[sb]) ? 232 + shade : cube;
}
var chalk256 = new Chalk({ level: 2 });
function fg(colour) {
  if (colour === null) return (text2) => text2;
  if (typeof colour === "string") return chalk[colour];
  if (chalk.level >= 3 && typeof colour !== "number") return chalk.rgb(...colour);
  return (chalk.level ? chalk256 : chalk).ansi256(typeof colour === "number" ? colour : to256(colour));
}
function bg(colour) {
  if (colour === null) return (text2) => text2;
  if (typeof colour === "string") return chalk[`bg${colour[0].toUpperCase()}${colour.slice(1)}`];
  if (chalk.level >= 3 && typeof colour !== "number") return chalk.bgRgb(...colour);
  return (chalk.level ? chalk256 : chalk).bgAnsi256(typeof colour === "number" ? colour : to256(colour));
}
var ADDED = { row: [2, 40, 0], word: [4, 71, 0], mark: [80, 200, 80] };
var ADDED_256 = { row: 22, word: 28, mark: [80, 200, 80] };
var REMOVED = { row: [61, 1, 0], word: [92, 2, 0], mark: [220, 90, 90] };
var ADDED_LIGHT = { row: [220, 255, 220], word: [178, 255, 178], mark: [36, 138, 61] };
var ADDED_DALTONIZED = { row: [0, 27, 41], word: [0, 48, 71], mark: [81, 160, 200] };
var ADDED_DALTONIZED_256 = { row: 17, word: 24, mark: [81, 160, 200] };
var ADDED_LIGHT_DALTONIZED = { row: [219, 237, 255], word: [179, 217, 255], mark: [36, 87, 138] };
var REMOVED_LIGHT = { row: [255, 220, 220], word: [255, 199, 199], mark: [207, 34, 46] };
var ADDED_ANSI = { row: null, word: null, mark: "greenBright" };
var REMOVED_ANSI = { row: null, word: null, mark: "redBright" };
var CODE_TEXT = () => theme.ansi ? theme.light ? "black" : "white" : theme.light ? [51, 51, 51] : [248, 248, 242];
var gutter = (text2) => fg(theme.ansi ? CODE_TEXT() : null)(chalk.dim(text2));
var HUNK_BREAK = chalk.dim("...");
function diffRows(hunks, width, language = null) {
  const digits = String(Math.max(1, ...hunks.map((h) => Math.max(h.oldStart + h.oldLines, h.newStart + h.newLines) - 1))).length;
  const number = (n2) => ` ${String(n2).padStart(digits)} `;
  const blank = " ".repeat(digits + 2);
  const room = Math.max(1, width - digits - 3);
  const wrap = (code) => wrapCode(code, room);
  const deep = chalk.level >= 3;
  let plus = deep ? ADDED : ADDED_256;
  if (theme.daltonized) plus = deep ? ADDED_DALTONIZED : ADDED_DALTONIZED_256;
  if (theme.light) plus = theme.daltonized ? ADDED_LIGHT_DALTONIZED : ADDED_LIGHT;
  if (theme.ansi) plus = ADDED_ANSI;
  const plusCode = theme.ansi ? CODE_COLOURS_ANSI : theme.light ? CODE_COLOURS_LIGHT : deep ? CODE_COLOURS : ADDED_CODE_256;
  const minus = theme.ansi ? REMOVED_ANSI : theme.light ? REMOVED_LIGHT : REMOVED;
  const row = (colours, n2, sign, body, words, code) => {
    const pieces = code ? codeSegments(body, language, code) : [[body, void 0]];
    const painted = paint(pieces, words, colours.word);
    return wrap(colours === REMOVED_ANSI ? chalk.dim(painted) : painted).map(
      (code2, i) => bg(colours.row)(fg(colours.mark)((i ? blank : number(n2)) + sign) + code2 + " ".repeat(Math.max(0, room - stringWidth(code2))))
    );
  };
  const lines = [];
  let added = 0;
  let removed = 0;
  for (const [i, hunk] of hunks.entries()) {
    if (i) lines.push(HUNK_BREAK);
    const code = hunk.lines.map((line) => line.slice(0, 1) + leadingTabs(line.slice(1)));
    const words = changedWords(code);
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    for (const [k, line] of code.entries()) {
      const body = line.slice(1);
      if (line[0] === "-") {
        removed++;
        lines.push(...row(minus, oldLine++, "-", body, words.get(k) ?? []));
      } else if (line[0] === "+") {
        added++;
        lines.push(...row(plus, newLine++, "+", body, words.get(k) ?? [], plusCode));
      } else if (line[0] === " ") {
        const n2 = newLine++;
        lines.push(...wrap(language ? highlightLine(body, language) : body).map((code2, i2) => gutter(i2 ? blank : number(n2)) + ` ${code2}`));
        oldLine++;
      }
    }
  }
  return { lines, added, removed };
}
function wrapCode(code, room) {
  return wrapAnsi(expandTabs(code), room, { hard: true, wordWrap: false, trim: false }).split("\n");
}
function leadingTabs(line) {
  return line.replace(/^\t+/, (tabs) => "  ".repeat(tabs.length));
}
function expandTabs(code) {
  if (!code.includes("	")) return code;
  let column = 0;
  return code.replace(/\x1b\[[0-9;]*m|\t|[^\x1b\t]+/g, (part) => {
    if (part[0] === "\x1B") return part;
    if (part !== "	") {
      column += stringWidth(part);
      return part;
    }
    const spaces = 8 - column % 8;
    column += spaces;
    return " ".repeat(spaces);
  });
}
var WRITE_PREVIEW_ROWS = 10;
function previewRows(path, content, width) {
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  const first = lines.slice(0, WRITE_PREVIEW_ROWS);
  const digits = String(first.length).length;
  const language = codeLanguage(path, content);
  const rows = [];
  let [whole, seen, hiddenChars] = [0, 0, 0];
  for (const [i, line] of first.entries()) {
    const left2 = WRITE_PREVIEW_ROWS - rows.length;
    if (!left2) break;
    const code = leadingTabs(line);
    const wrapped = wrapCode(language ? highlightLine(code, language) : code, Math.max(1, width - digits - 2));
    rows.push(...wrapped.slice(0, left2).map((code2, r) => gutter(r ? " ".repeat(digits + 2) : ` ${String(i + 1).padStart(digits)} `) + code2));
    if (wrapped.length > left2) {
      hiddenChars = content.length - seen - Math.floor(line.length * left2 / wrapped.length);
      break;
    }
    whole++;
    seen += line.length + 1;
  }
  return { rows, total: lines.length, hidden: lines.length - whole, hiddenChars };
}
function paint(pieces, words, word) {
  let at2 = 0;
  return pieces.map(([text2, colour]) => {
    const ink = fg(colour ?? CODE_TEXT());
    const cuts = [.../* @__PURE__ */ new Set([0, text2.length, ...words.flat().map((x) => x - at2).filter((x) => x > 0 && x < text2.length)])].sort((x, y) => x - y);
    const painted = cuts.slice(1).map((end, c) => {
      const part = ink(text2.slice(cuts[c], end));
      return words.some(([s, e]) => at2 + cuts[c] >= s && at2 + cuts[c] < e) ? bg(word)(part) : part;
    }).join("");
    at2 += text2.length;
    return painted;
  }).join("");
}
function changedWords(lines) {
  const words = /* @__PURE__ */ new Map();
  for (let k = 0; k < lines.length; ) {
    if (lines[k][0] !== "-") {
      k++;
      continue;
    }
    let minusEnd = k;
    while (lines[minusEnd]?.[0] === "-") minusEnd++;
    const plus = lines[minusEnd]?.[0] === "\\" ? minusEnd + 1 : minusEnd;
    let plusEnd = plus;
    while (lines[plusEnd]?.[0] === "+") plusEnd++;
    for (let d = 0; d < Math.min(minusEnd - k, plusEnd - plus); d++) {
      const [before, after] = wordDiff(lines[k + d].slice(1), lines[plus + d].slice(1));
      words.set(k + d, before).set(plus + d, after);
    }
    k = plusEnd > plus ? plusEnd : minusEnd;
  }
  return words;
}
function wordDiff(before, after) {
  const tokens = (line) => line.match(/[\p{L}\p{N}_]+|\s+|./gsu) ?? [];
  const ranges = [[], []];
  let [i, j, changed] = [0, 0, 0];
  for (const part of diffArrays(tokens(before), tokens(after))) {
    const size = part.value.join("").length;
    if (part.removed) ranges[0].push([i, i += size]);
    else if (part.added) ranges[1].push([j, j += size]);
    else [i, j] = [i + size, j + size];
    if (part.added || part.removed) changed += size;
  }
  return changed / (before.length + after.length || 1) > 0.4 ? [[], []] : ranges;
}
function patchOf(oldText, newText, firstLine = 1) {
  const shift = (n2) => n2 + firstLine - 1;
  return structuredPatch("a", "b", oldText, newText, "", "", { context: 3 }).hunks.map((h) => ({ ...h, oldStart: shift(h.oldStart), newStart: shift(h.newStart) }));
}
function editDiff(oldText, newText, limit = Infinity, firstLine = 1, width = (process.stdout.columns || 80) - 12, language = null) {
  const { lines, added, removed } = diffRows(patchOf(oldText, newText, firstLine), width, language);
  const shown = lines.length > limit ? [...lines.slice(0, limit), chalk.dim(`\u2026 +${lines.length - limit} lines`)] : lines;
  return { lines: shown, added, removed };
}
var hljs;
var highlighter = () => hljs ??= createRequire(import.meta.url)("highlight.js");
var CODE_COLOURS = /* @__PURE__ */ new Map([
  ["keyword", [249, 38, 114]],
  ["operator", [249, 38, 114]],
  ["_storage", [102, 217, 239]],
  ["built_in", [166, 226, 46]],
  ["type", [166, 226, 46]],
  ["title", [166, 226, 46]],
  ["attr", [166, 226, 46]],
  ["attribute", [166, 226, 46]],
  ["literal", [190, 132, 255]],
  ["number", [190, 132, 255]],
  ["symbol", [190, 132, 255]],
  ["string", [230, 219, 116]],
  ["regexp", [230, 219, 116]],
  ["params", [253, 151, 31]],
  ["comment", [117, 113, 94]],
  ["meta", [117, 113, 94]]
]);
var ADDED_CODE_256 = new Map([
  ...CODE_COLOURS,
  ["keyword", 218],
  ["operator", 218],
  ["literal", 183],
  ["number", 183],
  ["symbol", 183],
  ["params", 215],
  ["comment", 250],
  ["meta", 250]
]);
var CODE_COLOURS_LIGHT = /* @__PURE__ */ new Map([
  ["keyword", [167, 29, 93]],
  ["operator", [167, 29, 93]],
  ["_storage", [167, 29, 93]],
  ["built_in", [0, 134, 179]],
  ["type", [0, 134, 179]],
  ["literal", [0, 134, 179]],
  ["number", [0, 134, 179]],
  ["symbol", [0, 134, 179]],
  ["params", [0, 134, 179]],
  ["attr", [0, 134, 179]],
  ["attribute", [0, 134, 179]],
  ["variable", [0, 134, 179]],
  ["property", [0, 134, 179]],
  ["string", [24, 54, 145]],
  ["regexp", [24, 54, 145]],
  ["title", [121, 93, 163]],
  ["title.class", null],
  ["comment", [150, 152, 150]],
  ["meta", [150, 152, 150]]
]);
var CODE_COLOURS_ANSI = /* @__PURE__ */ new Map([
  ["keyword", "magentaBright"],
  ["_storage", "cyanBright"],
  ["built_in", "cyanBright"],
  ["type", "cyanBright"],
  ["literal", "blueBright"],
  ["number", "blueBright"],
  ["string", "greenBright"],
  ["title", "yellowBright"],
  ["comment", "blackBright"],
  ["meta", "blackBright"]
]);
var STORAGE = /* @__PURE__ */ new Set(["const", "let", "var", "function", "class", "type", "interface", "enum", "namespace", "module", "def", "fn", "func", "struct", "trait", "impl"]);
var BY_NAME = /* @__PURE__ */ new Map([["Dockerfile", "dockerfile"], ["Makefile", "makefile"], ["Rakefile", "ruby"], ["Gemfile", "ruby"], ["CMakeLists", "cmake"]]);
function codeLanguage(path, content = "") {
  const known = (id) => {
    const language = id ? highlighter().getLanguage(id.toLowerCase()) : void 0;
    return language && language.name !== "Plain text" ? id.toLowerCase() : null;
  };
  const name = basename(path);
  return known(BY_NAME.get(name) ?? BY_NAME.get(name.split(".")[0])) ?? known(extname(path).slice(1)) ?? known(sniff(content.replace(/^\uFEFF/, "")));
}
function sniff(head) {
  if (head.startsWith("<?php")) return "php";
  if (head.startsWith("<?xml")) return "xml";
  if (!head.startsWith("#!")) return void 0;
  const first = head.split("\n", 1)[0];
  if (first.includes("bash") || first.includes("/sh")) return "bash";
  return ["python", "ruby", "perl"].find((word) => first.includes(word)) ?? (first.includes("node") ? "javascript" : void 0);
}
function highlightLine(line, language) {
  return codeSegments(line, language).map(([text2, colour]) => fg(colour ?? (theme.ansi ? CODE_TEXT() : null))(text2)).join("");
}
function codeSegments(line, language, colours = theme.ansi ? CODE_COLOURS_ANSI : theme.light ? CODE_COLOURS_LIGHT : CODE_COLOURS) {
  let root;
  try {
    if (language) root = highlighter().highlight(line, { language, ignoreIllegals: true })._emitter.rootNode;
  } catch {
  }
  if (!root) return [[line, void 0]];
  const pieces = [];
  const walk = (node, inherited) => {
    const scope = node.scope ?? inherited;
    for (const child of node.children) {
      if (typeof child !== "string") walk(child, scope);
      else {
        const key = scope === "keyword" && STORAGE.has(child.trim()) ? "_storage" : scope;
        const colour = key ? colours.has(key) ? colours.get(key) : colours.get(key.split(".")[0]) : void 0;
        pieces.push([child, colour ?? void 0]);
      }
    }
  };
  walk(root);
  return pieces;
}
function lineOf(path, text2) {
  try {
    const content = readFileSync2(path, "utf8");
    const at2 = text2 ? content.indexOf(text2) : -1;
    return at2 < 0 ? 1 : content.slice(0, at2).split("\n").length;
  } catch {
    return 1;
  }
}
var RESULT_PREVIEW_LINES = 4;
function resultPreview(name, text2, isError) {
  let lines = text2.trim() ? text2.trim().split("\n") : [];
  if (name === "Read" && !isError) lines = [`Read ${lines.length} lines`];
  else if (!isError && /^Command .*background with ID: /.test(lines[0] ?? "")) lines = ["Running in the background (\u2193 to manage)"];
  else if (!isError && lines[0]?.startsWith("Async agent launched")) lines = ["Backgrounded agent (\u2193 to manage)"];
  else if (lines.length > RESULT_PREVIEW_LINES) lines = [...lines.slice(0, RESULT_PREVIEW_LINES), `\u2026 +${lines.length - RESULT_PREVIEW_LINES} lines`];
  return lines.length ? lines : ["(no output)"];
}
function resultText(content) {
  if (Array.isArray(content)) return content.map((c) => c && typeof c === "object" && "text" in c ? String(c.text ?? "") : "").join("\n");
  return String(content ?? "");
}
function costLine(usage, sessionSpent) {
  const n2 = (value) => value.toLocaleString("en-US");
  const parts = [`$${usage.cost_usd.toFixed(4)}`, `${n2(usage.input_tokens)} in / ${n2(usage.output_tokens)} out`];
  if (usage.cache_read_tokens > 0) parts.push(`${n2(usage.cache_read_tokens)} cached`);
  parts.push(`${(usage.duration_ms / 1e3).toFixed(1)}s`);
  if (sessionSpent !== void 0) parts.push(`session $${sessionSpent.toFixed(4)}`);
  return `\u273B ${parts.join(" \xB7 ")}`;
}
function shortCount(value) {
  return value >= 1e3 ? `${(value / 1e3).toFixed(1)}k` : String(value);
}

// src/mcp.ts
function getMcpSources(projectRoot) {
  const home = HOME;
  const sources = [
    ["Antigravity MCP", join2(home, ".gemini", "config", "mcp_config.json")],
    ["Claude Global Settings", join2(home, ".claude", "settings.json")],
    ["cagent Custom Config", join2(CONFIG_DIR, "mcp.json")]
  ];
  if (projectRoot) {
    sources.push(["Project .mcp.json", join2(projectRoot, ".mcp.json")]);
    sources.push(["Project Claude Settings", join2(projectRoot, ".claude", "settings.json")]);
  }
  return sources;
}
function discoverAllMcpServers(projectRoot) {
  const servers = {};
  for (const [label, path] of getMcpSources(projectRoot)) {
    let data;
    try {
      data = JSON.parse(readFileSync3(path, "utf8"));
    } catch {
      continue;
    }
    if (!data || typeof data !== "object") continue;
    const root = !("mcpServers" in data);
    const block = root ? data : data.mcpServers;
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    for (const [name, raw] of Object.entries(block)) {
      const serverShaped = raw && typeof raw === "object" && ("command" in raw || "url" in raw || "type" in raw);
      if (raw && typeof raw === "object" && !Array.isArray(raw) && (!root || serverShaped) && !(name in servers)) {
        servers[name] = { ...raw, _source: label, _source_path: path };
      }
    }
  }
  return servers;
}
function getActiveMcpServers(filterNames, projectRoot) {
  const active = {};
  for (const [name, server] of Object.entries(discoverAllMcpServers(projectRoot))) {
    if (server.disabled) continue;
    if (filterNames && !filterNames.includes("all") && !filterNames.includes(name)) continue;
    active[name] = Object.fromEntries(Object.entries(server).filter(([key]) => !key.startsWith("_")));
  }
  return active;
}
function renderMcpTable(servers, columns) {
  const names = Object.keys(servers).sort();
  const rows = names.length ? names.map((name) => {
    const s = servers[name];
    let args = Array.isArray(s.args) && s.args.length ? s.args.join(" ") : "-";
    if (args.length > 30) args = args.slice(0, 27) + "...";
    return [chalk2.bold.green(`${name}${s.disabled ? chalk2.red(" (disabled)") : ""}`), String(s.command ?? s.url ?? "-"), chalk2.dim(args), chalk2.cyan(s._source ?? "Unknown")];
  }) : [["-", "No MCP servers configured", "-", "-"]];
  return table("Configured MCP Servers", ["Server Name", "Command / Executable", "Args / Details", "Source"], rows, columns);
}

// src/permissions.ts
function normalizePermissionMode(mode) {
  if (!mode) return "acceptEdits";
  const cleaned = mode.trim();
  if (["bypass", "bypassPermissions", "yes", "all", "force"].includes(cleaned)) return "bypassPermissions";
  if (["ask", "default", "interactive", "prompt"].includes(cleaned)) return "default";
  if (["acceptEdits", "accept_edits", "edits"].includes(cleaned)) return "acceptEdits";
  if (cleaned === "dontAsk" || cleaned === "dont_ask") return "dontAsk";
  return cleaned;
}
var EDIT_AND_READ = ["Edit", "Write", "Read", "Grep", "Glob", "Skill"];
var READ_ONLY = ["Read", "Grep", "Glob"];
function decide(mode, toolName, allowed, interactive) {
  if (allowed.has(toolName)) return { behavior: "allow" };
  if (mode === "acceptEdits" && EDIT_AND_READ.includes(toolName)) return { behavior: "allow" };
  if (mode === "dontAsk") {
    return { behavior: "deny", message: `Mode is dontAsk: tool '${toolName}' requires permission and was automatically denied.`, interrupt: false };
  }
  if (mode === "plan") {
    if (READ_ONLY.includes(toolName)) return { behavior: "allow" };
    return { behavior: "deny", message: `Plan mode is active: tool '${toolName}' cannot make modifications.`, interrupt: false };
  }
  if (!interactive) {
    return {
      behavior: "deny",
      message: `Non-interactive environment: tool '${toolName}' requires permission but terminal input is unavailable.`,
      interrupt: false
    };
  }
  return void 0;
}
function answer(choice, toolName, allowed) {
  if (choice === "y") return { behavior: "allow" };
  if (choice === "a") {
    allowed.add(toolName);
    return { behavior: "allow", updatedPermissions: [{ type: "addRules", rules: [{ toolName }], behavior: "allow", destination: "session" }] };
  }
  if (choice === "c") return { behavior: "deny", message: "Turn cancelled by user.", interrupt: true };
  return { behavior: "deny", message: "User denied permission to execute this tool.", interrupt: false };
}
function createPermissionCallback(getMode, ask) {
  const allowed = /* @__PURE__ */ new Set();
  let queue = Promise.resolve();
  return async (toolName, input, options) => {
    const decided = decide(normalizePermissionMode(getMode()), toolName, allowed, ask !== null);
    if (decided) return decided;
    const turn = queue.then(async () => {
      if (allowed.has(toolName)) return { behavior: "allow" };
      if (options.signal.aborted) return { behavior: "deny", message: "Permission prompt cancelled by user.", interrupt: true };
      const reason = options.decisionReason || options.title || options.description || "Action requires confirmation";
      try {
        return answer(await ask({ toolName, input, reason, signal: options.signal }), toolName, allowed);
      } catch {
        return { behavior: "deny", message: "Permission prompt cancelled by user.", interrupt: true };
      }
    });
    queue = turn.catch(() => void 0);
    return turn;
  };
}
var asPermissionMode = (mode) => normalizePermissionMode(mode);

// src/skills.ts
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readdirSync, readFileSync as readFileSync4, realpathSync, statSync, symlinkSync, lstatSync } from "node:fs";
import { basename as basename2, join as join3 } from "node:path";
import chalk3 from "chalk";
function getSkillSources() {
  const home = HOME;
  return [join3(home, ".claude", "skills"), join3(home, ".gemini", "config", "skills"), join3(home, ".agents", "skills")];
}
var NO_DESCRIPTION = "No description provided";
var unquote = (value) => value.trim().replace(/^["']+|["']+$/g, "");
function parseSkillMetadata(skillPath) {
  let name = basename2(skillPath);
  let description = NO_DESCRIPTION;
  try {
    const content = readFileSync4(join3(skillPath, "SKILL.md"), "utf8");
    if (content.startsWith("---")) {
      const parts = content.split("---");
      if (parts.length >= 3) {
        for (const line of parts[1].split("\n")) {
          if (line.startsWith("description:")) description = unquote(line.slice("description:".length));
          else if (line.startsWith("name:")) name = unquote(line.slice("name:".length)) || name;
        }
      }
    }
    if (description === NO_DESCRIPTION) {
      const line = content.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#") && !l.startsWith("---"));
      if (line) description = line.slice(0, 100);
    }
  } catch {
  }
  return { name, description, path: skillPath };
}
function entries(dir) {
  try {
    return readdirSync(dir).filter((name) => !name.startsWith("."));
  } catch {
    return [];
  }
}
var realpath = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return void 0;
  }
};
function syncSkillsToClaudeHome(claudeHome = CLAUDE_HOME) {
  const target = join3(claudeHome, "skills");
  mkdirSync2(target, { recursive: true });
  const linked = [];
  for (const dir of getSkillSources()) {
    for (const name of entries(dir)) {
      const dest = join3(target, name);
      const exists = (() => {
        try {
          lstatSync(dest);
          return true;
        } catch {
          return false;
        }
      })();
      const real = realpath(join3(dir, name));
      if (exists || !real) continue;
      try {
        if (existsSync2(join3(real, "SKILL.md")) || statSync(real).isDirectory()) {
          symlinkSync(real, dest);
          linked.push(name);
        }
      } catch {
      }
    }
  }
  return linked;
}
function discoverAllSkills(projectRoot) {
  const skills = {};
  const scan = (dir, source) => {
    for (const name of entries(dir)) {
      const real = realpath(join3(dir, name));
      if (real && existsSync2(join3(real, "SKILL.md"))) skills[name] = { ...parseSkillMetadata(real), source };
    }
  };
  for (const dir of getSkillSources()) scan(dir, dir);
  if (projectRoot) {
    for (const dir of [join3(projectRoot, ".claude", "skills"), join3(projectRoot, ".agents", "skills")]) scan(dir, `project (${basename2(dir)})`);
  }
  return skills;
}
function renderSkillsTable(skills, columns) {
  const names = Object.keys(skills).sort();
  const rows = names.length ? names.map((name) => {
    const info = skills[name];
    const desc = info.description.length > 65 ? info.description.slice(0, 62) + "..." : info.description;
    return [chalk3.bold.green(name), desc, chalk3.dim((info.source ?? "").replace(HOME, "~"))];
  }) : [["-", "No skills discovered in system or workspace", "-"]];
  return table("Available Skills", ["Skill Name", "Description", "Source"], rows, columns);
}

// src/subagents.ts
import { readFileSync as readFileSync5 } from "node:fs";
import { join as join4 } from "node:path";
var EDIT_TOOLS = ["Read", "Write", "Edit", "Bash", "Grep", "Glob"];
var READ_TOOLS = ["Read", "Grep", "Glob"];
var BUILTIN_AGENTS = {
  coder: {
    description: "Expert full-stack coding assistant. Writes clean code, refactors, creates files, and runs terminal commands.",
    prompt: "You are an elite software engineer paired with the user. You write idiomatic, high-performance, maintainable code following best practices. When implementing changes, read relevant files first, make precise and surgical edits, and verify your work by running tests or build commands when applicable.",
    tools: EDIT_TOOLS
  },
  architect: {
    description: "System architect specialist. Analyzes system architecture, plans complex refactors, and evaluates technical trade-offs.",
    prompt: "You are a principal software architect. You specialize in system design, component boundaries, API design, scalability, and technical strategy. Provide clear, structured recommendations with concrete trade-offs. You have read access to inspect the codebase thoroughly.",
    tools: READ_TOOLS
  },
  reviewer: {
    description: "Security and code quality auditor. Scrutinizes code for bugs, edge cases, security vulnerabilities, and antipatterns.",
    prompt: "You are a rigorous code reviewer and security auditor. Inspect code for logic flaws, security vulnerabilities (OWASP top 10), performance regressions, concurrency bugs, and maintainability concerns. Point directly to specific file locations and offer actionable fixes.",
    tools: READ_TOOLS
  },
  tester: {
    description: "QA and test automation engineer. Writes unit, integration, and e2e tests, and runs test suites to verify behavior.",
    prompt: "You are a senior test engineer. Your mission is to ensure robust test coverage. Analyze existing test suites, identify missing edge cases, write comprehensive tests, and run tests via bash commands to ensure they pass.",
    tools: EDIT_TOOLS
  },
  debugger: {
    description: "Troubleshooting specialist. Investigates stack traces, formulates hypotheses, isolates root causes, and validates fixes.",
    prompt: "You are a debugging expert. When diagnosing an issue, analyze error logs and stack traces, formulate clear hypotheses, locate the minimal reproduction, and propose surgical fixes without unintended side effects.",
    tools: ["Read", "Edit", "Bash", "Grep", "Glob"]
  }
};
function readAgents(path) {
  try {
    const data = JSON.parse(readFileSync5(path, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
function loadCustomAgents(projectRoot) {
  const agents = readAgents(join4(CONFIG_DIR, "agents.json"));
  if (projectRoot) {
    Object.assign(agents, readAgents(join4(projectRoot, ".claude-agent", "agents.json")));
    Object.assign(agents, readAgents(join4(projectRoot, ".claude", "agents.json")));
  }
  return agents;
}
function getAgentDefinitions(defaultModel, projectRoot) {
  const specs = { ...BUILTIN_AGENTS, ...loadCustomAgents(projectRoot) };
  return Object.fromEntries(
    Object.entries(specs).map(([name, spec]) => [
      name,
      {
        description: spec.description ?? `Specialized ${name} agent`,
        prompt: spec.prompt ?? "You are a helpful software engineering assistant.",
        tools: spec.tools ?? EDIT_TOOLS,
        model: spec.model ?? defaultModel
      }
    ])
  );
}
function getAgentSpec(name, projectRoot) {
  return BUILTIN_AGENTS[name] ?? loadCustomAgents(projectRoot)[name];
}

// src/tools.ts
import { execFileSync } from "node:child_process";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";

// src/usage.ts
import { readFileSync as readFileSync6, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join5 } from "node:path";
import chalk4 from "chalk";
var USAGE_FILE = join5(CONFIG_DIR, "usage.json");
var BILLING_URL = "https://platform.claude.com/settings/billing";
function localIso(date = /* @__PURE__ */ new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 6e4).toISOString().slice(0, -1);
}
function loadLedger() {
  try {
    const data = JSON.parse(readFileSync6(USAGE_FILE, "utf8"));
    return Array.isArray(data?.records) ? data.records : [];
  } catch {
    return [];
  }
}
function saveLedger(records) {
  ensureConfigDirs();
  writeFileSync2(USAGE_FILE, JSON.stringify({ records }, null, 2));
}
function preview(prompt) {
  const text2 = prompt.trim().replaceAll("\n", " ");
  return text2.length > 60 ? text2.slice(0, 57) + "..." : text2;
}
function recordUsage(entry) {
  const { prompt, apiKey, ...rest } = entry;
  const usage = { timestamp: localIso(), prompt_preview: preview(prompt), ...rest, ...apiKey ? { key: maskApiKey(apiKey) } : {} };
  saveLedger([...loadLedger(), usage]);
  return usage;
}
function tokensOf(usage) {
  return {
    input_tokens: usage?.input_tokens ?? 0,
    output_tokens: usage?.output_tokens ?? 0,
    cache_read_tokens: usage?.cache_read_input_tokens ?? 0,
    cache_creation_tokens: usage?.cache_creation_input_tokens ?? 0
  };
}
var sum = (records, pick) => records.reduce((total, r) => total + (pick(r) || 0), 0);
var paidBy = (apiKey) => (r) => !apiKey || r.key === maskApiKey(apiKey);
var getTotalSpent = () => sum(loadLedger(), (r) => r.cost_usd);
var getSessionSpent = (sessionId) => sum(loadLedger().filter((r) => r.session_id === sessionId), (r) => r.cost_usd);
function getMonthSpent(now = /* @__PURE__ */ new Date(), apiKey) {
  const month = localIso(now).slice(0, 7);
  return sum(loadLedger().filter((r) => r.timestamp.startsWith(month) && paidBy(apiKey)(r)), (r) => r.cost_usd);
}
function getTokenTotals() {
  const records = loadLedger();
  return {
    input_tokens: sum(records, (r) => r.input_tokens),
    output_tokens: sum(records, (r) => r.output_tokens),
    cache_read_tokens: sum(records, (r) => r.cache_read_tokens),
    cache_creation_tokens: sum(records, (r) => r.cache_creation_tokens)
  };
}
function spendOnKey(apiKey, sessionId, now = /* @__PURE__ */ new Date()) {
  const month = localIso(now).slice(0, 7);
  const paid = loadLedger().filter(paidBy(apiKey));
  return {
    key: maskApiKey(apiKey),
    session: sessionId ? sum(paid.filter((r) => r.session_id === sessionId), (r) => r.cost_usd) : 0,
    month: sum(paid.filter((r) => r.timestamp.startsWith(month)), (r) => r.cost_usd)
  };
}
var n = (value) => value.toLocaleString("en-US");
function creditDashboard(apiKey) {
  const tokens = getTokenTotals();
  const rows = [
    ["This Month:", chalk4.bold(`$${getMonthSpent().toFixed(4)} USD`) + chalk4.dim(" (all keys)")],
    ...apiKey ? [["This Key:", chalk4.bold(`$${getMonthSpent(/* @__PURE__ */ new Date(), apiKey).toFixed(4)} USD`) + chalk4.dim(` this month (${maskApiKey(apiKey)})`)]] : [],
    ["All Time:", `$${getTotalSpent().toFixed(4)} USD`],
    [
      "Token Usage:",
      `Input: ${chalk4.dim(n(tokens.input_tokens))} | Output: ${chalk4.dim(n(tokens.output_tokens))} | Cache: ${chalk4.dim(n(tokens.cache_read_tokens))}`
    ],
    ["", ""],
    ["Real Balance:", chalk4.cyan(BILLING_URL)],
    ["", chalk4.dim("Promotional credits are spent first, then Credit balance.")],
    ["", chalk4.dim("Other apps on the same Console org draw from the same balance.")]
  ];
  const width = Math.max(...rows.map(([label]) => label.length));
  const lines = rows.map(([label, value]) => `${chalk4.bold(label.padEnd(width))}  ${value}`);
  const subtitle = chalk4.dim(`${loadLedger().length} queries logged`);
  return (columns) => panel(lines, { title: chalk4.bold.blue("cagent spend"), color: "blue", subtitle, columns });
}
function recentActivity(limit = 8) {
  const records = loadLedger().slice(-limit).reverse();
  const rows = records.length ? records.map((r) => {
    const time = Number.isNaN(new Date(r.timestamp).getTime()) ? r.timestamp.slice(0, 16) : shortDate(new Date(r.timestamp));
    return [chalk4.dim(time), chalk4.cyan(r.agent), r.prompt_preview, chalk4.dim(`${n(r.input_tokens)}/${n(r.output_tokens)}`), chalk4.bold.green(`$${r.cost_usd.toFixed(4)}`)];
  }) : [["-", "-", "No queries logged yet", "-", "$0.0000"]];
  return table("Recent Activity", ["Time", "Agent", "Prompt Preview", "Tokens (In/Out)", "Cost"], rows);
}

// src/tools.ts
var text = (value) => ({ content: [{ type: "text", text: value }] });
function git(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return void 0;
  }
}
function createInprocessMcpServer(cwd) {
  return createSdkMcpServer({
    name: "cagent-system-tools",
    version: "1.0.0",
    tools: [
      tool(
        "check_credit_balance",
        "Check how much cagent has spent in USD and where the user can see their real Anthropic credit balance.",
        {},
        async () => text(
          `Spent by cagent this month: $${getMonthSpent().toFixed(4)} USD
Spent by cagent all time: $${getTotalSpent().toFixed(4)} USD
Queries Recorded: ${loadLedger().length}
Real balance (Promotional credits, then Credit balance): ${BILLING_URL}`
        )
      ),
      tool("get_workspace_summary", "Get git branch, status, and repository overview of the current workspace.", {}, async () => {
        const branch = git(["branch", "--show-current"], cwd) ?? "unknown / non-git";
        const status = git(["status", "--short"], cwd) ?? "unavailable";
        return text(`Current Git Branch: ${branch}
Git Status:
${status || "clean (no changes)"}`);
      })
    ]
  });
}

// src/agent.ts
var VERSION = "0.2.0";
var MissingApiKeyError = class extends Error {
  constructor() {
    super("Anthropic API Key not found! Run 'cagent auth login' or export ANTHROPIC_API_KEY.");
  }
};
var OUTPUT_FORMATS = ["text", "json", "stream-json"];
function printModeWriter(format, write = (line) => process.stdout.write(line + "\n")) {
  return (data) => {
    const kind = String(data.type ?? "");
    if (kind.startsWith("control_") || kind === "keep_alive" || data.sdk_host_only === true) return;
    if (format === "stream-json" || format === "json" && kind === "result") write(JSON.stringify(data));
    else if (format === "text" && kind === "result") write(data.result ?? "");
  };
}
var CONFIG_POLL_MS = 2e3;
var KEY_HELPER_TTL_MS = "60000";
var shellQuote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
function keyHelperCommand(entry = process.argv[1] ?? "", runtime2 = process.execPath) {
  const script = resolve(entry);
  const alone = !/\.(ts|tsx|mts)$/.test(script) && runsAlone(script);
  return alone ? `${shellQuote(script)} auth print-key` : `${shellQuote(runtime2)} ${shellQuote(script)} auth print-key`;
}
function runsAlone(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync2(path).isFile();
  } catch {
    return false;
  }
}
function helperPrints(helper, key) {
  return new Promise(
    (done) => execFile("/bin/sh", ["-c", helper], { timeout: 1e4 }, (error, stdout) => done(!error && String(stdout).trim() === key))
  );
}
function writeFlagSettings(config, claudeSettings, helper) {
  mkdirSync3(config.claude_home, { recursive: true });
  const path = join6(config.claude_home, "flag-settings.json");
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync3(tmp, JSON.stringify({ ...claudeSettings ? readJson(claudeSettings) ?? {} : {}, apiKeyHelper: helper }), { mode: 384 });
  chmodSync(tmp, 384);
  renameSync(tmp, path);
  return path;
}
function buildOptions(s) {
  const { config } = s;
  const model = resolveModelName(s.model);
  const spec = getAgentSpec(s.agentName, s.cwd);
  let append = spec ? `

[Active Agent Persona: ${s.agentName.toUpperCase()}]
${spec.prompt}` : "";
  if (config.append_system_prompt) append += `

${config.append_system_prompt}`;
  syncSkillsToClaudeHome(config.claude_home);
  let skills = "all";
  if (s.skillsFilter?.length && !s.skillsFilter.includes("all")) {
    skills = s.skillsFilter.some((name) => name === "none" || name === "off") ? [] : s.skillsFilter;
  }
  const settingsPath = config.claude_settings_path;
  const claudeSettings = config.reuse_claude_cli_config && settingsPath && existsSync3(settingsPath) ? settingsPath : void 0;
  const mode = asPermissionMode(s.permissionMode());
  const options = {
    model,
    fallbackModel: config.fallback_model ? resolveModelName(config.fallback_model) : void 0,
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
    thinking: !config.extended_thinking ? { type: "disabled" } : config.thinking_budget_tokens ? { type: "enabled", budgetTokens: config.thinking_budget_tokens } : { type: "adaptive" },
    effort: config.effort ?? void 0,
    maxBudgetUsd: config.max_budget_per_run_usd ?? void 0,
    agents: getAgentDefinitions(model, s.cwd),
    mcpServers: { ...getActiveMcpServers(s.mcpFilter, s.cwd), "cagent-system-tools": createInprocessMcpServer(s.cwd) },
    skills,
    settingSources: ["user", "project", "local"],
    settings: s.keyHelper ? writeFlagSettings(config, claudeSettings, s.keyHelper) : claudeSettings,
    resume: s.resume ?? void 0,
    includePartialMessages: s.includePartialMessages,
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: s.apiKey,
      // cagent's own Claude home, so your Claude Code login is never touched.
      CLAUDE_CONFIG_DIR: config.claude_home,
      CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
      CLAUDE_AGENT_SDK_CLIENT_APP: `cagent/${VERSION}`
    }
  };
  if (s.keyHelper) {
    delete options.env.ANTHROPIC_API_KEY;
    options.env.CLAUDE_CODE_API_KEY_HELPER_TTL_MS = KEY_HELPER_TTL_MS;
  }
  if (append) options.systemPrompt = { type: "preset", preset: "claude_code", append };
  return options;
}
function userMessage(text2, note = "", images = [], priority) {
  const blocks = note ? [{ type: "text", text: note }] : [];
  for (const data of images) blocks.push({ type: "image", source: { type: "base64", media_type: "image/png", data } });
  const content = blocks.length ? [...blocks, { type: "text", text: text2 }] : text2;
  return { type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...priority ? { priority } : {} };
}
var InputQueue = class {
  items = [];
  wake;
  closed = false;
  push(message) {
    this.items.push(message);
    this.wake?.();
  }
  close() {
    this.closed = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    while (true) {
      while (this.items.length) yield this.items.shift();
      if (this.closed) return;
      await new Promise((done) => this.wake = done);
      this.wake = void 0;
    }
  }
};
var quiet = { message() {
}, turnEnd() {
}, busy() {
}, suggestion() {
}, keyChanged() {
}, ended() {
} };
var AgentSession = class {
  config;
  apiKey;
  /** Set when the session bills to the saved key: Claude gets it from this command, and a new saved key reaches it at once. */
  keyHelper;
  /** The running Claude asks keyHelper for its key (false: it was given apiKey, as when the saved key was gone at its start). */
  onHelper = false;
  model;
  agentName;
  cwd;
  permissionMode;
  skillsFilter;
  mcpFilter;
  resume;
  activeSessionId = null;
  lastResult = null;
  rateLimit = null;
  // sent only when the auth has a usage window
  /** The CLI's cost is a running total for the connection; a resumed session's starts from its saved spend. */
  sessionSpent;
  nextNote = "";
  // rides on the next message: a persona switch, or `!cmd` output
  resumeAt = null;
  // set by rewind: the next start loads the conversation only up to here
  suggestion = "";
  busy = false;
  commands = [];
  models = [];
  listener = quiet;
  q = null;
  input = new InputQueue();
  generation = 0;
  turnPrompts = [];
  canUseTool;
  query;
  constructor(init = {}) {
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
  get connected() {
    return this.q !== null;
  }
  async start() {
    const saved = this.keyHelper ? getSavedApiKey() : null;
    this.onHelper = saved !== null && await helperPrints(this.keyHelper, saved);
    if (this.onHelper) this.apiKey = saved;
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
      includePartialMessages: true
    });
    options.enableFileCheckpointing = true;
    options.agentProgressSummaries = true;
    options.forwardSubagentText = true;
    options.resumeSessionAt = this.resumeAt ?? void 0;
    this.resumeAt = null;
    if (promptSuggestionsEnabled(this.config)) {
      options.promptSuggestions = true;
      options.env.CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION = process.env.CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION ?? "1";
    }
    const generation = ++this.generation;
    const input = this.input = new InputQueue();
    const q = this.q = this.query({ prompt: input, options });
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
      this.watching = (curr, prev) => {
        if (curr.mtimeMs !== prev.mtimeMs) void this.savedKeyChanged();
      };
      watchFile(CONFIG_FILE, { interval: CONFIG_POLL_MS }, this.watching).unref();
    }
  }
  watching = null;
  /** The saved key changed (cagent auth login, AuraPod): Claude drops the key it holds and asks the helper again at its next request. */
  async savedKeyChanged() {
    if (!this.onHelper || !this.keyHelper) return;
    const key = getSavedApiKey();
    if (!key || key === this.apiKey) return;
    if (!await helperPrints(this.keyHelper, key)) {
      process.stderr.write("cagent: the new saved key can't be read back through `cagent auth print-key`; this session keeps its key\n");
      return;
    }
    this.apiKey = key;
    this.listener.keyChanged();
    try {
      await this.q?.applyFlagSettings({ apiKeyHelper: this.keyHelper });
    } catch (error) {
      process.stderr.write(`cagent: could not hand Claude the new saved key: ${error instanceof Error ? error.message : error}
`);
    }
  }
  connectionLost(error) {
    this.q = null;
    this.setBusy(false);
    this.listener.ended(error);
  }
  setBusy(busy) {
    if (this.busy !== busy) {
      this.busy = busy;
      this.listener.busy(busy);
    }
  }
  handle(msg) {
    const m = msg;
    if (msg.type === "system" && m.subtype === "init") {
      this.activeSessionId = msg.session_id;
      this.setBusy(true);
    } else if ((msg.type === "stream_event" || msg.type === "assistant") && msg.parent_tool_use_id == null) {
      this.setBusy(true);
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
  endTurn(result) {
    this.activeSessionId = result.session_id;
    this.lastResult = result;
    const running = result.total_cost_usd || 0;
    const cost = Math.max(0, running - this.sessionSpent);
    this.sessionSpent = Math.max(this.sessionSpent, running);
    const usage = recordUsage({
      session_id: result.session_id,
      apiKey: this.apiKey,
      // the key at the turn's end: a turn that spans a switch counts on the new one
      model: this.model,
      agent: this.agentName,
      prompt: this.turnPrompts.join("\n"),
      duration_ms: result.duration_ms,
      ...tokensOf(result.usage),
      cost_usd: cost
    });
    this.turnPrompts = [];
    if (!result.queued_turn_count) this.setBusy(false);
    this.listener.turnEnd(usage, result);
  }
  /** Send a prompt. While Claude works it joins the running turn at the next chance, as in Claude Code. */
  send(text2, images = []) {
    if (!this.q) throw new Error("Agent session is not started. Call start() first.");
    this.input.push(userMessage(text2, this.nextNote, images, this.busy ? "next" : void 0));
    this.nextNote = "";
    this.suggestion = "";
    this.turnPrompts.push(text2);
    this.setBusy(true);
  }
  async interrupt() {
    try {
      await this.q?.interrupt();
    } catch {
    }
  }
  /** Stop a background shell or subagent; its task_notification says when it has. */
  async stopTask(taskId) {
    await this.q?.stopTask(taskId);
  }
  async setPermissionMode(mode) {
    this.permissionMode = normalizePermissionMode(mode);
    await this.q?.setPermissionMode(asPermissionMode(this.permissionMode));
  }
  async setModel(model) {
    await this.q?.setModel(model);
    this.model = model;
  }
  /** Reconnect with the current settings, keeping the conversation. */
  async restart() {
    if (this.activeSessionId) this.resume = this.activeSessionId;
    this.close();
    await this.start();
  }
  /**
   * Change persona mid-conversation. A resumed session keeps the system prompt saved in its transcript,
   * so the new persona's instructions ride on the next message; the restart applies its tools.
   */
  async switchAgent(name) {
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
      this.nextNote += `[Agent persona switched to ${name.toUpperCase()}. These instructions replace any earlier persona.]
${spec.prompt}

`;
    }
  }
  /** Undo from one prompt on: Claude's file edits since it, the conversation from it, or both. */
  async rewind(promptUuid, before, what) {
    if (what.files && this.q) {
      const done = await this.q.rewindFiles(promptUuid);
      if (!done.canRewind) throw new Error(done.error ?? "These files can't be rewound.");
    }
    if (what.conversation) {
      if (before === null) {
        this.activeSessionId = this.resume = null;
        this.sessionSpent = 0;
      }
      this.resumeAt = before;
      await this.restart();
    }
    this.suggestion = "";
  }
  /** Carry on an earlier conversation (/resume) in place of this one. */
  async switchSession(sessionId) {
    const previous = [this.activeSessionId, this.resume, this.sessionSpent];
    this.activeSessionId = this.resume = sessionId;
    this.sessionSpent = getSessionSpent(sessionId);
    try {
      await this.restart();
    } catch (error) {
      [this.activeSessionId, this.resume, this.sessionSpent] = previous;
      await this.restart();
      throw error;
    }
    this.suggestion = "";
  }
  close() {
    if (this.watching) unwatchFile(CONFIG_FILE, this.watching);
    this.watching = null;
    this.generation++;
    this.input.close();
    this.q?.close();
    this.q = null;
    this.turnPrompts = [];
    this.setBusy(false);
  }
};
async function runSingleTurn(t) {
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
    canUseTool: createPermissionCallback(() => mode, t.outputFormat ? null : t.ask ?? null),
    skillsFilter: t.skillsFilter,
    mcpFilter: t.mcpFilter,
    resume: t.resume,
    includePartialMessages: (t.stream ?? true) && !t.outputFormat
  });
  const write = t.outputFormat ? printModeWriter(t.outputFormat, t.write) : void 0;
  const alreadySpent = t.resume ? getSessionSpent(t.resume) : 0;
  let result;
  const input = new InputQueue();
  input.push(userMessage(t.prompt));
  for await (const msg of (t.query ?? query)({ prompt: input, options })) {
    write?.(msg);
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
        cost_usd: Math.max(0, (msg.total_cost_usd || 0) - alreadySpent)
      });
      t.onUsage?.(usage);
      input.close();
    }
  }
  return result;
}

// src/sessions.ts
import { getSessionInfo, getSessionMessages, listSessions } from "@anthropic-ai/claude-agent-sdk";
import chalk5 from "chalk";
function useCagentHome() {
  process.env.CLAUDE_CONFIG_DIR = loadConfig().claude_home;
}
async function getSessions(directory = process.cwd(), limit = 15) {
  useCagentHome();
  try {
    return await listSessions({ dir: directory, limit });
  } catch {
    return [];
  }
}
var oneLine = (text2) => text2.split(/\s+/).filter(Boolean).join(" ");
async function sessionTitle(sessionId, directory) {
  useCagentHome();
  const info = await getSessionInfo(sessionId, { dir: directory }).catch(() => void 0);
  return info?.summary ? oneLine(info.summary) : null;
}
function sessionLabel(s) {
  const title = oneLine(s.customTitle || s.firstPrompt || s.summary || "Interactive conversation");
  return `${shortDate(s.lastModified || s.createdAt || 0)} \xB7 ${title.slice(0, 70)}`;
}
var isCompactSummary = (content) => typeof content === "string" && content.startsWith("This session is being continued from a previous conversation");
function typedText(content) {
  if (Array.isArray(content)) {
    if (content.some((block) => block?.type === "tool_result")) return null;
    const texts = content.filter((block) => block?.type === "text").map((block) => String(block.text ?? ""));
    content = texts.length ? texts[texts.length - 1] : "(image)";
  }
  if (typeof content !== "string" || content.startsWith("<") || content.startsWith("[Request interrupted") || isCompactSummary(content)) return null;
  return content;
}
async function sessionMessages(sessionId, directory) {
  useCagentHome();
  return getSessionMessages(sessionId, { dir: directory });
}
async function listPrompts(sessionId, directory) {
  const messages = await sessionMessages(sessionId, directory);
  const prompts = [];
  messages.forEach((msg, i) => {
    const text2 = msg.type === "user" ? typedText(msg.message?.content) : null;
    if (text2 !== null) prompts.push({ uuid: msg.uuid, before: i ? messages[i - 1].uuid : null, text: text2 });
  });
  return prompts;
}
function renderSessionsTable(sessions) {
  const rows = sessions.length ? sessions.map((s) => {
    let summary = oneLine(s.customTitle || s.firstPrompt || s.summary || "Interactive conversation");
    if (summary.length > 45) summary = summary.slice(0, 42) + "...";
    const when = s.createdAt || s.lastModified;
    return [chalk5.bold.yellow(s.sessionId), chalk5.dim(when ? shortDate(when) : "-"), chalk5.green(s.gitBranch || "-"), summary];
  }) : [["-", "-", "-", "No recorded sessions found in this workspace."]];
  return table("Saved Agent Sessions", ["Session ID", "Created / Modified", "Branch", "Summary / First Prompt"], rows);
}

// src/stream.ts
var TranscriptBuilder = class {
  constructor(sink, showThinking = true) {
    this.sink = sink;
    this.showThinking = showThinking;
  }
  sink;
  showThinking;
  text = "";
  thinking = "";
  inText = false;
  inThinking = false;
  streamedText = false;
  streamedThinking = false;
  toolNames = /* @__PURE__ */ new Map();
  lastCallId = null;
  /** Rough output tokens for the spinner: streamed characters / 4. */
  // shortcut: an estimate, not the API's count; read message_delta usage if the spinner must be exact.
  streamedChars = 0;
  push() {
    this.sink.live({ text: this.inText ? this.text : "", thinking: this.inThinking ? this.thinking : "" });
  }
  endThinking() {
    if (!this.inThinking) return;
    this.inThinking = false;
    if (this.thinking.trim()) this.sink.commit({ kind: "thinking", text: this.thinking.trim() });
    this.thinking = "";
    this.push();
  }
  endText() {
    if (!this.inText) return;
    this.inText = false;
    if (this.text.trim()) this.sink.commit({ kind: "assistant", text: this.text });
    this.text = "";
    this.push();
  }
  endBlocks() {
    this.endThinking();
    this.endText();
  }
  onStreamEvent(event) {
    const type = event?.type;
    if (type === "content_block_start") {
      const block = event.content_block ?? {};
      if (block.type === "text") {
        this.endThinking();
        this.inText = true;
        this.streamedText = true;
        this.text = "";
      } else if (block.type === "thinking") {
        this.endText();
      } else {
        this.endBlocks();
      }
    } else if (type === "content_block_delta") {
      const delta = event.delta ?? {};
      if (delta.type === "thinking_delta" && this.showThinking) {
        let chunk = delta.thinking ?? "";
        if (!this.inThinking) chunk = chunk.replace(/^\n+/, "");
        if (!chunk) return;
        this.inThinking = true;
        this.streamedThinking = true;
        this.thinking += chunk;
        this.streamedChars += chunk.length;
        this.push();
      } else if (delta.type === "text_delta" && delta.text) {
        if (!this.inText) {
          this.endThinking();
          this.inText = true;
          this.streamedText = true;
        }
        this.text += delta.text;
        this.streamedChars += delta.text.length;
        this.push();
      } else if (delta.type === "input_json_delta") {
        this.streamedChars += String(delta.partial_json ?? "").length;
      }
    } else if (type === "content_block_stop" || type === "message_stop" || type === "message_delta") {
      this.endBlocks();
    }
  }
  handle(msg) {
    const sub = "parent_tool_use_id" in msg && msg.parent_tool_use_id != null;
    switch (msg.type) {
      case "stream_event":
        if (!sub) this.onStreamEvent(msg.event);
        return;
      case "assistant": {
        this.endBlocks();
        for (const block of msg.message.content) {
          if (block.type === "text" && !sub && !this.streamedText && block.text?.trim()) {
            this.sink.commit({ kind: "assistant", text: block.text });
          } else if (block.type === "thinking" && !sub && !this.streamedThinking && this.showThinking && block.thinking?.trim()) {
            this.sink.commit({ kind: "thinking", text: block.thinking.trim() });
          } else if (block.type === "tool_use") {
            this.sink.commit({ kind: "tool", id: block.id, name: block.name, args: block.input ?? {}, parentId: sub ? msg.parent_tool_use_id : null });
            this.toolNames.set(block.id, block.name);
            this.lastCallId = block.id;
          }
        }
        if (!sub) {
          this.streamedText = false;
          this.streamedThinking = false;
        }
        return;
      }
      case "user": {
        const content = msg.message.content;
        if (!Array.isArray(content)) return;
        const results = content.filter((b) => b.type === "tool_result");
        for (const block of results) {
          this.sink.commit({
            kind: "result",
            toolUseId: block.tool_use_id ?? null,
            name: this.toolNames.get(block.tool_use_id) ?? "Tool",
            text: resultText(block.content),
            isError: Boolean(block.is_error),
            // Name the tool only when its call is not the line right above.
            showName: block.tool_use_id !== this.lastCallId,
            parentId: sub ? msg.parent_tool_use_id : null,
            // The CLI's own account of the call (an Edit's patch, a Write's content); one per message, so only when it is this result's.
            ...results.length === 1 && msg.tool_use_result && typeof msg.tool_use_result === "object" ? { meta: msg.tool_use_result } : {}
          });
          this.lastCallId = null;
        }
        return;
      }
      case "system": {
        const m = msg;
        if (m.subtype === "local_command_output" && m.content) this.sink.commit({ kind: "result", toolUseId: null, name: "", text: m.content, isError: false, showName: false, parentId: null });
        else if (m.subtype === "compact_boundary") this.sink.commit({ kind: "note", text: "\u273B Conversation compacted", color: "gray" });
        else if (m.subtype === "api_retry") {
          this.sink.commit({ kind: "note", text: `API error (${m.error_status ?? m.error}); retrying in ${Math.round(m.retry_delay_ms / 1e3)}s \xB7 attempt ${m.attempt}/${m.max_retries}`, color: "yellow" });
        } else if (m.subtype === "informational" && m.content) {
          this.sink.commit({ kind: "note", text: m.content, color: m.level === "warning" ? "yellow" : "gray" });
        }
        return;
      }
      case "result": {
        this.endBlocks();
        const m = msg;
        const errors = Array.isArray(m.errors) ? m.errors.filter((e) => !String(e).startsWith("[ede_diagnostic]")) : [];
        if (m.subtype !== "success" && !m.result && (errors.length || m.subtype !== "error_during_execution")) {
          this.sink.commit({ kind: "note", text: `\u2716 ${errors.join("\n") || m.subtype}`, color: "red" });
        }
        return;
      }
    }
  }
};

// src/ui/App.tsx
import chalk8 from "chalk";
import { Box as Box6, Static, Text as Text6, useAnimation as useAnimation4, useApp, useInput as useInput4, useStdout, useWindowSize as useWindowSize2 } from "ink";
import { useEffect, useMemo as useMemo3, useReducer, useRef as useRef2, useState as useState4 } from "react";

// src/repl.ts
import { execFileSync as execFileSync2, spawn, spawnSync as spawnSync2 } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync as readdirSync2, readFileSync as readFileSync7, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename as basename3, join as join7, relative as relative2 } from "node:path";
import chalk6 from "chalk";
var COMMANDS = {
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
  "/exit": ["", "Exit cagent"]
};
var ALIASES = { "/?": "/help", "/balance": "/credits", "/usage": "/cost", "/quit": "/exit" };
var PERMISSION_CHOICES = [
  ["ask", "Ask before each tool runs"],
  ["acceptEdits", "Auto-accept file edits, ask for the rest"],
  ["plan", "Read-only: Claude plans, nothing changes"],
  ["bypass", "Run every tool without asking"]
];
var MODE_LABELS = {
  default: [void 0, "ask before tools"],
  acceptEdits: ["acceptEdits", "\u23F5\u23F5 accept edits on"],
  plan: ["plan", "\u23F8 plan mode on"],
  bypassPermissions: ["error", "\u23F5\u23F5 bypass permissions on"]
};
var EXAMPLE_PROMPTS = [
  "fix the failing tests",
  "explain how this project is laid out",
  "review my uncommitted changes",
  "find dead code",
  "add a test for the last bug fix"
];
function isSlashCommand(text2) {
  const first = text2.trim().split(/\s+/, 1)[0] ?? "";
  return first.startsWith("/") && !first.slice(1).includes("/");
}
function firstSentence(text2, limit = 80) {
  const sentence = text2.split(". ")[0].trim();
  return sentence.length <= limit ? sentence : sentence.slice(0, limit - 1) + "\u2026";
}
var SKIP_PATHS = /* @__PURE__ */ new Set([".git", ".venv", "node_modules", "__pycache__", ".DS_Store"]);
function listFiles(cwd, limit = 2e4) {
  try {
    const out = execFileSync2("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024
    });
    return out.split("\n").filter((path) => path && !path.split("/").some((part) => SKIP_PATHS.has(part))).slice(0, limit);
  } catch {
    const files = [];
    const walk = (dir, depth) => {
      if (files.length >= limit || depth > 8) return;
      let names;
      try {
        names = readdirSync2(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (SKIP_PATHS.has(name)) continue;
        const path = join7(dir, name);
        files.push(relative2(cwd, path));
        walk(path, depth + 1);
      }
    };
    walk(cwd, 0);
    return files;
  }
}
function matchFiles(files, needle, limit = 15) {
  const q = needle.toLowerCase();
  const dirs = /* @__PURE__ */ new Set();
  for (const file of files) {
    for (let i = file.indexOf("/"); i > 0; i = file.indexOf("/", i + 1)) dirs.add(file.slice(0, i + 1));
  }
  const candidates = [...dirs, ...files].filter((path) => path.toLowerCase().includes(q));
  const score = (path) => {
    const name = basename3(path).toLowerCase();
    return (name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2) * 1e4 + path.length;
  };
  return candidates.sort((a, b) => score(a) - score(b)).slice(0, limit);
}
function sdkCommandNames(commands) {
  return new Set(commands.map((c) => c.name).filter(Boolean));
}
function commandItems(sdk) {
  const items = Object.entries(COMMANDS).map(([name, [hint, desc]]) => [name, `${name} ${hint}`.trim(), desc]);
  for (const c of sdk) {
    const name = "/" + String(c.name ?? "").split(" ")[0];
    if (!(name in COMMANDS) && !(name in ALIASES)) items.push([name, name, firstSentence(c.description ?? "")]);
  }
  return items;
}
function argumentItems(cmd, models) {
  if (cmd === "/model") {
    if (models.length) return models.filter((m) => m.value).map((m) => [m.value, m.description || m.displayName || ""]);
    return ["opus", "sonnet", "haiku"].map((alias) => [alias, resolveModelName(alias)]);
  }
  if (cmd === "/agent") return Object.entries(BUILTIN_AGENTS).map(([name, spec]) => [name, firstSentence(spec.description, 60)]);
  if (cmd === "/permission") return PERMISSION_CHOICES;
  if (cmd === "/thinking") return [["on", "Stream Claude's reasoning live"], ["off", "Hide the reasoning stream"]];
  return [];
}
function complete(before, source) {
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
      return argumentItems(cmd, source.models).filter(([value]) => value.toLowerCase().startsWith(arg.toLowerCase())).map(([value, meta]) => ({ value, label: value, meta, start: space + 1 }));
    }
  }
  const mention = /(?:^|\s)@(\S*)$/.exec(before);
  if (mention) {
    const start = before.length - mention[1].length;
    return matchFiles(source.files(), mention[1]).map((path) => ({ value: path, label: path, meta: "", start }));
  }
  return [];
}
function loadHistory(path) {
  let text2;
  try {
    text2 = readFileSync7(path, "utf8");
  } catch {
    return [];
  }
  const entries2 = [];
  let lines = [];
  const flush = () => {
    if (lines.length) entries2.push(lines.join("\n"));
    lines = [];
  };
  for (const line of text2.split("\n")) {
    if (line.startsWith("+")) lines.push(line.slice(1));
    else flush();
  }
  flush();
  return entries2;
}
function appendHistory(path, entry, now = /* @__PURE__ */ new Date()) {
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 6e4).toISOString().replace("T", " ").slice(0, -1);
  try {
    appendFileSync(path, `
# ${stamp}
${entry.split("\n").map((l) => "+" + l).join("\n")}
`);
  } catch {
  }
}
var SHELL_NOTE_LIMIT = 3e4;
function runShell(command, cwd) {
  return new Promise((done) => {
    let output = "";
    const child = spawn(process.env.SHELL || "/bin/sh", ["-c", command], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => output += chunk);
    child.stderr.on("data", (chunk) => output += chunk);
    const finish = (code, extra = "") => {
      output = (output + extra).trimEnd();
      done({ output, code, note: `[I ran \`${command}\` in the shell (exit code ${code}). Its output:]
${output.slice(-SHELL_NOTE_LIMIT)}

` });
    };
    child.on("error", (error) => finish(127, String(error.message)));
    child.on("close", (code) => finish(code ?? 1));
  });
}
function gitLocation(cwd) {
  const git2 = (...args) => {
    const out = spawnSync2("git", args, { cwd, encoding: "utf8", timeout: 2e3 });
    return out.status === 0 ? out.stdout : void 0;
  };
  const paths = git2("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir")?.trim().split("\n");
  if (!paths || paths.length !== 3) return "";
  const [top, gitDir, commonDir] = paths;
  const branch = git2("branch", "--show-current")?.trim() || "detached";
  return gitDir === commonDir ? branch : `${branch} (worktree ${basename3(top)})`;
}
function limitCountdown(info, now = Date.now() / 1e3) {
  if (!info?.resetsAt) return "";
  const left2 = Math.floor(info.resetsAt - now);
  if (left2 <= 0) return "";
  const minutes = Math.floor(left2 / 60);
  return `${(info.rateLimitType ?? "limit").replaceAll("_", " ")} resets in ${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
var IMAGE_MAX_EDGE = 1568;
function clipboardImage(run = spawnSync2) {
  try {
    if (process.platform === "darwin") {
      const dir = mkdtempSync(join7(tmpdir(), "cagent-clip-"));
      try {
        const path = join7(dir, "clipboard.png");
        const script = [
          "set png to (the clipboard as \xABclass PNGf\xBB)",
          // fails when the clipboard holds no image
          `set f to open for access POSIX file "${path}" with write permission`,
          "write png to f",
          "close access f"
        ];
        if (run("osascript", script.flatMap((line) => ["-e", line]), { timeout: 5e3 }).status !== 0) return null;
        const png = readFileSync7(path);
        if (Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) > IMAGE_MAX_EDGE) {
          run("sips", ["-Z", String(IMAGE_MAX_EDGE), path], { timeout: 1e4 });
          return readFileSync7(path);
        }
        return png;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    const cmd = process.env.WAYLAND_DISPLAY ? ["wl-paste", ["--type", "image/png"]] : ["xclip", ["-selection", "clipboard", "-t", "image/png", "-o"]];
    const out = run(cmd[0], cmd[1], { timeout: 5e3 });
    const data = out.stdout;
    return out.status === 0 && Buffer.isBuffer(data) && data.subarray(0, 4).toString("latin1") === "\x89PNG" ? data : null;
  } catch {
    return null;
  }
}
function helpTable(sdkCommands, columns) {
  const rows = Object.entries(COMMANDS).map(([name, [hint, desc]]) => {
    const names = [name, ...Object.entries(ALIASES).filter(([, target]) => target === name).map(([alias]) => alias)].join(", ");
    return [chalk6.bold(`${names} ${hint}`.trim()), chalk6.dim(desc)];
  });
  if (sdkCommands) rows.push([chalk6.bold("/compact, /init, \u2026"), chalk6.dim(`${sdkCommands} Claude Code commands and skills; type / to browse`)]);
  rows.push(...SHORTCUTS.map(([key, desc]) => [chalk6.bold(key), chalk6.dim(desc)]));
  return table("Slash Commands", ["Command", "Description"], rows, columns);
}
var SHORTCUTS = [
  ["@path", "Mention a file; Tab or arrows pick from the menu"],
  ["!command", "Run a shell command; Claude sees its output with your next message"],
  ["Ctrl+V", "Attach the image on the clipboard, e.g. a screenshot"],
  ["Tab / \u2192 on empty prompt", "Take the dim suggested next prompt"],
  ["Shift+Tab", "Cycle permission mode: ask, accept edits, plan"],
  ["Enter while Claude works", "Send a message Claude reads at its next step"],
  ["Esc / Ctrl+C", "Interrupt Claude while a turn runs"],
  ["Esc Esc on empty prompt", "Rewind to an earlier prompt (/rewind)"],
  ["Ctrl+R", "Search prompt history"],
  ["\u2193 then Enter", "Background shells and subagents; x stops one"],
  ["Option+Enter, Ctrl+J, \\+Enter", "New line in the prompt"]
];

// src/tasks.ts
import { closeSync, openSync, readSync, statSync as statSync3 } from "node:fs";
var STATUS = { completed: "completed", failed: "failed", killed: "stopped", stopped: "stopped" };
function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1e3));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
}
function taskLabel(list) {
  const type = list.every((t) => t.type === list[0]?.type) ? list[0]?.type : "";
  const word = type === "local_bash" ? "shell" : type === "local_agent" ? "background agent" : "background task";
  return `${list.length} ${word}${list.length === 1 ? "" : "s"}`;
}
function tailFile(path, lines = 10) {
  try {
    const size = statSync3(path).size;
    const length = Math.min(size, 16384);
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
var Tasks = class {
  all = /* @__PURE__ */ new Map();
  live = /* @__PURE__ */ new Set();
  // background_tasks_changed: the CLI's own list of what runs in the background
  seen = /* @__PURE__ */ new Set();
  // every task that was ever listed there
  calls = /* @__PURE__ */ new Map();
  task(id) {
    let t = this.all.get(id);
    if (!t) {
      t = { id, type: "", description: "", summary: "", subagentType: "", prompt: "", command: "", outputFile: "", model: "", toolUseId: "", parentTaskId: "", backgrounded: false, quiet: false, status: "running", startedAt: Date.now(), endedAt: 0, tokens: 0, toolUses: 0, steps: [], inFlight: /* @__PURE__ */ new Map(), messages: [] };
      this.all.set(id, t);
    }
    return t;
  }
  /** Live background tasks, oldest first. */
  get background() {
    return [...this.live].map((id) => this.all.get(id)).filter((t) => !t.quiet);
  }
  /** Background subagents that have ended this session; Claude Code's Earlier list leaves out shells, and agents still waiting. */
  get earlier() {
    return [...this.seen].filter((id) => !this.live.has(id)).map((id) => this.all.get(id)).filter((t) => !t.quiet && t.type === "local_agent" && !this.waitingOn(t));
  }
  /** Subagents whose turn has ended while their own background work runs: the CLI wakes them when it lands. */
  get held() {
    return [...this.all.values()].filter((t) => !this.live.has(t.id) && this.waitingOn(t));
  }
  /** Why a held subagent waits, as Claude Code words it ("waiting on 1 shell, 2 subagents"), and since when; null when it is not held. */
  waitingOn(agent) {
    if (agent.type !== "local_agent" || agent.status === "running") return null;
    const mine = [...this.all.values()].filter((t) => t.parentTaskId === agent.id && (this.live.has(t.id) || this.waitingOn(t)));
    const shells = mine.filter((t) => t.type === "local_bash");
    const agents = mine.filter((t) => t.type === "local_agent");
    if (!mine.length) return null;
    const parts = [shells.length ? taskLabel(shells) : "", agents.length ? `${agents.length} subagent${agents.length === 1 ? "" : "s"}` : ""];
    return { label: `waiting on ${parts.filter(Boolean).join(", ")}`, since: Math.min(...mine.map((t) => t.startedAt)) };
  }
  get(id) {
    return this.all.get(id);
  }
  /** The CLI process ended: its tasks went with it. */
  reset() {
    this.live.clear();
  }
  /** Feeds one SDK message; returns the transcript line for a background task that just ended, or null. */
  /** Claude Code's idle subagent: still running, but every call it waits on is a subagent of its own. */
  idle(t) {
    return t.status === "running" && t.inFlight.size > 0 && [...t.inFlight.values()].every((c) => c.name === "Agent");
  }
  handle(msg) {
    const m = msg;
    const parent = m.parent_tool_use_id ? [...this.all.values()].find((t) => t.toolUseId === m.parent_tool_use_id) : void 0;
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
  system(m) {
    if (m.subtype === "background_tasks_changed") {
      this.live = new Set((m.tasks ?? []).map((e) => e.task_id));
      for (const e of m.tasks ?? []) {
        const t2 = this.task(e.task_id);
        t2.type ||= e.task_type ?? "";
        t2.description ||= e.description ?? "";
        t2.subagentType ||= e.subagent_type ?? "";
        t2.parentTaskId ||= e.parent_task_id ?? "";
        t2.quiet = Boolean(e.ambient);
        t2.backgrounded = true;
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
        startedAt: Date.now()
      });
    } else if (m.subtype === "task_progress") {
      if (m.summary) t.summary = m.summary;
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
      if (!t.backgrounded || t.parentTaskId || m.owned_by_subagent || t.quiet || m.skip_transcript || this.waitingOn(t)) return null;
      const verb = t.status === "completed" ? "finished" : t.status;
      if (t.type === "local_agent") return `Agent "${t.description}" ${verb} \xB7 ${duration(m.usage?.duration_ms ?? t.endedAt - t.startedAt)}`;
      return t.status !== "stopped" && m.summary ? m.summary : `Background command "${t.description}" ${verb}`;
    }
    return null;
  }
};

// src/ui/Dialogs.tsx
import { Box as Box3, Text as Text3, useAnimation as useAnimation2, useInput as useInput2 } from "ink";
import { useState as useState2 } from "react";

// src/ui/ItemView.tsx
import chalk7 from "chalk";
import { Box, Text, useAnimation, useWindowSize } from "ink";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
var SEARCH = /* @__PURE__ */ new Set(["find", "grep", "rg", "ag", "ack", "locate", "which", "whereis"]);
var READ = /* @__PURE__ */ new Set(["cat", "head", "tail", "less", "more", "wc", "stat", "file", "strings", "jq", "awk", "cut", "sort", "uniq", "tr"]);
var LIST = /* @__PURE__ */ new Set(["ls", "tree", "du"]);
var NOOP = /* @__PURE__ */ new Set(["echo", "printf", "true", "false", ":"]);
function collapsedAs(call) {
  if (call.name === "Read") return "read";
  if (call.name === "Grep" || call.name === "Glob") return "search";
  if (call.name !== "Bash") return null;
  const command = String(call.args.command ?? "");
  if (/>(?!>?\s*\/dev\/null)/.test(command.replace(/\d*>&\d/g, "")) || /\bfind\b.*\s-(exec|execdir|ok|okdir|delete|fprint\w*|fls)\b/.test(command)) return "shell";
  const words = command.split(/\|\||&&|[|;\n]/).map((part) => part.trim().split(/\s+/)[0] ?? "").filter((word) => word && !NOOP.has(word));
  if (!words.length || words.some((w) => !SEARCH.has(w) && !READ.has(w) && !LIST.has(w))) return "shell";
  return words.some((w) => SEARCH.has(w)) ? "search" : words.some((w) => READ.has(w)) ? "read" : "list";
}
function groupSummary(calls, running) {
  const count = { search: 0, read: 0, list: 0, shell: 0 };
  const files = /* @__PURE__ */ new Set();
  for (const { call } of calls) {
    if (call.name === "Read") files.add(String(call.args.file_path ?? ""));
    else count[collapsedAs(call) ?? "shell"]++;
  }
  count.read += files.size;
  const parts = [
    [count.search, running ? "searching for" : "searched for", "pattern", "patterns"],
    [count.read, running ? "reading" : "read", "file", "files"],
    [count.list, running ? "listing" : "listed", "directory", "directories"],
    [count.shell, running ? "running" : "ran", "shell command", "shell commands"]
  ];
  const text2 = parts.filter(([n2]) => n2).map(([n2, verb, one, many]) => `${verb} ${n2} ${n2 === 1 ? one : many}`).join(", ");
  return text2.charAt(0).toUpperCase() + text2.slice(1);
}
function ToolGroupView({ group }) {
  const running = group.calls.filter((e) => e.status === "running");
  const call = running.at(-1)?.call;
  const { frame } = useAnimation({ interval: 500, isActive: Boolean(call) });
  const failed = group.calls.filter((e) => e.status === "error").length;
  const elapsed = call ? Date.now() - Math.max(...running.map((e) => e.startedAt ?? Date.now())) : 0;
  const time = elapsed >= 2e3 ? duration(elapsed) : "";
  const described = call?.name === "Bash" ? String(call.args.description ?? "") : "";
  return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", marginTop: 1, children: [
    /* @__PURE__ */ jsxs(Box, { children: [
      /* @__PURE__ */ jsx(Box, { width: 2, flexShrink: 0, children: call ? /* @__PURE__ */ jsx(Text, { color: frame % 2 ? theme.secondary : void 0, children: "\u23FA" }) : null }),
      /* @__PURE__ */ jsxs(Text, { color: call ? void 0 : theme.secondary, wrap: "truncate-end", children: [
        described || groupSummary(group.calls, Boolean(call)).split(/(\d+)/).map((part, i) => i % 2 ? /* @__PURE__ */ jsx(Text, { bold: true, children: part }, i) : part),
        !call && failed ? /* @__PURE__ */ jsx(Text, { color: theme.error, children: ` \xB7 ${failed} failed` }) : null,
        time ? /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: ` \xB7 ${time}` }) : null,
        call && !described ? "\u2026" : ""
      ] })
    ] }),
    call ? /* @__PURE__ */ jsx(Hanging, { dim: true, children: `${call.name === "Bash" ? `$ ${toolPreview(call.args)}` : toolPreview(call.args)}${time ? ` (${time})` : ""}` }) : null
  ] });
}
function shownName(call) {
  if (call.name !== "Edit") return call.name;
  return call.args.old_string === "" ? "Create" : "Update";
}
function ToolLine({ call, dot }) {
  return /* @__PURE__ */ jsxs(Box, { children: [
    /* @__PURE__ */ jsx(Box, { width: 2, flexShrink: 0, children: dot }),
    /* @__PURE__ */ jsxs(Text, { wrap: "truncate-end", children: [
      /* @__PURE__ */ jsx(Text, { bold: true, children: shownName(call) }),
      /* @__PURE__ */ jsxs(Text, { color: theme.secondary, children: [
        "(",
        toolPreview(call.args),
        ")"
      ] })
    ] })
  ] });
}
function Hanging({ children, color, dim }) {
  return /* @__PURE__ */ jsxs(Box, { children: [
    /* @__PURE__ */ jsx(Box, { width: 5, flexShrink: 0, children: /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: "  \u23BF  " }) }),
    /* @__PURE__ */ jsx(Text, { color, dimColor: dim, wrap: "wrap", children })
  ] });
}
function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}
function Lines({ count }) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx(Text, { bold: true, children: count }),
    count === 1 ? " line" : " lines"
  ] });
}
function Written({ path, content }) {
  const { columns } = useWindowSize();
  const { rows, total, hidden, hiddenChars } = previewRows(path, content, columns - 12);
  const kb = hiddenChars >= 1e3 ? ` (~${Math.max(1, Math.round(hiddenChars / 1e3))} KB)` : "";
  return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", children: [
    /* @__PURE__ */ jsxs(Hanging, { children: [
      "Wrote ",
      /* @__PURE__ */ jsx(Lines, { count: total }),
      " to ",
      /* @__PURE__ */ jsx(Text, { bold: true, children: shownPath(path) })
    ] }),
    rows.map((row, i) => /* @__PURE__ */ jsx(Box, { paddingLeft: 5, children: /* @__PURE__ */ jsx(Text, { wrap: "truncate-end", children: row }) }, i)),
    hidden > 0 ? /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: `     \u2026 +${plural(hidden, "line")}${kb}` }) : null
  ] });
}
function Patched({ hunks, language }) {
  const { columns } = useWindowSize();
  const { lines, added, removed } = diffRows(hunks, columns - 12, language);
  return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", children: [
    /* @__PURE__ */ jsxs(Hanging, { children: [
      added ? /* @__PURE__ */ jsxs(Fragment, { children: [
        "Added ",
        /* @__PURE__ */ jsx(Lines, { count: added })
      ] }) : null,
      added && removed ? ", " : "",
      removed ? /* @__PURE__ */ jsxs(Fragment, { children: [
        added ? "removed " : "Removed ",
        /* @__PURE__ */ jsx(Lines, { count: removed })
      ] }) : null
    ] }),
    lines.map((line, i) => /* @__PURE__ */ jsx(Box, { paddingLeft: line === HUNK_BREAK ? 0 : 5, children: /* @__PURE__ */ jsx(Text, { wrap: "truncate-end", children: line }) }, i))
  ] });
}
function ResultLines({ entry }) {
  const { call, result } = entry;
  if (!result) return null;
  const path = String(call.args.file_path ?? "");
  const patch = Array.isArray(result.meta?.structuredPatch) ? result.meta.structuredPatch : void 0;
  if (!result.isError && call.name === "Write" && (result.meta?.type === "create" || !patch)) return /* @__PURE__ */ jsx(Written, { path, content: String(call.args.content ?? "") });
  if (!result.isError && (call.name === "Write" || call.name === "Edit") && (patch || "old_string" in call.args)) {
    const after = String(call.args.new_string ?? "");
    const language = codeLanguage(path, String(result.meta?.originalFile ?? call.args.content ?? ""));
    return /* @__PURE__ */ jsx(Patched, { hunks: patch ?? patchOf(String(call.args.old_string ?? ""), after, lineOf(path, after)), language });
  }
  const lines = resultPreview(call.name, result.text, result.isError);
  return /* @__PURE__ */ jsx(Hanging, { color: result.isError ? theme.error : void 0, dim: !result.isError, children: lines.join("\n") });
}
function SubSummary({ entry }) {
  if (!entry.subs.length || entry.status === "running") return null;
  return /* @__PURE__ */ jsx(Hanging, { dim: true, children: `${plural(entry.subs.length, "tool use")} by the subagent` });
}
function ToolEntryView({ entry }) {
  const color = entry.status === "error" || entry.status === "stopped" ? theme.error : theme.success;
  return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", marginTop: 1, children: [
    /* @__PURE__ */ jsx(ToolLine, { call: entry.call, dot: /* @__PURE__ */ jsx(Text, { color, children: "\u23FA" }) }),
    /* @__PURE__ */ jsx(SubSummary, { entry }),
    /* @__PURE__ */ jsx(ResultLines, { entry })
  ] });
}
function Banner({ item }) {
  const [, modeLabel] = MODE_LABELS[item.mode] ?? [void 0, item.mode];
  const rows = [
    ["Model", item.model],
    ["Agent", item.agent],
    ["Permission", modeLabel],
    ["Workspace", item.cwd],
    ["Balance", BILLING_URL]
  ];
  return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", borderStyle: "round", borderColor: theme.claude, paddingX: 1, children: [
    /* @__PURE__ */ jsxs(Text, { children: [
      /* @__PURE__ */ jsx(Text, { color: theme.claude, children: "\u273B " }),
      /* @__PURE__ */ jsx(Text, { bold: true, children: "cagent" }),
      /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: " \xB7 Claude Agent SDK" })
    ] }),
    /* @__PURE__ */ jsx(Text, { children: " " }),
    rows.map(([label, value]) => /* @__PURE__ */ jsxs(Text, { children: [
      /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: `${label}:`.padEnd(12) }),
      value
    ] }, label)),
    /* @__PURE__ */ jsx(Text, { children: " " }),
    /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: "/help for help \xB7 / commands \xB7 @ files \xB7 ! shell \xB7 shift+tab mode \xB7 esc interrupts" })
  ] });
}
function agentTranscript(task, showThinking) {
  const entries2 = task.prompt ? [{ kind: "user", text: task.prompt }] : [];
  const calls = /* @__PURE__ */ new Map();
  const builder = new TranscriptBuilder(
    {
      commit(item) {
        if (item.kind === "tool") {
          const entry = { kind: "toolEntry", call: item, subs: [], status: "running", startedAt: task.inFlight.get(item.id)?.at };
          calls.set(item.id, entry);
          entries2.push(entry);
        } else if (item.kind === "result" && item.toolUseId && calls.has(item.toolUseId)) {
          Object.assign(calls.get(item.toolUseId), { result: item, status: item.isError ? "error" : "done" });
        } else entries2.push(item);
      },
      live() {
      }
    },
    showThinking
  );
  for (const m of task.messages) builder.handle({ ...m, parent_tool_use_id: null });
  builder.endBlocks();
  if (task.status !== "running") {
    for (const e of calls.values()) if (e.status === "running") e.status = "stopped";
  }
  const grouped = [];
  for (const e of entries2) {
    const last = grouped.at(-1);
    if (e.kind !== "toolEntry" || !collapsedAs(e.call)) grouped.push(e);
    else if (last?.kind === "toolGroup") last.calls.push(e);
    else grouped.push({ kind: "toolGroup", calls: [e] });
  }
  const running = (e) => e.kind === "toolEntry" && e.status === "running" || e.kind === "toolGroup" && e.calls.some((c) => c.status === "running");
  let cut = grouped.findIndex(running);
  if (cut < 0 && task.status === "running" && grouped.at(-1)?.kind === "toolGroup") cut = grouped.length - 1;
  return cut < 0 ? { done: grouped, open: [] } : { done: grouped.slice(0, cut), open: grouped.slice(cut) };
}
function ItemView({ item, width }) {
  switch (item.kind) {
    case "banner":
      return /* @__PURE__ */ jsx(Banner, { item });
    case "user":
      return /* @__PURE__ */ jsx(Box, { marginTop: 1, children: /* @__PURE__ */ jsxs(Text, { color: theme.secondary, backgroundColor: theme.userBg, children: [
        "> ",
        item.text
      ] }) });
    case "assistant":
      return /* @__PURE__ */ jsxs(Box, { marginTop: 1, children: [
        /* @__PURE__ */ jsx(Box, { width: 2, flexShrink: 0, children: /* @__PURE__ */ jsx(Text, { children: "\u23FA" }) }),
        /* @__PURE__ */ jsx(Text, { children: markdown(item.text, Math.max(20, width - 2)) })
      ] });
    case "thinking":
      return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", marginTop: 1, children: [
        /* @__PURE__ */ jsx(Text, { color: theme.secondary, italic: true, children: "\u273B Thinking\u2026" }),
        /* @__PURE__ */ jsx(Box, { paddingLeft: 2, children: /* @__PURE__ */ jsx(Text, { color: theme.secondary, italic: true, children: item.text }) })
      ] });
    case "toolEntry":
      return /* @__PURE__ */ jsx(ToolEntryView, { entry: item });
    case "toolGroup":
      return /* @__PURE__ */ jsx(ToolGroupView, { group: item });
    case "tool":
      return /* @__PURE__ */ jsx(Box, { marginTop: 1, children: /* @__PURE__ */ jsx(ToolLine, { call: item, dot: /* @__PURE__ */ jsx(Text, { color: theme.success, children: "\u23FA" }) }) });
    case "result":
      return /* @__PURE__ */ jsx(Hanging, { dim: !item.isError, color: item.isError ? theme.error : void 0, children: (item.showName && item.name ? `${item.name}: ` : "") + resultPreview(item.name, item.text, item.isError).join("\n") });
    case "note":
      return /* @__PURE__ */ jsx(Text, { color: item.color, children: item.text });
    case "error":
      return /* @__PURE__ */ jsx(Text, { children: panel([chalk7.bold.red(item.message), ...item.hint ? ["", `${chalk7.cyan("Tip:")} ${item.hint}`] : []], { title: chalk7.bold.red(`\u2716 ${item.title}`), color: "red" }) });
    case "ansi":
      return /* @__PURE__ */ jsx(Text, { children: item.render(width) });
    case "shell":
      return /* @__PURE__ */ jsxs(Box, { flexDirection: "column", marginTop: 1, children: [
        /* @__PURE__ */ jsxs(Text, { children: [
          /* @__PURE__ */ jsx(Text, { color: theme.bash, children: "! " }),
          /* @__PURE__ */ jsx(Text, { color: theme.secondary, children: item.command })
        ] }),
        /* @__PURE__ */ jsx(Hanging, { color: item.code === 0 ? void 0 : theme.error, dim: item.code === 0, children: item.output || "(no output)" })
      ] });
  }
}

// src/ui/Select.tsx
import { Box as Box2, Text as Text2, useInput } from "ink";
import { useState } from "react";
import { jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
function Select({
  options,
  initial = 0,
  onPick,
  onCancel,
  visible = 10,
  color = theme.permission
}) {
  const [index, setIndex] = useState(Math.min(Math.max(0, initial), options.length - 1));
  useInput((input, key) => {
    if (key.upArrow || key.ctrl && input === "p") setIndex((i) => (i - 1 + options.length) % options.length);
    else if (key.downArrow || key.ctrl && input === "n" || key.tab && !key.shift) setIndex((i) => (i + 1) % options.length);
    else if (key.return) onPick(options[index].value);
    else if (key.escape || key.ctrl && input === "c") onCancel?.();
    else if (/^[1-9]$/.test(input) && Number(input) <= options.length) onPick(options[Number(input) - 1].value);
  });
  const start = Math.min(Math.max(0, index - Math.floor(visible / 2)), Math.max(0, options.length - visible));
  const shown = options.slice(start, start + visible);
  return /* @__PURE__ */ jsxs2(Box2, { flexDirection: "column", children: [
    start > 0 && /* @__PURE__ */ jsx2(Text2, { color: theme.secondary, children: "  \u2191 more" }),
    shown.map((option, i) => {
      const n2 = start + i;
      const active = n2 === index;
      return /* @__PURE__ */ jsxs2(Text2, { wrap: "truncate-end", children: [
        /* @__PURE__ */ jsx2(Text2, { color: active ? color : void 0, children: active ? "\u276F " : "  " }),
        /* @__PURE__ */ jsx2(Text2, { color: active ? color : theme.secondary, children: `${n2 + 1}. ` }),
        /* @__PURE__ */ jsx2(Text2, { color: active ? color : void 0, children: option.label }),
        option.hint ? /* @__PURE__ */ jsx2(Text2, { color: theme.secondary, children: `  ${option.hint}` }) : null
      ] }, n2);
    }),
    start + visible < options.length && /* @__PURE__ */ jsx2(Text2, { color: theme.secondary, children: "  \u2193 more" })
  ] });
}

// src/ui/Dialogs.tsx
import { Fragment as Fragment2, jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
var TITLES = {
  Bash: "Bash command",
  Edit: "Edit file",
  Write: "Create file",
  Read: "Read file",
  WebFetch: "Fetch",
  WebSearch: "Web search",
  NotebookEdit: "Edit notebook"
};
function Details({ name, input }) {
  if (name === "Bash" && input.command) {
    return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", paddingLeft: 2, children: [
      /* @__PURE__ */ jsx3(Text3, { children: String(input.command) }),
      input.description ? /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: String(input.description) }) : null
    ] });
  }
  if (name === "Edit" && input.file_path) {
    const before = String(input.old_string ?? "");
    const { lines } = editDiff(before, String(input.new_string ?? ""), 20, lineOf(String(input.file_path), before), void 0, codeLanguage(String(input.file_path)));
    return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", paddingLeft: 2, children: [
      /* @__PURE__ */ jsx3(Text3, { bold: true, children: String(input.file_path) }),
      lines.map((line, i) => /* @__PURE__ */ jsx3(Text3, { wrap: "truncate-end", children: line }, i))
    ] });
  }
  if (name === "Write" && input.file_path) {
    const lines = String(input.content ?? "").split("\n");
    return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", paddingLeft: 2, children: [
      /* @__PURE__ */ jsx3(Text3, { bold: true, children: String(input.file_path) }),
      lines.slice(0, 12).map((line, i) => /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, wrap: "truncate-end", children: line }, i)),
      lines.length > 12 ? /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: `\u2026 +${lines.length - 12} lines` }) : null
    ] });
  }
  const detail = input.file_path ?? input.pattern ?? input.url ?? input.query;
  return /* @__PURE__ */ jsx3(Box3, { paddingLeft: 2, children: /* @__PURE__ */ jsx3(Text3, { wrap: "truncate-end", children: detail ? String(detail) : JSON.stringify(input).slice(0, 300) }) });
}
function PermissionDialog({ request, onAnswer }) {
  const name = request.toolName;
  const options = [
    { value: "y", label: "Yes" },
    { value: "a", label: `Yes, and don't ask again for ${name} this session` },
    { value: "d", label: "No" },
    { value: "c", label: "No, and tell Claude what to do differently (esc)" }
  ];
  return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", borderStyle: "round", borderColor: theme.permission, paddingX: 1, marginTop: 1, children: [
    /* @__PURE__ */ jsx3(Text3, { bold: true, color: theme.permission, children: TITLES[name] ?? name }),
    /* @__PURE__ */ jsxs3(Box3, { marginY: 1, flexDirection: "column", children: [
      /* @__PURE__ */ jsx3(Details, { name, input: request.input }),
      request.reason && request.reason !== "Action requires confirmation" ? /* @__PURE__ */ jsx3(Box3, { paddingLeft: 2, children: /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: request.reason }) }) : null
    ] }),
    /* @__PURE__ */ jsx3(Text3, { children: "Do you want to proceed?" }),
    /* @__PURE__ */ jsx3(Select, { options, onPick: onAnswer, onCancel: () => onAnswer("c") })
  ] });
}
function PickerDialog({
  title,
  options,
  initial,
  onPick
}) {
  return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", borderStyle: "round", borderColor: theme.permission, paddingX: 1, marginTop: 1, children: [
    /* @__PURE__ */ jsx3(Text3, { bold: true, color: theme.permission, children: title }),
    /* @__PURE__ */ jsx3(Box3, { marginTop: 1, children: /* @__PURE__ */ jsx3(Select, { options, initial, onPick, onCancel: () => onPick(null) }) }),
    /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: "enter to pick \xB7 esc to cancel" })
  ] });
}
var isAgent = (t) => t.type === "local_agent";
var runtime = (t) => duration((t.endedAt || Date.now()) - t.startedAt);
var taskName = (t) => isAgent(t) ? t.description : t.command || t.description;
function TasksDialog({ tasks, onStop, onForeground, onClose }) {
  useAnimation2({ interval: 1e3 });
  const shells = tasks.background.filter((t) => !isAgent(t));
  const agents = tasks.background.filter(isAgent);
  const rows = [...shells, ...agents];
  const earlier = tasks.earlier;
  const [expanded, setExpanded] = useState2(false);
  const picks = [...rows, "earlier", ...expanded ? earlier : []];
  const [index, setIndex] = useState2(0);
  const [open, setOpen] = useState2(rows.length === 1 ? rows[0].id : null);
  const at2 = Math.min(index, picks.length - 1);
  const pick = picks[at2];
  const shown = open ? tasks.get(open) : void 0;
  useInput2((input, key) => {
    if (key.escape) return onClose();
    if (shown) {
      if (key.leftArrow) setOpen(null);
      else if (input === "x" && shown.status === "running") onStop(shown.id);
      else if (input === "f" && isAgent(shown)) onForeground(shown.id);
      else if (key.return || input === " ") onClose();
      return;
    }
    if (key.upArrow) setIndex(Math.max(0, at2 - 1));
    else if (key.downArrow) setIndex(Math.min(picks.length - 1, at2 + 1));
    else if (pick === "earlier") {
      if (!key.return || !earlier.length) return;
      setExpanded(!expanded);
      if (!expanded) setIndex(at2 + 1);
    } else if (pick && input === "x" && pick.status === "running") onStop(pick.id);
    else if (pick && key.return) {
      if (earlier.includes(pick)) onForeground(pick.id);
      else setOpen(pick.id);
    }
  });
  const hint = (text2) => /* @__PURE__ */ jsx3(Text3, { italic: true, color: theme.secondary, children: text2 });
  if (shown) {
    const stop = shown.status === "running" ? " \xB7 x to stop" : "";
    const parent = shown.parentTaskId ? tasks.get(shown.parentTaskId) : void 0;
    return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", paddingX: 2, marginTop: 1, children: [
      /* @__PURE__ */ jsx3(Text3, { bold: true, color: theme.permission, children: taskName(shown) }),
      isAgent(shown) ? /* @__PURE__ */ jsxs3(Fragment2, { children: [
        /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: [shown.subagentType, runtime(shown), `${shortCount(shown.tokens)} tokens`, plural(shown.toolUses, "tool"), shown.model].filter(Boolean).join(" \xB7 ") }),
        /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", marginTop: 1, children: [
          /* @__PURE__ */ jsx3(Text3, { bold: true, children: "Progress" }),
          shown.steps.length ? shown.steps.slice(-8).map((step, i, list) => /* @__PURE__ */ jsx3(Text3, { wrap: "truncate-end", color: i === list.length - 1 ? void 0 : theme.secondary, children: `${i === list.length - 1 ? "\u203A" : " "} ${step}` }, i)) : /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: "No tool uses yet" })
        ] }),
        /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", marginTop: 1, children: [
          /* @__PURE__ */ jsx3(Text3, { bold: true, children: "Prompt" }),
          /* @__PURE__ */ jsx3(Text3, { wrap: "truncate-end", children: shown.prompt.split("\n").slice(0, 6).join("\n") })
        ] })
      ] }) : /* @__PURE__ */ jsxs3(Fragment2, { children: [
        /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: "shell" }),
        /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", marginTop: 1, children: [
          /* @__PURE__ */ jsx3(Text3, { children: `Status:    ${shown.status}` }),
          /* @__PURE__ */ jsx3(Text3, { children: `Runtime:   ${runtime(shown)}` }),
          /* @__PURE__ */ jsx3(Text3, { wrap: "truncate-end", children: `Command:   ${shown.command || shown.description}` }),
          parent ? /* @__PURE__ */ jsx3(Text3, { children: `Subagent:  ${parent.subagentType || parent.description} subagent` }) : null
        ] }),
        /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", marginTop: 1, children: [
          /* @__PURE__ */ jsx3(Text3, { bold: true, children: "Output" }),
          /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: shown.outputFile && tailFile(shown.outputFile) || "No output yet" })
        ] })
      ] }),
      hint(`\u2190 to go back${stop}${isAgent(shown) ? " \xB7 f to foreground" : ""} \xB7 Enter/Space to close \xB7 Esc to close`)
    ] });
  }
  const nameWidth = Math.min(40, Math.max(0, ...[...rows, ...expanded ? earlier : []].map((t) => taskName(t).length)));
  const fit = (name) => (name.length > nameWidth ? name.slice(0, nameWidth - 1) + "\u2026" : name).padEnd(nameWidth);
  const marker = (picked) => /* @__PURE__ */ jsx3(Text3, { color: theme.permission, children: picked ? "\u276F " : "  " });
  const row = (t) => {
    const picked = t === pick;
    const parent = t.parentTaskId ? tasks.get(t.parentTaskId) : void 0;
    const extra = isAgent(t) ? t.model : parent ? `${parent.subagentType || parent.description} subagent` : "";
    const name = taskName(t);
    return /* @__PURE__ */ jsxs3(Text3, { wrap: "truncate-end", children: [
      marker(picked),
      /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: "\u23FA " }),
      /* @__PURE__ */ jsx3(Text3, { color: picked ? theme.permission : void 0, children: fit(name) }),
      /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: `   ${[t.status, extra].filter(Boolean).join(" \xB7 ")}` })
    ] }, t.id);
  };
  const ago = (time) => `${duration(Date.now() - time)} ago`;
  const ended = (t) => {
    const picked = t === pick;
    const when = [t.subagentType, t.status === "completed" ? "" : t.status, `started ${ago(t.startedAt)}`, `last active ${ago(t.endedAt || t.startedAt)}`];
    return /* @__PURE__ */ jsxs3(Text3, { wrap: "truncate-end", children: [
      marker(picked),
      /* @__PURE__ */ jsx3(Text3, { color: picked ? theme.permission : void 0, children: `  ${fit(taskName(t))}` }),
      /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: `   ${when.filter(Boolean).join(" \xB7 ")}` })
    ] }, t.id);
  };
  const actions = pick === "earlier" ? earlier.length ? ` \xB7 Enter to ${expanded ? "collapse" : "expand"}` : "" : `${pick?.status === "running" ? " \xB7 x to stop" : ""} \xB7 Enter to view`;
  return /* @__PURE__ */ jsxs3(Box3, { flexDirection: "column", paddingX: 2, marginTop: 1, children: [
    /* @__PURE__ */ jsx3(Text3, { bold: true, color: theme.permission, children: "Background" }),
    /* @__PURE__ */ jsx3(Text3, { color: theme.secondary, children: taskLabel(rows) }),
    shells.length && agents.length ? /* @__PURE__ */ jsx3(Text3, { bold: true, children: "  Shells" }) : null,
    shells.map(row),
    shells.length && agents.length ? /* @__PURE__ */ jsx3(Text3, { bold: true, children: "  Background agents" }) : null,
    agents.map(row),
    /* @__PURE__ */ jsxs3(Text3, { bold: expanded, children: [
      marker(pick === "earlier"),
      `${expanded ? "" : "  "}Earlier in this session (${earlier.length})`
    ] }),
    expanded ? earlier.map(ended) : null,
    hint(`\u2191/\u2193 to navigate${actions} \xB7 Esc to close`)
  ] });
}

// src/ui/editor.ts
var empty = { text: "", cursor: 0 };
var at = (text2, cursor = text2.length) => ({ text: text2, cursor });
function insert(b, s) {
  return { text: b.text.slice(0, b.cursor) + s + b.text.slice(b.cursor), cursor: b.cursor + s.length };
}
function backspace(b) {
  if (!b.cursor) return b;
  const step = charBefore(b.text, b.cursor).length;
  return { text: b.text.slice(0, b.cursor - step) + b.text.slice(b.cursor), cursor: b.cursor - step };
}
function del(b) {
  if (b.cursor >= b.text.length) return b;
  const step = charAfter(b.text, b.cursor).length;
  return { text: b.text.slice(0, b.cursor) + b.text.slice(b.cursor + step), cursor: b.cursor };
}
var charBefore = (text2, i) => Array.from(text2.slice(Math.max(0, i - 2), i)).pop() ?? "";
var charAfter = (text2, i) => Array.from(text2.slice(i, i + 2))[0] ?? "";
var left = (b) => ({ ...b, cursor: b.cursor - charBefore(b.text, b.cursor).length });
var right = (b) => ({ ...b, cursor: b.cursor + charAfter(b.text, b.cursor).length });
var lineStart = (b) => ({ ...b, cursor: b.text.lastIndexOf("\n", b.cursor - 1) + 1 });
function lineEnd(b) {
  const end = b.text.indexOf("\n", b.cursor);
  return { ...b, cursor: end === -1 ? b.text.length : end };
}
function wordLeft(b) {
  let i = b.cursor;
  while (i > 0 && /\s/.test(b.text[i - 1])) i--;
  while (i > 0 && !/\s/.test(b.text[i - 1])) i--;
  return { ...b, cursor: i };
}
function wordRight(b) {
  let i = b.cursor;
  while (i < b.text.length && /\s/.test(b.text[i])) i++;
  while (i < b.text.length && !/\s/.test(b.text[i])) i++;
  return { ...b, cursor: i };
}
function deleteWordBefore(b) {
  const to = wordLeft(b).cursor;
  return { text: b.text.slice(0, to) + b.text.slice(b.cursor), cursor: to };
}
function killToLineStart(b) {
  const start = lineStart(b).cursor;
  const from = start === b.cursor && start > 0 ? start - 1 : start;
  return { text: b.text.slice(0, from) + b.text.slice(b.cursor), cursor: from };
}
function killToLineEnd(b) {
  const end = lineEnd(b).cursor;
  const to = end === b.cursor && end < b.text.length ? end + 1 : end;
  return { text: b.text.slice(0, b.cursor) + b.text.slice(to), cursor: b.cursor };
}
function position(b) {
  const before = b.text.slice(0, b.cursor).split("\n");
  return { row: before.length - 1, col: before[before.length - 1].length, rows: b.text.split("\n").length };
}
function vertical(b, delta) {
  const lines = b.text.split("\n");
  const { row, col } = position(b);
  const target = row + delta;
  if (target < 0 || target >= lines.length) return null;
  let offset = 0;
  for (let i = 0; i < target; i++) offset += lines[i].length + 1;
  return { ...b, cursor: offset + Math.min(col, lines[target].length) };
}
function replaceBefore(b, start, value) {
  return { text: b.text.slice(0, start) + value + b.text.slice(b.cursor), cursor: start + value.length };
}

// src/ui/PromptInput.tsx
import { Box as Box4, Text as Text4, useInput as useInput3, usePaste } from "ink";
import { useMemo, useRef, useState as useState3 } from "react";
import { Fragment as Fragment3, jsx as jsx4, jsxs as jsxs4 } from "react/jsx-runtime";
var ESC_ESC_MS = 800;
function PromptInput(props) {
  const { buffer, setBuffer, isActive } = props;
  const [menuIndex, setMenuIndex] = useState3(0);
  const [menuClosedFor, setMenuClosedFor] = useState3(null);
  const [search, setSearch] = useState3(null);
  const historyPos = useRef(null);
  const draft = useRef("");
  const lastEsc = useRef(0);
  const before = buffer.text.slice(0, buffer.cursor);
  const completions = useMemo(
    () => menuClosedFor === buffer.text || search ? [] : complete(before, props.source),
    [before, buffer.text, menuClosedFor, search, props.source]
  );
  const index = Math.min(menuIndex, Math.max(0, completions.length - 1));
  const edit = (next) => {
    if (next.text !== buffer.text) {
      setMenuIndex(0);
      setMenuClosedFor(null);
      historyPos.current = null;
    }
    setBuffer(next);
  };
  const accept = (c, trailing) => replaceBefore(buffer, c.start, c.value + trailing);
  const match = search ? findInHistory(props.history, search.query, search.skip) : void 0;
  const browse = (delta) => {
    const { history } = props;
    if (!history.length) return false;
    if (historyPos.current === null) {
      if (delta === 1) return false;
      draft.current = buffer.text;
      historyPos.current = history.length;
    }
    const next = historyPos.current + delta;
    if (next < 0) return true;
    if (next >= history.length) {
      historyPos.current = null;
      setBuffer(at(draft.current));
      return true;
    }
    historyPos.current = next;
    setBuffer(at(history[next]));
    return true;
  };
  usePaste(
    (text2) => {
      if (search) setSearch({ query: search.query + text2.replace(/\s+/g, " "), skip: 0 });
      else edit(insert(buffer, text2.replace(/\r\n?/g, "\n")));
    },
    { isActive }
  );
  useInput3(
    (input, key) => {
      if (search) {
        if (key.escape || key.ctrl && (input === "g" || input === "c")) setSearch(null);
        else if (key.ctrl && input === "r") setSearch({ ...search, skip: search.skip + 1 });
        else if (key.backspace) setSearch({ query: search.query.slice(0, -1), skip: 0 });
        else if (key.return) {
          setSearch(null);
          if (match !== void 0) props.onSubmit(match);
        } else if (key.tab || key.rightArrow || key.leftArrow) {
          setSearch(null);
          if (match !== void 0) setBuffer(at(match));
        } else if (input && !key.ctrl && !key.meta) setSearch({ query: search.query + input, skip: 0 });
        return;
      }
      const menu = completions.length > 0;
      const now = Date.now();
      if (key.escape) {
        if (menu) return setMenuClosedFor(buffer.text);
        if (props.onInterrupt()) return;
        const double = now - lastEsc.current < ESC_ESC_MS;
        lastEsc.current = double ? 0 : now;
        if (double) {
          if (buffer.text) edit(empty);
          else props.onRewind();
        }
        return;
      }
      lastEsc.current = 0;
      if (key.ctrl && input === "c") {
        if (buffer.text) return edit(empty);
        return props.onCtrlC();
      }
      if (key.ctrl && input === "d") {
        if (!buffer.text) return props.onExit();
        return edit(del(buffer));
      }
      if (key.tab && key.shift) return props.onCycleMode();
      if (key.ctrl && input === "r") return setSearch({ query: "", skip: 0 });
      if (key.ctrl && input === "v") {
        const placeholder = props.onPasteImage();
        if (placeholder) edit(insert(buffer, placeholder));
        else process.stdout.write("\x07");
        return;
      }
      if (menu && (key.upArrow || key.ctrl && input === "p")) return setMenuIndex((index - 1 + completions.length) % completions.length);
      if (menu && (key.downArrow || key.ctrl && input === "n")) return setMenuIndex((index + 1) % completions.length);
      if (key.tab) {
        if (menu) {
          const c = completions[index];
          const slash = c.start === 0 && buffer.text.startsWith("/");
          return edit(accept(c, slash || !c.value.endsWith("/") ? " " : ""));
        }
        if (!buffer.text && props.suggestion) edit(at(props.suggestion));
        return;
      }
      if (input === "\n" || key.return && (key.meta || key.shift)) return edit(insert(buffer, "\n"));
      if (key.return) {
        if (menu) {
          const c = completions[index];
          if (!(c.start === 0 || buffer.text.startsWith("/"))) return edit(accept(c, c.value.endsWith("/") ? "" : " "));
          return props.onSubmit(accept(c, "").text);
        }
        if (before.endsWith("\\")) return edit(insert(backspace(buffer), "\n"));
        return props.onSubmit(buffer.text);
      }
      if (key.upArrow) {
        const up = vertical(buffer, -1);
        if (up) return setBuffer(up);
        if (!browse(-1)) setBuffer({ ...buffer, cursor: 0 });
        return;
      }
      if (key.downArrow) {
        const down = vertical(buffer, 1);
        if (down) return setBuffer(down);
        if (!browse(1) && !props.onDownPastEnd?.()) setBuffer({ ...buffer, cursor: buffer.text.length });
        return;
      }
      if (key.rightArrow) {
        if (!buffer.text && props.suggestion) return edit(at(props.suggestion));
        return setBuffer(key.meta || key.ctrl ? wordRight(buffer) : right(buffer));
      }
      if (key.leftArrow) return setBuffer(key.meta || key.ctrl ? wordLeft(buffer) : left(buffer));
      if (key.home || key.ctrl && input === "a") return setBuffer(lineStart(buffer));
      if (key.end || key.ctrl && input === "e") return setBuffer(lineEnd(buffer));
      if (key.ctrl && input === "b") return setBuffer(left(buffer));
      if (key.ctrl && input === "f") return setBuffer(right(buffer));
      if (key.meta && input === "b") return setBuffer(wordLeft(buffer));
      if (key.meta && input === "f") return setBuffer(wordRight(buffer));
      if (key.backspace) return edit(key.meta || key.ctrl ? deleteWordBefore(buffer) : backspace(buffer));
      if (key.delete) return edit(del(buffer));
      if (key.ctrl && input === "w") return edit(deleteWordBefore(buffer));
      if (key.ctrl && input === "u") return edit(killToLineStart(buffer));
      if (key.ctrl && input === "k") return edit(killToLineEnd(buffer));
      if (key.ctrl || key.meta || !input) return;
      if (input === "?" && !buffer.text) return props.onToggleShortcuts(true);
      props.onToggleShortcuts(false);
      if (input.endsWith("\r")) return props.onSubmit(insert(buffer, input.slice(0, -1).replace(/\r\n?/g, "\n")).text);
      edit(insert(buffer, input.replace(/\r\n?/g, "\n")));
    },
    { isActive }
  );
  const bash = buffer.text.startsWith("!");
  const color = bash ? theme.bash : theme.subtle;
  return /* @__PURE__ */ jsxs4(Box4, { flexDirection: "column", children: [
    /* @__PURE__ */ jsx4(Box4, { borderStyle: "round", borderColor: color, flexDirection: "column", paddingX: 1, width: props.width, children: search ? /* @__PURE__ */ jsxs4(Text4, { children: [
      /* @__PURE__ */ jsx4(Text4, { color: theme.secondary, children: `search history: ${search.query}` }),
      /* @__PURE__ */ jsx4(Text4, { inverse: true, children: " " }),
      match !== void 0 ? /* @__PURE__ */ jsx4(Text4, { color: theme.secondary, children: `  ${oneLine2(match)}` }) : search.query ? /* @__PURE__ */ jsx4(Text4, { color: theme.error, children: "  no match" }) : null
    ] }) : /* @__PURE__ */ jsx4(Lines2, { buffer, prompt: bash ? "!" : ">", promptColor: bash ? theme.bash : void 0, placeholder: props.placeholder, isActive }) }),
    completions.length > 0 && /* @__PURE__ */ jsx4(Menu, { items: completions, index, rows: props.menuRows ?? 8 })
  ] });
}
var oneLine2 = (text2) => text2.split(/\s+/).join(" ");
function findInHistory(history, query2, skip) {
  if (!query2) return void 0;
  let left2 = skip;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].toLowerCase().includes(query2.toLowerCase()) && left2-- === 0) return history[i];
  }
  return void 0;
}
function Lines2({ buffer, prompt, promptColor, placeholder, isActive }) {
  const lead = (row2) => /* @__PURE__ */ jsx4(Text4, { color: promptColor, dimColor: !promptColor && !isActive, children: row2 === 0 ? `${prompt} ` : "  " });
  if (!buffer.text) {
    return /* @__PURE__ */ jsxs4(Box4, { children: [
      lead(0),
      /* @__PURE__ */ jsxs4(Text4, { children: [
        isActive ? /* @__PURE__ */ jsx4(Text4, { inverse: true, children: placeholder[0] ?? " " }) : /* @__PURE__ */ jsx4(Text4, { color: theme.secondary, children: placeholder[0] ?? "" }),
        /* @__PURE__ */ jsx4(Text4, { color: theme.secondary, children: placeholder.slice(1) })
      ] })
    ] });
  }
  const { row, col } = position(buffer);
  return /* @__PURE__ */ jsx4(Fragment3, { children: buffer.text.split("\n").map((line, i) => /* @__PURE__ */ jsxs4(Box4, { children: [
    lead(i),
    i === row && isActive ? /* @__PURE__ */ jsxs4(Text4, { children: [
      line.slice(0, col),
      /* @__PURE__ */ jsx4(Text4, { inverse: true, children: Array.from(line.slice(col))[0] ?? " " }),
      line.slice(col + (Array.from(line.slice(col))[0]?.length ?? 0))
    ] }) : /* @__PURE__ */ jsx4(Text4, { children: line || " " })
  ] }, i)) });
}
function Menu({ items, index, rows }) {
  const start = Math.min(Math.max(0, index - Math.floor(rows / 2)), Math.max(0, items.length - rows));
  const shown = items.slice(start, start + rows);
  const width = Math.min(32, Math.max(...shown.map((c) => c.label.length)) + 2);
  return /* @__PURE__ */ jsx4(Box4, { flexDirection: "column", paddingX: 2, children: shown.map((c, i) => {
    const active = start + i === index;
    return /* @__PURE__ */ jsxs4(Text4, { wrap: "truncate-end", children: [
      /* @__PURE__ */ jsx4(Text4, { color: active ? theme.permission : void 0, bold: active, children: c.label.length > width - 2 ? c.label.slice(0, width - 3) + "\u2026" : c.label.padEnd(width) }),
      /* @__PURE__ */ jsx4(Text4, { color: active ? theme.permission : theme.secondary, children: c.meta })
    ] }, c.value + i);
  }) });
}

// src/ui/Spinner.tsx
import { Box as Box5, Text as Text5, useAnimation as useAnimation3 } from "ink";
import { useMemo as useMemo2 } from "react";
import { jsx as jsx5, jsxs as jsxs5 } from "react/jsx-runtime";
var GLYPHS = ["\xB7", "\u2722", "\u2733", "\u2736", "\u273B", "\u273D"];
var FRAMES = [...GLYPHS, ...[...GLYPHS].reverse()];
var VERBS = [
  "Thinking",
  "Working",
  "Pondering",
  "Brewing",
  "Tinkering",
  "Crafting",
  "Mulling",
  "Noodling",
  "Percolating",
  "Cooking",
  "Weaving",
  "Computing",
  "Untangling",
  "Hatching",
  "Conjuring",
  "Whittling"
];
function Spinner({ startedAt, tokens, hint }) {
  const { frame } = useAnimation3({ interval: 120 });
  const verb = useMemo2(() => VERBS[Math.floor(Math.random() * VERBS.length)], [startedAt]);
  const seconds = Math.floor((Date.now() - startedAt) / 1e3);
  const band = frame % (verb.length + 6);
  return /* @__PURE__ */ jsxs5(Box5, { marginTop: 1, children: [
    /* @__PURE__ */ jsxs5(Text5, { color: theme.claude, children: [
      FRAMES[frame % FRAMES.length],
      " "
    ] }),
    /* @__PURE__ */ jsx5(Text5, { children: [...`${verb}\u2026`].map((ch, i) => /* @__PURE__ */ jsx5(Text5, { color: Math.abs(i - band) <= 1 ? theme.shimmer : theme.claude, children: ch }, i)) }),
    /* @__PURE__ */ jsxs5(Text5, { color: theme.secondary, children: [
      ` (${seconds}s`,
      tokens > 0 ? ` \xB7 \u2193 ${shortCount(tokens)} tokens` : "",
      hint ? ` \xB7 ${hint})` : ")"
    ] })
  ] });
}

// src/ui/App.tsx
import { Fragment as Fragment4, jsx as jsx6, jsxs as jsxs6 } from "react/jsx-runtime";
function askBridge() {
  let handler = null;
  return {
    ask: ((request) => handler ? handler(request) : Promise.resolve("d")),
    set(next) {
      handler = next;
    }
  };
}
var REWIND_LIST = 20;
var RESUME_LIST = 20;
var CTRL_C_EXIT_MS = 2e3;
function App({ session, bridge, interactive, once, showThinking, onExit }) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize2();
  const width = Math.max(20, columns);
  const banner = { kind: "banner", model: resolveModelName(session.model), agent: session.agentName, mode: session.permissionMode, cwd: session.cwd };
  const [items, setItems] = useState4(once ? [] : [banner]);
  const [staticKey, setStaticKey] = useState4(0);
  const { stdout } = useStdout();
  const reprint = () => {
    stdout.write("\x1B[2J\x1B[3J\x1B[H");
    setStaticKey((k) => k + 1);
  };
  const resized = useRef2(false);
  useEffect(() => {
    if (!resized.current) return void (resized.current = true);
    const timer = setTimeout(reprint, 100);
    return () => clearTimeout(timer);
  }, [columns]);
  useEffect(() => onThemeChange(reprint), []);
  const [title, setTitle] = useState4("cagent");
  const refreshTitle = () => {
    const id = session.activeSessionId ?? session.resume;
    if (id) void sessionTitle(id, session.cwd).then((t) => t && setTitle(t));
  };
  useEffect(() => {
    stdout.write("\x1B[22;0t");
    return () => void stdout.write("\x1B[23;0t");
  }, []);
  useEffect(() => void stdout.write(`\x1B]0;\u2733 ${title.replace(/[\x00-\x1f\x7f-\x9f]/g, "").slice(0, 80)}\x07`), [title]);
  const pending = useRef2([]);
  const openGroup = useRef2(null);
  const [, redraw] = useReducer((n2) => n2 + 1, 0);
  const [live, setLive] = useState4({ text: "", thinking: "" });
  const [busy, setBusy] = useState4(false);
  const [turnStart, setTurnStart] = useState4(Date.now());
  const [interrupting, setInterrupting] = useState4(false);
  const [status, setStatus] = useState4(once ? null : "Connecting\u2026");
  const [dialog, setDialog] = useState4(null);
  const [buffer, setBuffer] = useState4(empty);
  const [shortcuts, setShortcuts] = useState4(false);
  const tasks = useMemo3(() => new Tasks(), []);
  const [tasksFocus, setTasksFocus] = useState4(false);
  const [viewing, setViewing] = useState4(null);
  const [suggestion, setSuggestion] = useState4("");
  const [mode, setMode] = useState4(session.permissionMode);
  const [model, setModel] = useState4(session.model);
  const [agent, setAgent] = useState4(session.agentName);
  const [branch, setBranch] = useState4(() => gitLocation(session.cwd));
  const [spent, setSpent] = useState4(() => keySpend(session));
  const [ctrlCAt, setCtrlCAt] = useState4(0);
  const [history, setHistory] = useState4(() => loadHistory(HISTORY_FILE));
  const [hadTurn, setHadTurn] = useState4(Boolean(session.resume));
  const [exiting, setExiting] = useState4(false);
  const leave = () => {
    setExiting(true);
    setTimeout(() => exit(), 0);
  };
  const [, tick] = useReducer((n2) => n2 + 1, 0);
  const pasted = useRef2([]);
  const interruptRef = useRef2(false);
  const example = useMemo3(() => EXAMPLE_PROMPTS[Math.floor(Math.random() * EXAMPLE_PROMPTS.length)], []);
  const modes = useMemo3(() => {
    const cycle = ["default", "acceptEdits", "plan"];
    if (!cycle.includes(session.permissionMode)) cycle.push(session.permissionMode);
    return cycle;
  }, []);
  const add = (...entries2) => setItems((list) => [...list, ...entries2]);
  const clearTranscript = () => {
    setItems([{ ...banner, model: resolveModelName(session.model), agent: session.agentName, mode: session.permissionMode }]);
    reprint();
  };
  const note = (text2, color) => add({ kind: "note", text: text2, color });
  const fail2 = (title2, error, hint) => add({ kind: "error", title: title2, message: error instanceof Error ? error.message : String(error), hint });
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
  const finishTool = (id, update) => {
    const index = pending.current.findIndex((e) => e.kind === "toolEntry" && e.call.id === id);
    if (index >= 0) {
      const [entry] = pending.current.splice(index, 1);
      add({ ...entry, ...update });
    } else {
      const grouped = pending.current.flatMap((e) => e.kind === "toolGroup" ? e.calls : []).find((e) => e.call.id === id);
      if (!grouped) return false;
      Object.assign(grouped, update);
      settle();
    }
    redraw();
    return true;
  };
  const stopPending = () => {
    closeGroup();
    const running = pending.current.flatMap((e) => e.kind === "toolGroup" ? e.calls.filter((c) => c.status === "running") : [e]);
    for (const entry of running) finishTool(entry.call.id, { status: "stopped" });
  };
  const sink = useMemo3(
    () => ({
      commit(item) {
        if (item.kind === "tool") {
          if (item.parentId) {
            const parent = pending.current.find((e) => e.kind === "toolEntry" && e.call.id === item.parentId);
            if (parent) parent.subs.push(item);
          } else {
            const entry = { kind: "toolEntry", call: item, subs: [], status: "running", startedAt: Date.now() };
            if (!collapsedAs(item)) {
              closeGroup();
              pending.current.push(entry);
            } else if (openGroup.current) openGroup.current.calls.push(entry);
            else pending.current.push(openGroup.current = { kind: "toolGroup", calls: [entry] });
          }
          return redraw();
        }
        if (item.kind === "result" && item.toolUseId) {
          if (item.parentId) return redraw();
          const stopped = item.isError && interruptRef.current;
          if (finishTool(item.toolUseId, stopped ? { status: "stopped" } : { result: item, status: item.isError ? "error" : "done" })) return;
        }
        closeGroup();
        add(item);
      },
      live: setLive
    }),
    []
  );
  const builder = useMemo3(() => new TranscriptBuilder(sink, showThinking ?? session.config.show_thinking), []);
  async function replay(id) {
    for (const msg of await sessionMessages(id, session.cwd).catch(() => [])) {
      const content = msg.type === "user" ? msg.message?.content : void 0;
      const text2 = content === void 0 ? null : typedText(content);
      if (text2 !== null) add({ kind: "user", text: text2 });
      else if (isCompactSummary(content)) note("\u273B Conversation compacted", theme.secondary);
      else builder.handle(msg);
    }
    builder.endBlocks();
    stopPending();
  }
  const showTurnEnd = (usage) => {
    stopPending();
    if (interruptRef.current) note("  \u23BF  Interrupted \xB7 What should Claude do instead?", theme.error);
    interruptRef.current = false;
    setInterrupting(false);
    add({ kind: "note", text: costLine(usage, once ? void 0 : session.sessionSpent), color: theme.secondary });
    const waiting = tasks.background.filter((t) => t.type === "local_agent" && !t.parentTaskId).length;
    if (waiting) note(`\u273B Waiting for ${plural(waiting, "background agent")} to finish`, theme.secondary);
    setSpent(keySpend(session));
    setBranch(gitLocation(session.cwd));
    setHadTurn(true);
    refreshTitle();
  };
  useEffect(() => {
    bridge.set(
      (request) => new Promise((resolve2) => {
        const done = (choice) => {
          request.signal.removeEventListener("abort", cancel);
          setDialog(null);
          resolve2(choice);
        };
        const cancel = () => done("c");
        request.signal.addEventListener("abort", cancel);
        setDialog({ kind: "permission", request, resolve: done });
      })
    );
    session.listener = {
      message: (msg) => {
        builder.handle(msg);
        const ended = tasks.handle(msg);
        if (ended) add({ kind: "note", text: `\u23FA ${ended}` });
        if (msg.type === "system" && /^(task_|background_tasks)/.test(msg.subtype) || msg.parent_tool_use_id) redraw();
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
        if (error) fail2("Connection Lost", error, "Your next message reconnects and carries on the conversation.");
        if (once) {
          onExit?.(void 0);
          leave();
        }
      }
    };
    (async () => {
      try {
        if (once) {
          await session.start();
          add({ kind: "user", text: once });
          session.send(once);
        } else {
          if (session.resume) await replay(session.resume);
          await session.start();
          setStatus(null);
          refreshTitle();
        }
      } catch (error) {
        setStatus(null);
        fail2("Connection Error", error, error instanceof MissingApiKeyError ? "Run 'cagent auth login' to save your Anthropic API key." : void 0);
        if (once) {
          onExit?.(void 0);
          leave();
        }
      }
    })();
    const timer = setInterval(tick, 6e4);
    return () => {
      clearInterval(timer);
      bridge.set(null);
    };
  }, []);
  const source = useMemo3(() => {
    let files;
    return {
      get sdkCommands() {
        return session.commands;
      },
      get models() {
        return session.models;
      },
      files: () => files ??= listFiles(session.cwd)
    };
  }, []);
  const pick = (title2, options, initial) => new Promise((resolve2) => {
    setDialog({
      kind: "picker",
      title: title2,
      options,
      initial,
      resolve: (value) => {
        setDialog(null);
        resolve2(value);
      }
    });
  });
  const withStatus = async (label, work) => {
    setStatus(label);
    try {
      return await work();
    } finally {
      setStatus(null);
    }
  };
  const quit = () => {
    session.close();
    onExit?.(void 0);
    leave();
  };
  async function rewind() {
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
      { value: "cancel", label: "Never mind" }
    ]);
    if (!what || what === "cancel") return;
    const picked = prompts[index];
    const files = what === "both" || what === "code";
    const conversation = what === "both" || what === "conversation";
    try {
      await withStatus("Rewinding\u2026", () => session.rewind(picked.uuid, picked.before, { files, conversation }));
    } catch (error) {
      return fail2("Rewind Failed", error);
    }
    const done = { both: "Code and conversation", conversation: "Conversation", code: "Code" }[what];
    note(`${chalk8.green(`\u2714 ${done} restored to just before:`)} ${labels[index]}`);
    if (files) note("Only edits made with Claude's file tools are undone; Bash changes stay.", theme.secondary);
    setSuggestion("");
    if (conversation) setBuffer(at(picked.text));
  }
  async function resume(id) {
    if (!id) {
      const current = session.activeSessionId ?? session.resume;
      const found = (await getSessions(session.cwd, RESUME_LIST + 1)).filter((s) => s.sessionId !== current).slice(0, RESUME_LIST);
      if (!found.length) return note("No earlier conversations in this folder.", theme.secondary);
      const picked = await pick("Resume which conversation?", found.map((s) => ({ value: s.sessionId, label: sessionLabel(s) })));
      if (!picked) return;
      id = picked;
    }
    try {
      await withStatus("Loading conversation\u2026", () => session.switchSession(id));
    } catch (error) {
      return fail2("Resume Failed", error);
    }
    setSuggestion("");
    setHadTurn(true);
    refreshTitle();
    clearTranscript();
    await replay(id);
  }
  async function command(cmd, arg) {
    switch (cmd) {
      case "/exit":
        quit();
        return true;
      case "/help": {
        const count = session.commands.length;
        add({ kind: "ansi", render: (columns2) => helpTable(count, columns2) });
        return true;
      }
      case "/credits":
        add({ kind: "ansi", render: creditDashboard(session.apiKey) });
        return true;
      case "/cost":
        note(`${chalk8.bold("Total spent so far:")} ${chalk8.bold.red(`$${getTotalSpent().toFixed(4)}`)}`);
        return true;
      case "/skills": {
        const skills = discoverAllSkills(session.cwd);
        add({ kind: "ansi", render: (columns2) => renderSkillsTable(skills, columns2) });
        return true;
      }
      case "/mcp": {
        const servers = discoverAllMcpServers(session.cwd);
        add({ kind: "ansi", render: (columns2) => renderMcpTable(servers, columns2) });
        return true;
      }
      case "/clear":
        clearTranscript();
        return true;
      case "/model":
        if (!arg) {
          note(`${chalk8.cyan("Current model:")} ${session.model}`);
          return true;
        }
        try {
          const next = resolveModelName(arg);
          await session.setModel(next);
          setModel(next);
          note(`${chalk8.cyan("Switched model to:")} ${next}`);
        } catch (error) {
          fail2("Model Switch Failed", error);
        }
        return true;
      case "/agent":
        if (!arg) {
          note(`${chalk8.cyan("Current agent:")} ${chalk8.bold(session.agentName)}`);
          return true;
        }
        if (!(arg in BUILTIN_AGENTS)) {
          note(`Unknown agent '${arg}'. Available: ${Object.keys(BUILTIN_AGENTS).join(", ")}`, "red");
          return true;
        }
        try {
          await withStatus("Switching agent\u2026", () => session.switchAgent(arg));
          setAgent(arg);
          note(`${chalk8.cyan("Switched active agent persona to:")} ${chalk8.bold(arg)}`);
        } catch (error) {
          fail2("Agent Switch Failed", error);
        }
        return true;
      case "/permission":
        if (!arg) {
          note(`${chalk8.cyan("Current permission mode:")} ${session.permissionMode}`);
          return true;
        }
        try {
          await session.setPermissionMode(arg);
          setMode(session.permissionMode);
          note(`${chalk8.cyan("Permission mode updated to:")} ${chalk8.bold(session.permissionMode)}`);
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
          note("\u2714 Live reasoning/thinking stream enabled.", "green");
        } else if (["off", "false", "no", "0", "disable"].includes(value)) {
          builder.showThinking = false;
          note("\u2714 Live reasoning/thinking stream hidden.", "yellow");
        } else if (value) {
          note("Invalid argument. Use: /thinking on or /thinking off", "red");
        } else {
          note(`${chalk8.cyan("Live thinking stream is currently:")} ${builder.showThinking ? chalk8.green("enabled") : chalk8.yellow("hidden")}`);
        }
        return true;
      }
    }
    return false;
  }
  async function submit(raw) {
    setBuffer(empty);
    setShortcuts(false);
    const text2 = raw.trim();
    const images = pasted.current.filter((_, i) => text2.includes(`[Image #${i + 1}]`));
    pasted.current = [];
    if (!text2) return;
    if (history[history.length - 1] !== raw) {
      appendHistory(HISTORY_FILE, raw);
      setHistory((h) => [...h, raw]);
    }
    if (text2.startsWith("!")) {
      const commandLine = text2.slice(1).trim();
      if (!commandLine) return;
      const done = await withStatus("Running\u2026", () => runShell(commandLine, session.cwd));
      add({ kind: "shell", command: commandLine, output: done.output, code: done.code });
      session.nextNote += done.note;
      return;
    }
    if (isSlashCommand(text2)) {
      const [first, ...rest] = text2.split(/\s+/);
      const cmd = ALIASES[first.toLowerCase()] ?? first.toLowerCase();
      if (cmd in COMMANDS) {
        add({ kind: "user", text: text2 });
        await command(cmd, rest.join(" ").trim());
        return;
      }
      if (!sdkCommandNames(session.commands).has(cmd.slice(1))) {
        note(`Unknown command '${cmd}'. Type /help for assistance.`, "red");
        return;
      }
    }
    add({ kind: "user", text: text2 });
    setSuggestion("");
    setHadTurn(true);
    try {
      if (!session.connected) await withStatus("Reconnecting\u2026", () => session.restart());
      session.send(text2, images);
    } catch (error) {
      fail2("Query Failed", error);
    }
  }
  const interrupt = () => {
    if (!busy) return false;
    if (!interruptRef.current) {
      interruptRef.current = true;
      setInterrupting(true);
      void session.interrupt();
    } else {
      interruptRef.current = false;
      setInterrupting(false);
      builder.endBlocks();
      stopPending();
      note("Query cancelled.", "yellow");
      void withStatus("Reconnecting\u2026", () => session.restart()).catch((error) => fail2("Reconnect Failed", error));
    }
    return true;
  };
  useInput4(
    (input, key) => {
      if (key.escape || key.ctrl && input === "c") {
        if (!interrupt() && key.ctrl) quit();
      }
    },
    { isActive: interactive && Boolean(once) && !dialog }
  );
  const placeholder = suggestion || (!hadTurn ? `Try "${example}"` : "");
  const liveRows = Math.max(4, rows - 9 - pending.current.length * 2);
  const background = tasks.background;
  const focused = tasksFocus && background.length > 0 && !dialog;
  const viewed = viewing ? tasks.get(viewing) : void 0;
  const agentView = useMemo3(
    () => viewed ? agentTranscript(viewed, showThinking ?? session.config.show_thinking) : null,
    [viewed, viewed?.messages.length, viewed?.status]
  );
  const view = (id) => {
    setDialog(null);
    setViewing(id);
    reprint();
  };
  useInput4(
    (_, key) => {
      if (key.leftArrow || key.escape) view(null);
      else if (key.downArrow && background.length) setTasksFocus(true);
    },
    { isActive: interactive && Boolean(viewed) && !dialog && !focused }
  );
  useInput4(
    (_, key) => {
      if (key.downArrow) return;
      setTasksFocus(false);
      if (key.return) setDialog({ kind: "tasks" });
    },
    { isActive: interactive && focused }
  );
  return /* @__PURE__ */ jsxs6(Fragment4, { children: [
    /* @__PURE__ */ jsx6(Static, { items: agentView?.done ?? items, children: (item, i) => /* @__PURE__ */ jsx6(Box6, { flexDirection: "column", width, children: /* @__PURE__ */ jsx6(ItemView, { item, width }) }, i) }, staticKey),
    agentView?.open.map(
      (entry, i) => entry.kind === "toolEntry" ? /* @__PURE__ */ jsx6(RunningTool, { entry }, entry.call.id) : /* @__PURE__ */ jsx6(ItemView, { item: entry, width }, i)
    ),
    agentView ? null : pending.current.map(
      (entry) => entry.kind === "toolGroup" ? /* @__PURE__ */ jsx6(ToolGroupView, { group: entry }, entry.calls[0].call.id) : /* @__PURE__ */ jsx6(RunningTool, { entry }, entry.call.id)
    ),
    agentView ? null : live.thinking ? /* @__PURE__ */ jsxs6(Box6, { flexDirection: "column", marginTop: 1, children: [
      /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, italic: true, children: "\u273B Thinking\u2026" }),
      /* @__PURE__ */ jsx6(Box6, { paddingLeft: 2, children: /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, italic: true, children: tail(live.thinking, width - 2, Math.min(6, liveRows)) }) })
    ] }) : null,
    !agentView && live.text ? /* @__PURE__ */ jsxs6(Box6, { marginTop: 1, children: [
      /* @__PURE__ */ jsx6(Box6, { width: 2, flexShrink: 0, children: /* @__PURE__ */ jsx6(Text6, { children: "\u23FA" }) }),
      /* @__PURE__ */ jsx6(Text6, { children: tail(markdown(live.text, width - 2), width - 2, liveRows) })
    ] }) : null,
    busy && !agentView && !dialog && !exiting ? /* @__PURE__ */ jsx6(Spinner, { startedAt: turnStart, tokens: Math.round(builder.streamedChars / 4), hint: interrupting ? "esc again to force" : "esc to interrupt" }) : null,
    viewed?.status === "running" && !dialog && !exiting ? /* @__PURE__ */ jsx6(Spinner, { startedAt: viewed.startedAt, tokens: viewed.tokens }) : null,
    status ? /* @__PURE__ */ jsx6(StatusLine, { text: status }) : null,
    dialog?.kind === "permission" ? /* @__PURE__ */ jsx6(PermissionDialog, { request: dialog.request, onAnswer: dialog.resolve }) : null,
    dialog?.kind === "picker" ? /* @__PURE__ */ jsx6(PickerDialog, { title: dialog.title, options: dialog.options, initial: dialog.initial, onPick: dialog.resolve }) : null,
    dialog?.kind === "tasks" ? /* @__PURE__ */ jsx6(
      TasksDialog,
      {
        tasks,
        onStop: (id) => void session.stopTask(id).catch((error) => note(`Failed to stop the task: ${error?.message ?? error}`, "red")),
        onForeground: view,
        onClose: () => setDialog(null)
      }
    ) : null,
    !once && !dialog && interactive && !exiting ? /* @__PURE__ */ jsxs6(Box6, { flexDirection: "column", marginTop: 1, children: [
      viewed ? (
        // Read-only: the SDK has no way to send a message to a subagent.
        /* @__PURE__ */ jsx6(Box6, { borderStyle: "round", borderColor: theme.subtle, paddingX: 1, width, children: /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, wrap: "truncate-end", children: `Viewing "${viewed.description}" \xB7 \u2190 to return to main` }) })
      ) : /* @__PURE__ */ jsx6(
        PromptInput,
        {
          buffer,
          setBuffer,
          placeholder,
          suggestion,
          history,
          source,
          isActive: !dialog && !focused,
          width,
          onDownPastEnd: () => {
            if (!background.length) return false;
            setTasksFocus(true);
            return true;
          },
          onSubmit: (text2) => void submit(text2),
          onCycleMode: () => {
            const next = modes[(modes.indexOf(session.permissionMode) + 1) % modes.length] ?? modes[0];
            setMode(next);
            session.setPermissionMode(next).catch((error) => note(`Failed to update permission mode: ${error?.message ?? error}`, "red"));
          },
          onRewind: () => void rewind(),
          onInterrupt: interrupt,
          onCtrlC: () => {
            if (interrupt()) return;
            if (Date.now() - ctrlCAt < CTRL_C_EXIT_MS) return quit();
            setCtrlCAt(Date.now());
            setTimeout(() => setCtrlCAt(0), CTRL_C_EXIT_MS);
          },
          onExit: quit,
          onPasteImage: () => {
            const png = clipboardImage();
            if (!png) return null;
            pasted.current.push(png.toString("base64"));
            return `[Image #${pasted.current.length}]`;
          },
          onToggleShortcuts: setShortcuts
        }
      ),
      shortcuts ? /* @__PURE__ */ jsx6(Shortcuts, {}) : /* @__PURE__ */ jsx6(
        Footer,
        {
          mode,
          model,
          agent,
          spent,
          cwd: session.cwd,
          count: background.length ? taskLabel(background) : "",
          focused,
          agents: [.../* @__PURE__ */ new Set([...background.filter((t) => t.type === "local_agent"), ...tasks.held, ...viewed ? [viewed] : []])],
          tasks,
          viewing,
          branch,
          limit: limitCountdown(session.rateLimit),
          hint: ctrlCAt ? "Press Ctrl-C again to exit" : "",
          width
        }
      )
    ] }) : null
  ] });
}
function RunningTool({ entry }) {
  const { frame } = useAnimation4({ interval: 500 });
  return /* @__PURE__ */ jsxs6(Box6, { flexDirection: "column", marginTop: 1, children: [
    /* @__PURE__ */ jsx6(ToolLine, { call: entry.call, dot: /* @__PURE__ */ jsx6(Text6, { color: frame % 2 ? theme.secondary : void 0, children: "\u23FA" }) }),
    entry.subs.slice(-3).map((sub) => /* @__PURE__ */ jsx6(Box6, { paddingLeft: 5, children: /* @__PURE__ */ jsx6(ToolLine, { call: sub, dot: /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: "\u23BF" }) }) }, sub.id)),
    entry.subs.length > 3 ? /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: `     +${entry.subs.length - 3} more tool uses` }) : null
  ] });
}
function StatusLine({ text: text2 }) {
  const { frame } = useAnimation4({ interval: 120 });
  return /* @__PURE__ */ jsxs6(Box6, { marginTop: 1, children: [
    /* @__PURE__ */ jsxs6(Text6, { color: theme.claude, children: [
      ["\xB7", "\u2722", "\u2733", "\u2736", "\u273B", "\u273D"][frame % 6],
      " "
    ] }),
    /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: text2 })
  ] });
}
var keySpend = (s) => spendOnKey(s.apiKey, s.activeSessionId ?? s.resume);
function Footer(p) {
  const [color, label] = MODE_LABELS[normalizePermissionMode(p.mode)] ?? [void 0, p.mode];
  const cwd = p.cwd === HOME || p.cwd.startsWith(HOME + "/") ? "~" + p.cwd.slice(HOME.length) : p.cwd;
  const parts = [
    [resolveModelName(p.model), "cyan"],
    [cwd, "blue"],
    [p.branch, "yellow"],
    [p.agent, "magenta"],
    [`key \u2026${p.spent.key.slice(-4)} \xB7 $${p.spent.session.toFixed(4)} \xB7 month $${p.spent.month.toFixed(2)}`, "green"],
    [p.limit, "gray"]
  ];
  const room = p.width - 4 - label.length;
  const extra = room >= 39 ? " (shift+tab to cycle) \xB7 ? for shortcuts" : room >= 21 ? " (shift+tab to cycle)" : "";
  return /* @__PURE__ */ jsxs6(Box6, { flexDirection: "column", paddingX: 2, width: p.width, children: [
    /* @__PURE__ */ jsx6(Text6, { wrap: "truncate-end", children: parts.filter(([text2]) => text2).map(([text2, c], i) => /* @__PURE__ */ jsxs6(Text6, { children: [
      i ? /* @__PURE__ */ jsx6(Text6, { dimColor: true, children: " | " }) : null,
      /* @__PURE__ */ jsx6(Text6, { color: c, dimColor: true, children: text2 })
    ] }, c)) }),
    p.hint ? /* @__PURE__ */ jsx6(Text6, { color: theme.warning, children: p.hint }) : /* @__PURE__ */ jsxs6(Text6, { wrap: "truncate-end", children: [
      /* @__PURE__ */ jsx6(Text6, { color: color ? theme[color] : theme.secondary, children: label }),
      p.count ? /* @__PURE__ */ jsxs6(Fragment4, { children: [
        /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: " \xB7 " }),
        /* @__PURE__ */ jsx6(Text6, { color: theme.background, inverse: p.focused, children: p.count }),
        /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: p.focused ? " \xB7 enter to view tasks" : " \xB7 \u2193 to manage" })
      ] }) : /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: extra })
    ] }),
    p.agents.length ? /* @__PURE__ */ jsx6(AgentRows, { agents: p.agents, tasks: p.tasks, viewing: p.viewing, width: p.width - 4 }) : null
  ] });
}
function AgentRows({ agents, tasks, viewing, width }) {
  useAnimation4({ interval: 1e3 });
  const clock = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return /* @__PURE__ */ jsxs6(Fragment4, { children: [
    /* @__PURE__ */ jsx6(Text6, { bold: !viewing, color: viewing ? theme.secondary : void 0, children: `${viewing ? "\u25EF" : "\u23FA"} main` }),
    agents.map((t) => {
      const waiting = tasks.waitingOn(t);
      const what = waiting ? `${waiting.label} \xB7 ${t.description} \xB7 since ${clock(waiting.since)}` : t.summary || t.description;
      return /* @__PURE__ */ jsxs6(Box6, { width, justifyContent: "space-between", children: [
        /* @__PURE__ */ jsx6(Text6, { bold: t.id === viewing, color: t.id === viewing ? void 0 : theme.secondary, wrap: "truncate-end", children: `${t.id === viewing ? "\u23FA" : "\u25EF"} ${t.subagentType || "agent"}  ${what}` }),
        waiting ? null : /* @__PURE__ */ jsx6(Box6, { flexShrink: 0, marginLeft: 2, children: /* @__PURE__ */ jsx6(Text6, { color: theme.secondary, children: tasks.idle(t) ? "waiting" : `${duration((t.status === "running" ? Date.now() : t.endedAt) - t.startedAt)}${t.tokens ? ` \xB7 \u2193 ${shortCount(t.tokens)} tokens` : ""}` }) })
      ] }, t.id);
    })
  ] });
}
function Shortcuts() {
  const half = Math.ceil(SHORTCUTS.length / 2);
  const column = (list) => /* @__PURE__ */ jsx6(Box6, { flexDirection: "column", marginRight: 4, children: list.map(([key, desc]) => /* @__PURE__ */ jsxs6(Text6, { color: theme.secondary, children: [
    /* @__PURE__ */ jsx6(Text6, { bold: true, children: key }),
    `  ${desc}`
  ] }, key)) });
  return /* @__PURE__ */ jsxs6(Box6, { paddingX: 2, flexWrap: "wrap", children: [
    column([["/", "commands"], ...SHORTCUTS.slice(0, half)]),
    column(SHORTCUTS.slice(half))
  ] });
}

// src/cli.tsx
import { jsx as jsx7 } from "react/jsx-runtime";
var OPTIONS = {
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
  version: { type: "boolean", short: "v" }
};
function parse(argv) {
  return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
}
var UsageError = class extends Error {
};
var HELP = `${chalk9.bold("cagent")} ${VERSION} \xB7 Claude Code-style coding agent that bills your Anthropic API key

${chalk9.bold("Usage")}
  cagent                          Interactive session
  cagent "prompt"                 Run one prompt and exit (also: cagent run "prompt")
  cagent -p "prompt"              Print only the final reply, for scripts
  git diff | cagent "review this" Pipe input in

${chalk9.bold("Options")}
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

${chalk9.bold("Commands")}
  auth login|status|logout        Save or check the API key
  credits (balance, usage)        Spend recorded by cagent
  config show|set-model|set-effort|set-agent|set-mode|sync-claude
  agents list|show <name>         Personas
  skills list|show <name>|sync    Skills found in ~/.claude, ~/.agents, ~/.gemini
  mcp list|show <name>            MCP servers found in your configs
  sessions list|resume <id>       Saved conversations in this folder
`;
var filterList = (value) => value ? value.split(",").map((s) => s.trim()).filter(Boolean) : null;
function sessionConfig(f) {
  if (f.effort && !EFFORTS.includes(f.effort)) throw new UsageError(`--effort: choose from ${EFFORTS.join(", ")}.`);
  const config = loadConfig();
  setTheme(themeName(config));
  if (f.effort) config.effort = f.effort;
  if (f["add-dir"]?.length) config.add_dirs = f["add-dir"];
  const allowed = [...f["allowed-tools"] ?? [], ...f.allowedTools ?? []];
  const disallowed = [...f["disallowed-tools"] ?? [], ...f.disallowedTools ?? []];
  if (allowed.length) config.allowed_tools = allowed;
  if (disallowed.length) config.disallowed_tools = disallowed;
  if (f["append-system-prompt"]) config.append_system_prompt = f["append-system-prompt"];
  return config;
}
async function askBackground(config) {
  if (themeName(config) === "auto") setTheme("auto", process.env.COLORFGBG, await terminalBackground());
}
function watchBackground(config) {
  return themeName(config) === "auto" ? watchTerminalTheme() : () => {
  };
}
function outputFormat(f) {
  const format = f["output-format"];
  if (format && !OUTPUT_FORMATS.includes(format)) throw new UsageError(`--output-format: choose from ${OUTPUT_FORMATS.join(", ")}.`);
  return format ?? (f.print ? "text" : null);
}
function printError(title, message, hint) {
  process.stderr.write(
    panel([chalk9.bold.red(message), ...hint ? ["", `${chalk9.cyan("Tip:")} ${hint}`] : []], { title: chalk9.bold.red(`\u2716 ${title}`), color: "red" }) + "\n"
  );
}
var AUTH_HINT = "Run 'cagent auth login' to save your Anthropic API key.";
async function resumeId(f) {
  if (f.resume || !f.continue) return f.resume ?? null;
  const [latest] = await getSessions(f.cwd ?? process.cwd(), 1);
  if (!latest) {
    printError("Nothing to Continue", "No earlier conversation in this folder.");
    process.exit(1);
  }
  return latest.sessionId;
}
function readStdin(stdin = process.stdin, waitMs = 3e3) {
  if (stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve2) => {
    let data = "";
    const done = (text2) => {
      clearTimeout(timer);
      stdin.off("data", onData).off("end", onEnd).off("error", onEnd);
      stdin.pause();
      resolve2(text2.trim());
    };
    const onData = (chunk) => {
      data += chunk;
      clearTimeout(timer);
    };
    const onEnd = () => done(data);
    const timer = setTimeout(() => {
      process.stderr.write(chalk9.dim(`No stdin data received in ${waitMs / 1e3}s, going on without it.
`));
      done("");
    }, waitMs);
    stdin.setEncoding("utf8");
    stdin.on("data", onData).on("end", onEnd).on("error", onEnd);
  });
}
function permissionMode(f) {
  return f["dangerously-skip-permissions"] ? "bypass" : f["permission-mode"] ?? f.mode ?? null;
}
var RESUME_FLAGS = ["model", "agent", "effort", "skills", "mcp", "add-dir", "allowed-tools", "allowedTools", "disallowed-tools", "disallowedTools", "append-system-prompt"];
var shellWord = (s) => /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`;
function resumeCommand(f, id, cwd) {
  const mode = permissionMode(f);
  const flags = RESUME_FLAGS.flatMap(
    (name) => [f[name] ?? []].flat().flatMap((v) => v.startsWith("-") ? [`--${name}=${v}`] : [`--${name}`, v])
    // '=' keeps a value like '-x' from reading as a flag
  );
  const words = ["cagent", "--resume", id, ...mode ? ["--mode", mode] : [], ...flags];
  return `cd ${shellWord(cwd)} && ${words.map(shellWord).join(" ")}`;
}
async function runRepl(f, resume) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printError("Needs a Terminal", "The interactive session needs a terminal.", 'Use cagent -p "prompt", or pipe a prompt in.');
    process.exit(1);
  }
  const bridge = askBridge();
  let session;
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
      ask: bridge.ask
    });
  } catch (error) {
    if (!(error instanceof MissingApiKeyError)) throw error;
    printError("Authentication Required", error.message, AUTH_HINT);
    process.exit(1);
  }
  await askBackground(session.config);
  const app = render(/* @__PURE__ */ jsx7(App, { session, bridge, interactive: true }), { exitOnCtrlC: false, kittyKeyboard: { mode: "auto" } });
  const unwatch = watchBackground(session.config);
  await app.waitUntilExit();
  unwatch();
  session.close();
  const id = session.activeSessionId ?? session.resume;
  if (id) process.stdout.write(`${chalk9.dim("Resume this session with:")} ${resumeCommand(f, id, session.cwd)}
`);
  process.exit(0);
}
async function runOnce(f, prompt, resume) {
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
    resume
  };
  try {
    if (!format && process.stdout.isTTY) {
      const interactive = Boolean(process.stdin.isTTY);
      const bridge = askBridge();
      const session = new AgentSession({ ...common, ask: interactive ? bridge.ask : null });
      await askBackground(config);
      let result2;
      const app = render(
        /* @__PURE__ */ jsx7(App, { session, bridge, interactive, once: prompt, showThinking: !f["no-thinking"], onExit: (r) => result2 = r }),
        { exitOnCtrlC: false, stdin: interactive ? process.stdin : void 0 }
      );
      const unwatch = interactive ? watchBackground(config) : () => {
      };
      await app.waitUntilExit();
      unwatch();
      process.exit(result2 && !result2.is_error ? 0 : 1);
    }
    const builder = format ? null : new TranscriptBuilder(
      {
        commit: (item) => process.stdout.write((item.kind === "assistant" ? item.text : renderToString(/* @__PURE__ */ jsx7(ItemView, { item, width: 100 }))) + "\n"),
        live: () => {
        }
      },
      !f["no-thinking"]
    );
    const result = await runSingleTurn({
      ...common,
      prompt,
      stream: !f["no-stream"],
      outputFormat: format,
      onMessage: (msg) => builder?.handle(msg),
      onUsage: (usage) => builder && process.stdout.write(chalk9.dim(costLine(usage)) + "\n")
    });
    process.exit(format && (!result || result.is_error) ? 1 : 0);
  } catch (error) {
    if (error instanceof MissingApiKeyError) printError("Authentication Required", error.message, AUTH_HINT);
    else printError("Execution Error", error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
function promptHidden(question) {
  return new Promise((resolve2) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) process.stdout.write(s);
    };
    rl.question(question, (answer2) => {
      rl.close();
      process.stdout.write("\n");
      resolve2(answer2);
    });
  });
}
var fail = (message) => {
  console.log(chalk9.red(message));
  process.exit(1);
};
async function subcommand(name, args, f) {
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
        console.log(chalk9.bold.cyan("Enter your Anthropic API Key (from platform.claude.com):"));
        const key = (f.key ?? f["api-key"] ?? await promptHidden("API Key: ")).trim();
        if (!key) fail("API key cannot be empty.");
        const config = loadConfig();
        config.anthropic_api_key = key;
        saveConfig(config);
        console.log(chalk9.bold.green("\u2714 Successfully saved Anthropic API Key!"));
        console.log(`Key configured: ${maskApiKey(key)}`);
        console.log("cagent queries now bill this key's Console org: Promotional credits first, then Credit balance.");
      } else if (action === "status") {
        const config = loadConfig();
        const source = process.env.ANTHROPIC_API_KEY ? "Environment (ANTHROPIC_API_KEY)" : config.anthropic_api_key ? `Config file (${CONFIG_FILE})` : "Not found";
        const key = getApiKey();
        console.log(table("Authentication Status", ["Setting", "Value"], [["API Key:", key ? maskApiKey(key) : chalk9.red("Not configured")], ["Key Source:", source], ["Isolated Config Dir:", config.claude_home]]));
      } else if (action === "print-key") {
        const key = getSavedApiKey();
        if (key) process.stdout.write(`${key}
`);
        else {
          process.stderr.write("no saved key\n");
          process.exitCode = 1;
        }
      } else if (action === "logout") {
        const config = loadConfig();
        config.anthropic_api_key = null;
        saveConfig(config);
        console.log(chalk9.yellow("\u2714 Cleared saved API key from configuration."));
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
            ["Reuse Claude CLI Config:", `${config.reuse_claude_cli_config} ${chalk9.dim(`(${config.claude_settings_path})`)}`],
            ["Claude Home:", config.claude_home]
          ])
        );
        return true;
      }
      if (action === "set-model" && target) {
        config.default_model = resolveModelName(args.slice(1).join(" "));
        saveConfig(config);
        console.log(chalk9.green(`\u2714 Updated default model to '${config.default_model}'.`));
      } else if (action === "set-effort" && target) {
        const effort = target.toLowerCase().trim();
        if (!EFFORTS.includes(effort)) fail(`Invalid effort level. Choose from: ${EFFORTS.join(", ")}`);
        config.effort = effort;
        saveConfig(config);
        console.log(chalk9.green(`\u2714 Updated thinking reasoning effort to '${effort}'.`));
      } else if (action === "sync-claude") {
        const detected = detectClaudeCliDefaults();
        config.default_model = detected.model;
        config.effort = detected.effort;
        saveConfig(config);
        console.log(chalk9.bold.green(`\u2714 Successfully synced from ${CLAUDE_CLI_SETTINGS}:`));
        console.log(` - Default Model: ${chalk9.bold.cyan(detected.model)}`);
        console.log(` - Reasoning Effort: ${chalk9.bold.magenta(detected.effort)}`);
      } else if (action === "set-agent" && target) {
        config.default_agent = target;
        saveConfig(config);
        console.log(chalk9.green(`\u2714 Updated default agent persona to '${target}'.`));
      } else if (action === "set-mode" && target) {
        if (!["acceptEdits", "ask", "bypass"].includes(target)) fail("Invalid mode. Must be 'acceptEdits', 'ask', or 'bypass'.");
        config.permission_mode = target;
        saveConfig(config);
        console.log(chalk9.green(`\u2714 Updated default permission mode to '${target}'.`));
      } else throw new UsageError("cagent config show|set-model <m>|set-effort <e>|set-agent <a>|set-mode <m>|sync-claude");
      return true;
    }
    case "agents":
      if (action === "list" || !action) {
        const rows = Object.entries(BUILTIN_AGENTS).map(([n2, s]) => [chalk9.bold.cyan(n2), chalk9.green((s.tools ?? []).join(", ")), s.description]);
        for (const [n2, s] of Object.entries(loadCustomAgents(cwd))) rows.push([chalk9.bold.cyan(`${n2} (custom)`), chalk9.green((s.tools ?? []).join(", ")), s.description ?? ""]);
        console.log(table("Available Agent Profiles", ["Agent", "Tools", "Description"], rows));
      } else if (action === "show" && target) {
        const spec = getAgentSpec(target, cwd) ?? fail(`Agent '${target}' not found.`);
        console.log(`${chalk9.bold.cyan("Agent:")} ${target}`);
        console.log(`${chalk9.bold("Description:")} ${spec.description ?? ""}`);
        console.log(`${chalk9.bold.green("Tools:")} ${(spec.tools ?? []).join(", ")}`);
        console.log(`
${chalk9.bold.magenta("System Persona Prompt:")}
${spec.prompt ?? ""}`);
      } else throw new UsageError("cagent agents list|show <name>");
      return true;
    case "skills":
      if (action === "list" || !action) console.log(renderSkillsTable(discoverAllSkills(cwd)));
      else if (action === "sync") {
        const config = loadConfig();
        const linked = syncSkillsToClaudeHome(config.claude_home);
        console.log(chalk9.bold.green(`\u2714 Successfully synced ${linked.length} skills into ${config.claude_home}/skills`));
      } else if (action === "show" && target) {
        const info = discoverAllSkills(cwd)[target] ?? fail(`Skill '${target}' not found.`);
        const path = `${info.path}/SKILL.md`;
        console.log(`${chalk9.bold.cyan("Skill:")} ${target} ${chalk9.dim(`(${path})`)}
`);
        console.log(readFileSync8(path, "utf8"));
      } else throw new UsageError("cagent skills list|show <name>|sync");
      return true;
    case "mcp":
      if (action === "list" || !action) console.log(renderMcpTable(discoverAllMcpServers(cwd)));
      else if (action === "show" && target) {
        const server = discoverAllMcpServers(cwd)[target] ?? fail(`MCP server '${target}' not found.`);
        console.log(`${chalk9.bold.cyan("MCP Server:")} ${target}`);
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
async function main(argv = process.argv.slice(2)) {
  loadDotEnv();
  let parsed;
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
    if (first && first !== "run" && await subcommand(first, rest, f)) return;
    const words = first === "run" ? rest : positionals;
    const piped = await readStdin();
    let prompt = words.join(" ");
    if (piped) prompt = prompt ? `${prompt}

[Piped Input]:
${piped}` : piped;
    const resume = await resumeId(f);
    if (prompt) return await runOnce(f, prompt, resume);
    if (outputFormat(f)) {
      printError("Nothing to Print", '-p needs a prompt: cagent -p "\u2026", or pipe one in.');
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
export {
  main,
  readStdin,
  resumeCommand
};
