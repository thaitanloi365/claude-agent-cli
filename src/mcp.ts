/** MCP server discovery across Claude Code, Antigravity, cagent and project config files. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import chalk from "chalk";
import { CONFIG_DIR, HOME } from "./config.ts";
import { table } from "./render.ts";

export type McpEntry = Record<string, any> & { _source?: string; _source_path?: string };

export function getMcpSources(projectRoot?: string): [string, string][] {
  const home = HOME;
  const sources: [string, string][] = [
    ["Antigravity MCP", join(home, ".gemini", "config", "mcp_config.json")],
    ["Claude Global Settings", join(home, ".claude", "settings.json")],
    ["cagent Custom Config", join(CONFIG_DIR, "mcp.json")],
  ];
  if (projectRoot) {
    sources.push(["Project .mcp.json", join(projectRoot, ".mcp.json")]);
    sources.push(["Project Claude Settings", join(projectRoot, ".claude", "settings.json")]);
  }
  return sources;
}

/** Every server found; the first file that names a server wins. */
export function discoverAllMcpServers(projectRoot?: string): Record<string, McpEntry> {
  const servers: Record<string, McpEntry> = {};
  for (const [label, path] of getMcpSources(projectRoot)) {
    let data: any;
    try {
      data = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      continue;
    }
    if (!data || typeof data !== "object") continue;
    const root = !("mcpServers" in data);
    const block = root ? data : data.mcpServers;
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    for (const [name, raw] of Object.entries(block)) {
      // A settings.json without mcpServers has other objects at its root (permissions, hooks): only server-shaped ones count.
      const serverShaped = raw && typeof raw === "object" && ("command" in raw || "url" in raw || "type" in raw);
      if (raw && typeof raw === "object" && !Array.isArray(raw) && (!root || serverShaped) && !(name in servers)) {
        servers[name] = { ...(raw as object), _source: label, _source_path: path };
      }
    }
  }
  return servers;
}

/** Enabled servers, filtered by --mcp, without cagent's own bookkeeping keys. */
export function getActiveMcpServers(filterNames?: string[] | null, projectRoot?: string): Record<string, Record<string, any>> {
  const active: Record<string, Record<string, any>> = {};
  for (const [name, server] of Object.entries(discoverAllMcpServers(projectRoot))) {
    if (server.disabled) continue;
    if (filterNames && !filterNames.includes("all") && !filterNames.includes(name)) continue;
    active[name] = Object.fromEntries(Object.entries(server).filter(([key]) => !key.startsWith("_")));
  }
  return active;
}

export function renderMcpTable(servers: Record<string, McpEntry>, columns?: number): string {
  const names = Object.keys(servers).sort();
  const rows = names.length
    ? names.map((name) => {
        const s = servers[name]!;
        let args = Array.isArray(s.args) && s.args.length ? s.args.join(" ") : "-";
        if (args.length > 30) args = args.slice(0, 27) + "...";
        return [chalk.bold.green(`${name}${s.disabled ? chalk.red(" (disabled)") : ""}`), String(s.command ?? s.url ?? "-"), chalk.dim(args), chalk.cyan(s._source ?? "Unknown")];
      })
    : [["-", "No MCP servers configured", "-", "-"]];
  return table("Configured MCP Servers", ["Server Name", "Command / Executable", "Args / Details", "Source"], rows, columns);
}
