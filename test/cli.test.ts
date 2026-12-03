import { describe, expect, test } from "bun:test";
import { resumeCommand } from "../src/cli.tsx";

describe("resumeCommand", () => {
  test("goes back to the session's folder", () => {
    expect(resumeCommand({} as any, "abc", "/repo/.worktrees/feat")).toBe("cd /repo/.worktrees/feat && cagent --resume abc");
  });

  test("keeps the session's flags but never the API key", () => {
    const f = { model: "opus", "dangerously-skip-permissions": true, "add-dir": ["/a", "/b"], allowedTools: ["Bash(git *),Edit"], "api-key": "sk-secret", cwd: "/x" };
    expect(resumeCommand(f as any, "abc", "/my repo")).toBe(
      "cd '/my repo' && cagent --resume abc --mode bypass --model opus --add-dir /a --add-dir /b --allowedTools 'Bash(git *),Edit'",
    );
  });

  test("quotes values a shell or the flag parser would misread", () => {
    expect(resumeCommand({ "append-system-prompt": "-don't" } as any, "abc", "/r")).toBe(`cd /r && cagent --resume abc '--append-system-prompt=-don'\\''t'`);
  });
});

describe("auth print-key", () => {
  const { CONFIG_DIR, CONFIG_FILE } = require("../src/config.ts");
  const { mkdirSync, rmSync, writeFileSync } = require("node:fs");
  const printKey = (env: Record<string, string> = {}) =>
    Bun.spawnSync([process.execPath, "src/cli.tsx", "auth", "print-key"], { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });

  test("prints the saved key, not the env one", () => {
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(CONFIG_FILE, JSON.stringify({ anthropic_api_key: "sk-saved" }));
    const run = printKey({ ANTHROPIC_API_KEY: "sk-env" });
    expect(run.stdout.toString()).toBe("sk-saved\n");
    expect(run.exitCode).toBe(0);
  });

  test("fails with no saved key", () => {
    rmSync(CONFIG_FILE, { force: true });
    const run = printKey();
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toContain("no saved key");
    expect(run.stdout.toString()).toBe("");
  });
});

describe("usesSavedKey", () => {
  const { CONFIG_DIR, CONFIG_FILE, usesSavedKey } = require("../src/config.ts");
  const { mkdirSync, rmSync, writeFileSync } = require("node:fs");

  test("only when no key was given and one is saved", () => {
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(CONFIG_FILE, JSON.stringify({ anthropic_api_key: "sk-saved" }));
    expect(usesSavedKey()).toBe(true);
    expect(usesSavedKey("sk-flag")).toBe(false);
    process.env.ANTHROPIC_API_KEY = "sk-env";
    try {
      expect(usesSavedKey()).toBe(false);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
    rmSync(CONFIG_FILE, { force: true });
    expect(usesSavedKey()).toBe(false);
  });
});
