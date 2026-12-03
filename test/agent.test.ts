import { describe, expect, mock, test } from "bun:test";
import { AgentSession, buildOptions, keyHelperCommand, printModeWriter, runSingleTurn, userMessage } from "../src/agent.ts";
import { CONFIG_DIR, CONFIG_FILE, defaultConfig } from "../src/config.ts";
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getSessionSpent, loadLedger, recordUsage } from "../src/usage.ts";
import { fakeSdk, result, tick } from "./fake.ts";

const config = () => ({ ...defaultConfig(), claude_settings_path: null });
const allow = async () => ({ behavior: "allow" as const });

function session(reply?: Parameters<typeof fakeSdk>[0], extra: Record<string, unknown> = {}) {
  const sdk = fakeSdk(reply);
  const s = new AgentSession({ config: config(), apiKey: "sk-test", cwd: "/tmp", query: sdk.query, ...extra });
  return { s, sdk };
}

describe("buildOptions", () => {
  const options = (flags: Record<string, unknown> = {}) =>
    buildOptions({
      config: { ...config(), ...flags },
      apiKey: "k",
      model: "sonnet",
      agentName: "coder",
      cwd: "/tmp",
      permissionMode: () => "acceptEdits",
      canUseTool: allow,
      includePartialMessages: true,
    });

  test("session flags reach the SDK options, persona kept and appended text last", () => {
    const o = options({ add_dirs: ["/tmp/a"], allowed_tools: ["Bash(git *)"], disallowed_tools: ["Bash(rm *)"], append_system_prompt: "Be terse." });
    expect(o.additionalDirectories).toEqual(["/tmp/a"]);
    expect(o.allowedTools).toEqual(["Bash(git *)"]);
    expect(o.disallowedTools).toEqual(["Bash(rm *)"]);
    const append = (o.systemPrompt as any).append as string;
    expect(append).toContain("[Active Agent Persona: CODER]");
    expect(append.endsWith("\n\nBe terse.")).toBe(true);
  });

  test("no flags keep the old options; the key and cagent's own Claude home go to the CLI", () => {
    const o = options();
    expect(o.allowedTools).toEqual([]);
    expect(o.model).toBe("claude-sonnet-5-5");
    expect(o.tools).toEqual(["Read", "Write", "Edit", "Bash", "Grep", "Glob", "Agent", "TaskStop"]);
    expect(o.env?.ANTHROPIC_API_KEY).toBe("k");
    expect(o.env?.CLAUDE_CONFIG_DIR).toBe(config().claude_home);
    expect(Object.keys(o.mcpServers ?? {})).toContain("cagent-system-tools");
  });
});

describe("printModeWriter", () => {
  test("writes what claude -p writes", () => {
    const lines: string[] = [];
    const msgs = [{ type: "control_request" }, { type: "keep_alive" }, { type: "assistant", sdk_host_only: true }, { type: "system" }, { type: "result", result: "done" }];
    for (const format of ["text", "json", "stream-json"] as const) {
      lines.length = 0;
      const write = printModeWriter(format, (line) => lines.push(line));
      msgs.forEach(write);
      if (format === "text") expect(lines).toEqual(["done"]);
      if (format === "json") expect(lines.map((l) => JSON.parse(l).type)).toEqual(["result"]);
      if (format === "stream-json") expect(lines.map((l) => JSON.parse(l).type)).toEqual(["system", "result"]);
    }
  });
});

describe("userMessage", () => {
  test("a pending note goes in its own block, then pasted images, then the typed prompt", () => {
    const content = userMessage("fix it", "[note]\n", ["AAAA"]).message.content as any[];
    expect(content.map((b) => b.type)).toEqual(["text", "image", "text"]);
    expect(content[0].text).toBe("[note]\n");
    expect(content[1].source).toEqual({ type: "base64", media_type: "image/png", data: "AAAA" });
    expect(content[2].text).toBe("fix it");
  });

  test("a plain prompt stays a string", () => {
    expect(userMessage("hi").message.content).toBe("hi");
  });
});

