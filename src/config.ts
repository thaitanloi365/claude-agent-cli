/** Configuration: paths, the saved config file (same JSON as the Python cagent), model aliases and the API key. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** $HOME first: Bun's os.homedir() ignores a HOME changed at runtime, which the tests rely on. */
export const HOME = process.env.HOME || homedir();
export const CONFIG_DIR = join(HOME, ".claude-agent-cli");
export const CONFIG_FILE = join(CONFIG_DIR, "config.json");
export const CLAUDE_HOME = join(CONFIG_DIR, "claude_home");
export const HISTORY_FILE = join(CONFIG_DIR, "history");
export const CLAUDE_CLI_SETTINGS = join(HOME, ".claude", "settings.json");
/** Claude Code's own global config, where its /theme is saved (not CLAUDE_CONFIG_DIR: cagent points that at its own home). */
export const CLAUDE_CLI_CONFIG = join(HOME, ".claude.json");

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export const MODEL_ALIASES: Record<string, string> = {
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
  "haiku 4.5": "claude-haiku-4-5-20251001",
};

export function resolveModelName(model: string): string {
  return MODEL_ALIASES[model.toLowerCase().trim()] ?? model.trim();
}

export function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** Default model and effort from ~/.claude/settings.json, as Claude Code itself would pick them. */
export function detectClaudeCliDefaults(path = CLAUDE_CLI_SETTINGS): { model: string; effort: string } {
  let model = "claude-opus-5-5";
  let effort = "xhigh";
  const data = readJson(path);
  if (data && typeof data === "object") {
    const settings = data.modelSettings;
    if (settings && typeof settings === "object" && Object.keys(settings).length) {
      model = Object.keys(settings)[0]!;
      effort = settings[model]?.effortLevel || effort;
    }
    effort = data.effortLevel || effort;
    model = data.model || model;
  }
  return { model, effort };
}

export type CagentConfig = {
  anthropic_api_key: string | null;
  default_model: string;
  fallback_model: string | null;
  default_agent: string;
  permission_mode: string;
  extended_thinking: boolean;
  thinking_budget_tokens: number | null;
  effort: string | null;
  show_thinking: boolean;
  stream: boolean;
  reuse_claude_cli_config: boolean;
  claude_settings_path: string | null;
  claude_home: string;
  max_budget_per_run_usd: number | null;
  theme: string | null; // Claude Code's theme names: dark, light, auto…; null follows Claude Code's own
  // One run's command-line flags; never saved.
  add_dirs?: string[];
  allowed_tools?: string[];
  disallowed_tools?: string[];
  append_system_prompt?: string | null;
};

const RUN_ONLY_KEYS = ["add_dirs", "allowed_tools", "disallowed_tools", "append_system_prompt"] as const;

export function defaultConfig(): CagentConfig {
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
    theme: null,
  };
}

export function ensureConfigDirs(): void {
  mkdirSync(CLAUDE_HOME, { recursive: true });
}

export function loadConfig(): CagentConfig {
  ensureConfigDirs();
  const data = readJson(CONFIG_FILE);
  return { ...defaultConfig(), ...(data && typeof data === "object" ? data : {}) };
}

export function saveConfig(config: CagentConfig): void {
  ensureConfigDirs();
  const saved: Record<string, unknown> = { ...config };
  for (const key of RUN_ONLY_KEYS) delete saved[key];
  writeFileSync(CONFIG_FILE, JSON.stringify(saved, null, 2));
}

/** On unless Claude Code's settings.json turns them off, as Claude Code itself does. */
export function promptSuggestionsEnabled(config: CagentConfig): boolean {
  const path = config.claude_settings_path;
  if (!config.reuse_claude_cli_config || !path || !existsSync(path)) return true;
  return readJson(path)?.promptSuggestionEnabled !== false;
}

/** The theme to draw in: cagent's `theme` setting, else Claude Code's own, else dark as in Claude Code. */
export function themeName(config: CagentConfig): string {
  return config.theme ?? (config.reuse_claude_cli_config ? readJson(CLAUDE_CLI_CONFIG)?.theme : undefined) ?? "dark";
}

/** --api-key, then ANTHROPIC_API_KEY (a project .env counts), then the saved config. */
export function getApiKey(explicit?: string | null): string | null {
  if (explicit?.trim()) return explicit.trim();
  if (process.env.ANTHROPIC_API_KEY?.trim()) return process.env.ANTHROPIC_API_KEY.trim();
  return getSavedApiKey();
}

/** The key saved in the config (`cagent auth login`, or AuraPod's API credits popover). */
export function getSavedApiKey(): string | null {
  return loadConfig().anthropic_api_key?.trim() || null;
}

/** True when a session bills to the saved key: no --api-key and no ANTHROPIC_API_KEY. Only those follow a change to it. */
export function usesSavedKey(explicit?: string | null): boolean {
  return !explicit?.trim() && !process.env.ANTHROPIC_API_KEY?.trim() && getSavedApiKey() !== null;
}

export function maskApiKey(key: string | null | undefined): string {
  if (!key) return "Not configured";
  if (key.length <= 12) return "****";
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}

/** Load ./.env as python-dotenv did; Bun already does this on its own. */
export function loadDotEnv(): void {
  try {
    if (existsSync(".env")) process.loadEnvFile(".env");
  } catch {
    // a malformed .env is ignored, as before
  }
}
