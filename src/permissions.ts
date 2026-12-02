/** Tool permission modes and the canUseTool callback; the question itself is asked by whoever passes `ask`. */

import type { CanUseTool, PermissionMode, PermissionResult } from "@anthropic-ai/claude-agent-sdk";

export function normalizePermissionMode(mode?: string | null): string {
  if (!mode) return "acceptEdits";
  const cleaned = mode.trim();
  if (["bypass", "bypassPermissions", "yes", "all", "force"].includes(cleaned)) return "bypassPermissions";
  if (["ask", "default", "interactive", "prompt"].includes(cleaned)) return "default";
  if (["acceptEdits", "accept_edits", "edits"].includes(cleaned)) return "acceptEdits";
  if (cleaned === "dontAsk" || cleaned === "dont_ask") return "dontAsk";
  return cleaned; // auto, plan, or whatever the CLI knows
}

export type PermissionChoice = "y" | "a" | "d" | "c";

export type PermissionRequest = {
  toolName: string;
  input: Record<string, unknown>;
  reason: string;
  signal: AbortSignal;
};

export type Ask = (request: PermissionRequest) => Promise<PermissionChoice>;

const EDIT_AND_READ = ["Edit", "Write", "Read", "Grep", "Glob", "Skill"];
const READ_ONLY = ["Read", "Grep", "Glob"];

/** The answer that needs no question, or undefined when the user must be asked. */
export function decide(mode: string, toolName: string, allowed: Set<string>, interactive: boolean): PermissionResult | undefined {
  if (allowed.has(toolName)) return { behavior: "allow" };
  // No bypassPermissions branch: the CLI already allows everything then and only calls back
  // when a hook or ask rule demands a prompt, such as a hook that confirms outbound posts.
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
      interrupt: false,
    };
  }
  return undefined;
}

export function answer(choice: PermissionChoice, toolName: string, allowed: Set<string>): PermissionResult {
  if (choice === "y") return { behavior: "allow" };
  if (choice === "a") {
    allowed.add(toolName);
    // Tell the CLI too, or it keeps asking and every call fires PermissionRequest hooks.
    return { behavior: "allow", updatedPermissions: [{ type: "addRules", rules: [{ toolName }], behavior: "allow", destination: "session" }] };
  }
  if (choice === "c") return { behavior: "deny", message: "Turn cancelled by user.", interrupt: true };
  return { behavior: "deny", message: "User denied permission to execute this tool.", interrupt: false };
}

/** canUseTool for the SDK; `ask` is null when nobody can answer (-p, or no terminal). */
export function createPermissionCallback(getMode: () => string, ask: Ask | null): CanUseTool {
  const allowed = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve(); // one question at a time; parallel calls wait their turn

  return async (toolName, input, options) => {
    const decided = decide(normalizePermissionMode(getMode()), toolName, allowed, ask !== null);
    if (decided) return decided;
    const turn = queue.then(async (): Promise<PermissionResult> => {
      if (allowed.has(toolName)) return { behavior: "allow" }; // another prompt said "always" while this one waited
      if (options.signal.aborted) return { behavior: "deny", message: "Permission prompt cancelled by user.", interrupt: true };
      const reason = options.decisionReason || options.title || options.description || "Action requires confirmation";
      try {
        return answer(await ask!({ toolName, input, reason, signal: options.signal }), toolName, allowed);
      } catch {
        return { behavior: "deny", message: "Permission prompt cancelled by user.", interrupt: true };
      }
    });
    queue = turn.catch(() => undefined);
    return turn;
  };
}

export const asPermissionMode = (mode: string) => normalizePermissionMode(mode) as PermissionMode;