describe("AgentSession", () => {
  test("records each turn's cost from the CLI's running total", async () => {
    let total = 0;
    const { s } = session(() => [result({ total_cost_usd: (total += 0.1) })], { apiKey: "sk-ant-api03-cccccccccccc-3333" });
    const costs: number[] = [];
    s.listener = { ...s.listener, turnEnd: (usage) => costs.push(usage.cost_usd) };
    await s.start();
    s.send("one");
    await tick();
    s.send("two");
    await tick();
    expect(costs.map((c) => c.toFixed(2))).toEqual(["0.10", "0.10"]);
    expect(s.sessionSpent).toBeCloseTo(0.2);
    expect(loadLedger().slice(-2).map((r) => r.prompt_preview)).toEqual(["one", "two"]);
    expect(loadLedger().at(-1)!.key).toBe("sk-ant-a...3333"); // the key that paid, masked
    s.close();
  });

  test("a resumed session counts only spend after its saved total", async () => {
    recordUsage({ session_id: "old", model: "m", agent: "coder", prompt: "x", duration_ms: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, cost_usd: 0.3 });
    const { s } = session(() => [result({ session_id: "old", total_cost_usd: 0.5 })], { resume: "old" });
    await s.start();
    s.send("more");
    await tick();
    expect(getSessionSpent("old")).toBeCloseTo(0.5);
    expect(s.sessionSpent).toBeCloseTo(0.5);
    s.close();
  });

  test("a message sent while Claude works joins the turn at its next step", async () => {
    const { s, sdk } = session(() => []);
    await s.start();
    s.send("first");
    s.send("also this");
    await tick();
    const [first, second] = sdk.instances[0]!.sent;
    expect(first!.priority).toBeUndefined();
    expect(second!.priority).toBe("next");
    s.close();
  });

  test("a turn Claude begins on its own shows as busy until its result", async () => {
    const { s, sdk } = session();
    const busy: boolean[] = [];
    s.listener = { ...s.listener, busy: (b) => busy.push(b) };
    await s.start();
    sdk.instances[0]!.emit({ type: "assistant", parent_tool_use_id: null, message: { content: [] } } as any);
    await tick();
    expect(s.busy).toBe(true);
    sdk.instances[0]!.emit(result());
    await tick();
    expect(busy).toEqual([true, false]);
    s.close();
  });

  test("a closed connection tells the listener, and a restart carries the conversation on", async () => {
    const { s, sdk } = session();
    const ended = mock(() => {});
    s.listener = { ...s.listener, ended };
    await s.start();
    s.send("hi");
    await tick();
    sdk.instances[0]!.emit(null);
    await tick();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(s.connected).toBe(false);
    await s.restart();
    expect(sdk.instances[1]!.options.resume).toBe("s1");
    s.close();
  });

  test("rewind undoes files first, then reloads the conversation up to the cut", async () => {
    const { s, sdk } = session();
    await s.start();
    s.send("hi");
    await tick();
    await s.rewind("prompt-uuid", "before-uuid", { files: true, conversation: true });
    expect(sdk.instances[0]!.rewindFiles).toHaveBeenCalledWith("prompt-uuid");
    expect(sdk.instances[0]!.closed).toBe(true);
    expect(sdk.instances[1]!.options.resume).toBe("s1");
    expect(sdk.instances[1]!.options.resumeSessionAt).toBe("before-uuid");
    expect(sdk.instances[1]!.options.enableFileCheckpointing).toBe(true);
    expect(sdk.instances[1]!.options.agentProgressSummaries).toBe(true);
    expect(sdk.instances[1]!.options.forwardSubagentText).toBe(true);
    await s.restart();
    expect(sdk.instances[2]!.options.resumeSessionAt).toBeUndefined(); // the cut applies once
    s.close();
  });

  test("rewinding to the first prompt starts fresh", async () => {
    const { s, sdk } = session();
    await s.start();
    s.send("hi");
    await tick();
    await s.rewind("first", null, { files: false, conversation: true });
    expect(sdk.instances[1]!.options.resume).toBeUndefined();
    expect(s.sessionSpent).toBe(0);
    s.close();
  });

  test("a failed /resume reconnects to the conversation you were in", async () => {
    const { s, sdk } = session();
    await s.start();
    s.send("hi");
    await tick();
    let calls = 0;
    const realStart = s.start.bind(s);
    s.start = async () => {
      if (calls++ === 0) throw new Error("no such session");
      return realStart();
    };
    await expect(s.switchSession("bad")).rejects.toThrow("no such session");
    expect(s.activeSessionId).toBe("s1");
    expect(sdk.instances.at(-1)!.options.resume).toBe("s1");
    s.close();
  });

  test("switching agent keeps the conversation and sends the persona with the next message", async () => {
    const { s, sdk } = session();
    await s.start();
    s.send("hi");
    await tick();
    await s.switchAgent("reviewer");
    expect(sdk.instances[1]!.options.resume).toBe("s1");
    expect(sdk.instances[1]!.options.tools).toEqual(["Read", "Grep", "Glob"]);
    expect(s.nextNote).toContain("[Agent persona switched to REVIEWER.");
    s.send("look");
    await tick();
    const content = sdk.instances[1]!.sent[0]!.message.content as any[];
    expect(content[0].text).toContain("REVIEWER");
    expect(content.at(-1).text).toBe("look");
    expect(s.nextNote).toBe("");
    s.close();
  });

  test("prompt suggestions update the session", async () => {
    const { s, sdk } = session();
    const seen: string[] = [];
    s.listener = { ...s.listener, suggestion: (t) => seen.push(t) };
    await s.start();
    expect(sdk.instances[0]!.options.promptSuggestions).toBe(true);
    sdk.instances[0]!.emit({ type: "prompt_suggestion", suggestion: "run the tests" } as any);
    await tick();
    expect(seen).toEqual(["run the tests"]);
    s.send("x");
    expect(s.suggestion).toBe("");
    s.close();
  });
});

