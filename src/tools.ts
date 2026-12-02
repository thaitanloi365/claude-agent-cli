/** In-process MCP tools Claude can call: what cagent has spent, and a git summary. */

import { execFileSync } from "node:child_process";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { BILLING_URL, getMonthSpent, getTotalSpent, loadLedger } from "./usage.ts";

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

function git(args: string[], cwd: string): string | undefined {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

export function createInprocessMcpServer(cwd: string) {
  return createSdkMcpServer({
    name: "cagent-system-tools",
    version: "1.0.0",
    tools: [
      tool(
        "check_credit_balance",
        "Check how much cagent has spent in USD and where the user can see their real Anthropic credit balance.",
        {},
        async () =>
          text(
            `Spent by cagent this month: $${getMonthSpent().toFixed(4)} USD\n` +
              `Spent by cagent all time: $${getTotalSpent().toFixed(4)} USD\n` +
              `Queries Recorded: ${loadLedger().length}\n` +
              `Real balance (Promotional credits, then Credit balance): ${BILLING_URL}`,
          ),
      ),
      tool("get_workspace_summary", "Get git branch, status, and repository overview of the current workspace.", {}, async () => {
        const branch = git(["branch", "--show-current"], cwd) ?? "unknown / non-git";
        const status = git(["status", "--short"], cwd) ?? "unavailable";
        return text(`Current Git Branch: ${branch}\nGit Status:\n${status || "clean (no changes)"}`);
      }),
    ],
  });
}
