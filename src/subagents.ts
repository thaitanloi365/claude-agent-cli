/** Built-in and custom agent personas. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentDefinition } from "@anthropic-ai/claude-agent-sdk";
import { CONFIG_DIR } from "./config.ts";

export type AgentSpec = { description: string; prompt: string; tools?: string[]; model?: string };

const EDIT_TOOLS = ["Read", "Write", "Edit", "Bash", "Grep", "Glob"];
const READ_TOOLS = ["Read", "Grep", "Glob"];

export const BUILTIN_AGENTS: Record<string, AgentSpec> = {
  coder: {
    description: "Expert full-stack coding assistant. Writes clean code, refactors, creates files, and runs terminal commands.",
    prompt:
      "You are an elite software engineer paired with the user. " +
      "You write idiomatic, high-performance, maintainable code following best practices. " +
      "When implementing changes, read relevant files first, make precise and surgical edits, " +
      "and verify your work by running tests or build commands when applicable.",
    tools: EDIT_TOOLS,
  },
  architect: {
    description: "System architect specialist. Analyzes system architecture, plans complex refactors, and evaluates technical trade-offs.",
    prompt:
      "You are a principal software architect. You specialize in system design, component boundaries, " +
      "API design, scalability, and technical strategy. Provide clear, structured recommendations with " +
      "concrete trade-offs. You have read access to inspect the codebase thoroughly.",
    tools: READ_TOOLS,
  },
  reviewer: {
    description: "Security and code quality auditor. Scrutinizes code for bugs, edge cases, security vulnerabilities, and antipatterns.",
    prompt:
      "You are a rigorous code reviewer and security auditor. " +
      "Inspect code for logic flaws, security vulnerabilities (OWASP top 10), performance regressions, " +
      "concurrency bugs, and maintainability concerns. Point directly to specific file locations and offer actionable fixes.",
    tools: READ_TOOLS,
  },
  tester: {
    description: "QA and test automation engineer. Writes unit, integration, and e2e tests, and runs test suites to verify behavior.",
    prompt:
      "You are a senior test engineer. Your mission is to ensure robust test coverage. " +
      "Analyze existing test suites, identify missing edge cases, write comprehensive tests, " +
      "and run tests via bash commands to ensure they pass.",
    tools: EDIT_TOOLS,
  },
  debugger: {
    description: "Troubleshooting specialist. Investigates stack traces, formulates hypotheses, isolates root causes, and validates fixes.",
    prompt:
      "You are a debugging expert. When diagnosing an issue, analyze error logs and stack traces, " +
      "formulate clear hypotheses, locate the minimal reproduction, and propose surgical fixes without unintended side effects.",
    tools: ["Read", "Edit", "Bash", "Grep", "Glob"],
  },
};

function readAgents(path: string): Record<string, AgentSpec> {
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/** ~/.claude-agent-cli/agents.json, then the project's .claude-agent/agents.json and .claude/agents.json. */
export function loadCustomAgents(projectRoot?: string): Record<string, AgentSpec> {
  const agents = readAgents(join(CONFIG_DIR, "agents.json"));
  if (projectRoot) {
    Object.assign(agents, readAgents(join(projectRoot, ".claude-agent", "agents.json")));
    Object.assign(agents, readAgents(join(projectRoot, ".claude", "agents.json")));
  }
  return agents;
}

export function getAgentDefinitions(defaultModel: string, projectRoot?: string): Record<string, AgentDefinition> {
  const specs = { ...BUILTIN_AGENTS, ...loadCustomAgents(projectRoot) };
  return Object.fromEntries(
    Object.entries(specs).map(([name, spec]) => [
      name,
      {
        description: spec.description ?? `Specialized ${name} agent`,
        prompt: spec.prompt ?? "You are a helpful software engineering assistant.",
        tools: spec.tools ?? EDIT_TOOLS,
        model: spec.model ?? defaultModel,
      } as AgentDefinition,
    ]),
  );
}

export function getAgentSpec(name: string, projectRoot?: string): AgentSpec | undefined {
  return BUILTIN_AGENTS[name] ?? loadCustomAgents(projectRoot)[name];
}