describe("runSingleTurn", () => {
  test("a resumed one-shot records only the new turn's cost", async () => {
    recordUsage({ session_id: "r1", model: "m", agent: "coder", prompt: "x", duration_ms: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, cost_usd: 0.3 });
    const sdk = fakeSdk(() => [result({ session_id: "r1", total_cost_usd: 0.5 })]);
    let cost = -1;
    const r = await runSingleTurn({ prompt: "hi", config: config(), apiKey: "k", resume: "r1", query: sdk.query, onUsage: (u) => (cost = u.cost_usd) });
    expect(r?.type).toBe("result");
    expect(cost).toBeCloseTo(0.2);
  });

  test("print mode never asks: a tool needing permission is denied", async () => {
    const sdk = fakeSdk(() => [result()]);
    await runSingleTurn({ prompt: "hi", config: config(), apiKey: "k", outputFormat: "json", permissionMode: "ask", query: sdk.query, ask: async () => "y", write: () => {} });
    const decision = await sdk.instances[0]!.options.canUseTool!("Bash", { command: "ls" }, { signal: new AbortController().signal } as any);
    expect(decision!.behavior).toBe("deny");
  });
});

describe("the saved key", () => {
  const save = (key: string) => {
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(CONFIG_FILE, JSON.stringify({ anthropic_api_key: key }));
  };
  const helperOptions = (keyHelper: string | null, flags: Record<string, unknown> = {}) =>
    buildOptions({
      config: { ...config(), ...flags },
      apiKey: "sk-test",
      keyHelper,
      model: "sonnet",
      agentName: "coder",
      cwd: "/tmp",
      permissionMode: () => "acceptEdits",
      canUseTool: allow,
      includePartialMessages: true,
    });

  test("helper mode leaves the env key out and asks the helper", () => {
    const settingsPath = join(process.env.HOME!, "claude-settings.json");
    writeFileSync(settingsPath, JSON.stringify({ model: "x" }));
    process.env.ANTHROPIC_API_KEY = "sk-env";
    try {
      const o = helperOptions("the-helper", { claude_settings_path: settingsPath, reuse_claude_cli_config: true });
      expect(o.env!.ANTHROPIC_API_KEY).toBeUndefined();
      expect(o.env!.CLAUDE_CODE_API_KEY_HELPER_TTL_MS).toBe("60000");
      // A path, never the settings themselves: the SDK puts an object on claude's command line.
      expect(typeof o.settings).toBe("string");
      const written = JSON.parse(readFileSync(o.settings as string, "utf8"));
      expect(written.apiKeyHelper).toBe("the-helper");
      expect(written.model).toBe("x");
      expect(statSync(o.settings as string).mode & 0o777).toBe(0o600);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  test("an explicit key keeps today's options", () => {
    const o = helperOptions(null);
    expect(o.env!.ANTHROPIC_API_KEY).toBe("sk-test");
    expect(o.env!.CLAUDE_CODE_API_KEY_HELPER_TTL_MS).toBeUndefined();
    expect(o.settings).toBeUndefined();
  });

  // The real helper, as a source checkout runs it: this runtime and cli.tsx.
  const devHelper = () => keyHelperCommand(resolve("src/cli.tsx"));

  test("the helper runs cagent itself, through the runtime only for a script that can't run alone", () => {
    const exe = join(process.env.HOME!, "cagent-bin");
    writeFileSync(exe, "#!/bin/sh\n");
    chmodSync(exe, 0o755);
    expect(keyHelperCommand(exe, "/x/node")).toBe(`'${exe}' auth print-key`);
    expect(keyHelperCommand("/repo/src/cli.tsx", "/x/bun")).toBe("'/x/bun' '/repo/src/cli.tsx' auth print-key");
    const plain = join(process.env.HOME!, "cli.js");
    writeFileSync(plain, "");
    expect(keyHelperCommand(plain, "/x/node")).toBe(`'/x/node' '${plain}' auth print-key`);
  });

  test("a new key is handed over only when the helper prints it", async () => {
    save("sk-a");
    const sdk = fakeSdk();
    const s = new AgentSession({ config: config(), cwd: "/tmp", query: sdk.query });
    s.keyHelper = devHelper();
    await s.start();
    try {
      const fake = sdk.instances[0]!;
      s.keyHelper = "exit 1";
      save("sk-b");
      await s.savedKeyChanged();
      expect(fake.applyFlagSettings).not.toHaveBeenCalled();
    } finally {
      s.close();
    }
  });

  test("a restart with the saved key gone goes back to the session's own key", async () => {
    save("sk-a");
    const sdk = fakeSdk();
    const s = new AgentSession({ config: config(), cwd: "/tmp", query: sdk.query });
    s.keyHelper = devHelper();
    await s.start();
    try {
      expect(sdk.instances[0]!.options.env!.ANTHROPIC_API_KEY).toBeUndefined();
      rmSync(CONFIG_FILE, { force: true });
      s.close();
      await s.start();
      const again = sdk.instances[1]!.options;
      expect(again.env!.ANTHROPIC_API_KEY).toBe("sk-a");
      expect(again.env!.CLAUDE_CODE_API_KEY_HELPER_TTL_MS).toBeUndefined();
    } finally {
      s.close();
    }
  });

  test("a new saved key reaches the running claude", async () => {
    save("sk-a");
    const sdk = fakeSdk();
    const s = new AgentSession({ config: config(), cwd: "/tmp", query: sdk.query });
    s.keyHelper = devHelper();
    let changes = 0;
    s.listener = { ...s.listener, keyChanged: () => changes++ };
    await s.start();
    try {
      const fake = sdk.instances[0]!;
      save("sk-b");
      await s.savedKeyChanged();
      expect(fake.applyFlagSettings).toHaveBeenCalledTimes(1);
      expect([s.apiKey, changes]).toEqual(["sk-b", 1]); // the footer reads its spend for the new key
      expect(fake.applyFlagSettings).toHaveBeenCalledWith({ apiKeyHelper: devHelper() });
      await s.savedKeyChanged();
      save("");
      await s.savedKeyChanged();
      rmSync(CONFIG_FILE, { force: true });
      await s.savedKeyChanged();
      expect(fake.applyFlagSettings).toHaveBeenCalledTimes(1);
      expect(changes).toBe(1);
    } finally {
      s.close();
    }
  });

  test("a session given its key never watches", async () => {
    save("sk-a");
    const { s, sdk } = session();
    await s.start();
    try {
      expect(s.keyHelper).toBeNull();
      save("sk-b");
      await s.savedKeyChanged();
      expect(sdk.instances[0]!.applyFlagSettings).not.toHaveBeenCalled();
    } finally {
      s.close();
    }
  });
});
