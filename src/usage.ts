/** Spend ledger (~/.claude-agent-cli/usage.json, same format as the Python cagent). */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import chalk from "chalk";
import { CONFIG_DIR, ensureConfigDirs, maskApiKey } from "./config.ts";
import { panel, shortDate, table } from "./render.ts";

export const USAGE_FILE = join(CONFIG_DIR, "usage.json");
// An API key can't read the real balance, so point at the Console instead.
export const BILLING_URL = "https://platform.claude.com/settings/billing";

export type QueryUsage = {
  timestamp: string;
  session_id: string | null;
  model: string;
  agent: string;
  prompt_preview: string;
  duration_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cost_usd: number;
  /** The key that paid, masked as maskApiKey shows it; records written before keys were noted have none. */
  key?: string;
};

/** Local time without a zone, as Python's datetime.now().isoformat() wrote it, so month filters match. */
export function localIso(date = new Date()): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, -1);
}

export function loadLedger(): QueryUsage[] {
  try {
    const data = JSON.parse(readFileSync(USAGE_FILE, "utf8"));
    return Array.isArray(data?.records) ? data.records : [];
  } catch {
    return [];
  }
}

function saveLedger(records: QueryUsage[]): void {
  ensureConfigDirs();
  writeFileSync(USAGE_FILE, JSON.stringify({ records }, null, 2));
}

export function preview(prompt: string): string {
  const text = prompt.trim().replaceAll("\n", " ");
  return text.length > 60 ? text.slice(0, 57) + "..." : text;
}

export function recordUsage(entry: Omit<QueryUsage, "timestamp" | "prompt_preview" | "key"> & { prompt: string; apiKey?: string | null }): QueryUsage {
  const { prompt, apiKey, ...rest } = entry;
  const usage: QueryUsage = { timestamp: localIso(), prompt_preview: preview(prompt), ...rest, ...(apiKey ? { key: maskApiKey(apiKey) } : {}) };
  saveLedger([...loadLedger(), usage]);
  return usage;
}

/** Token counts from a result's usage block. */
export function tokensOf(usage: any): Pick<QueryUsage, "input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_creation_tokens"> {
  return {
    input_tokens: usage?.input_tokens ?? 0,
    output_tokens: usage?.output_tokens ?? 0,
    cache_read_tokens: usage?.cache_read_input_tokens ?? 0,
    cache_creation_tokens: usage?.cache_creation_input_tokens ?? 0,
  };
}

const sum = (records: QueryUsage[], pick: (r: QueryUsage) => number) => records.reduce((total, r) => total + (pick(r) || 0), 0);
/** Every record, or with a key only those it paid. */
const paidBy = (apiKey?: string | null) => (r: QueryUsage) => !apiKey || r.key === maskApiKey(apiKey);

export const getTotalSpent = () => sum(loadLedger(), (r) => r.cost_usd);

/** USD recorded for one session, e.g. to seed the running total on resume. */
export const getSessionSpent = (sessionId: string) => sum(loadLedger().filter((r) => r.session_id === sessionId), (r) => r.cost_usd);

/** USD spent by cagent since the start of this calendar month; with a key, only what it paid. */
export function getMonthSpent(now = new Date(), apiKey?: string | null): number {
  const month = localIso(now).slice(0, 7);
  return sum(loadLedger().filter((r) => r.timestamp.startsWith(month) && paidBy(apiKey)(r)), (r) => r.cost_usd);
}

export function getTokenTotals() {
  const records = loadLedger();
  return {
    input_tokens: sum(records, (r) => r.input_tokens),
    output_tokens: sum(records, (r) => r.output_tokens),
    cache_read_tokens: sum(records, (r) => r.cache_read_tokens),
    cache_creation_tokens: sum(records, (r) => r.cache_creation_tokens),
  };
}

export type KeySpend = { key: string; session: number; month: number };

/** One key's spend: in a session (none: 0) and this month; `key` is the key masked. */
export function spendOnKey(apiKey: string, sessionId: string | null, now = new Date()): KeySpend {
  const month = localIso(now).slice(0, 7);
  const paid = loadLedger().filter(paidBy(apiKey));
  return {
    key: maskApiKey(apiKey),
    session: sessionId ? sum(paid.filter((r) => r.session_id === sessionId), (r) => r.cost_usd) : 0,
    month: sum(paid.filter((r) => r.timestamp.startsWith(month)), (r) => r.cost_usd),
  };
}

const n = (value: number) => value.toLocaleString("en-US");

/** The spend panel with the numbers as of now, and the given key's month; the returned function draws it at a width, so a resize can redraw it. */
export function creditDashboard(apiKey?: string | null): (columns?: number) => string {
  const tokens = getTokenTotals();
  const rows: [string, string][] = [
    ["This Month:", chalk.bold(`$${getMonthSpent().toFixed(4)} USD`) + chalk.dim(" (all keys)")],
    ...(apiKey ? [["This Key:", chalk.bold(`$${getMonthSpent(new Date(), apiKey).toFixed(4)} USD`) + chalk.dim(` this month (${maskApiKey(apiKey)})`)] as [string, string]] : []),
    ["All Time:", `$${getTotalSpent().toFixed(4)} USD`],
    [
      "Token Usage:",
      `Input: ${chalk.dim(n(tokens.input_tokens))} | Output: ${chalk.dim(n(tokens.output_tokens))} | Cache: ${chalk.dim(n(tokens.cache_read_tokens))}`,
    ],
    ["", ""],
    ["Real Balance:", chalk.cyan(BILLING_URL)],
    ["", chalk.dim("Promotional credits are spent first, then Credit balance.")],
    ["", chalk.dim("Other apps on the same Console org draw from the same balance.")],
  ];
  const width = Math.max(...rows.map(([label]) => label.length));
  const lines = rows.map(([label, value]) => `${chalk.bold(label.padEnd(width))}  ${value}`);
  const subtitle = chalk.dim(`${loadLedger().length} queries logged`);
  return (columns) => panel(lines, { title: chalk.bold.blue("cagent spend"), color: "blue", subtitle, columns });
}

export function recentActivity(limit = 8): string {
  const records = loadLedger().slice(-limit).reverse();
  const rows = records.length
    ? records.map((r) => {
        const time = Number.isNaN(new Date(r.timestamp).getTime()) ? r.timestamp.slice(0, 16) : shortDate(new Date(r.timestamp));
        return [chalk.dim(time), chalk.cyan(r.agent), r.prompt_preview, chalk.dim(`${n(r.input_tokens)}/${n(r.output_tokens)}`), chalk.bold.green(`$${r.cost_usd.toFixed(4)}`)];
      })
    : [["-", "-", "No queries logged yet", "-", "$0.0000"]];
  return table("Recent Activity", ["Time", "Agent", "Prompt Preview", "Tokens (In/Out)", "Cost"], rows);
}
