/** Config, ledger, sessions, skills, MCP and personas: the files cagent shares with the Python version. */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_CLI_CONFIG, CONFIG_DIR, getApiKey, loadConfig, maskApiKey, promptSuggestionsEnabled, resolveModelName, saveConfig, defaultConfig, themeName } from "../src/config.ts";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { backgroundOf, onThemeChange, setTheme, terminalBackground, theme, tmuxControlMode, watchTerminalTheme } from "../src/ui/theme.ts";
import { discoverAllMcpServers, getActiveMcpServers, renderMcpTable } from "../src/mcp.ts";
import { typedText } from "../src/sessions.ts";
import { parseSkillMetadata, renderSkillsTable } from "../src/skills.ts";
import { BUILTIN_AGENTS, getAgentDefinitions, getAgentSpec, loadCustomAgents } from "../src/subagents.ts";
import { getMonthSpent, getTotalSpent, loadLedger, localIso, recordUsage, spendOnKey, USAGE_FILE } from "../src/usage.ts";

const usage = (cost: number) => ({ session_id: "s", model: "m", agent: "coder", prompt: "p", duration_ms: 1, input_tokens: 1, output_tokens: 2, cache_read_tokens: 0, cache_creation_tokens: 0, cost_usd: cost });

describe("config", () => {
  test("lives under the (test) home", () => {
    expect(CONFIG_DIR).toBe(join(process.env.HOME!, ".claude-agent-cli"));
  });

  test("model aliases", () => {
    expect(resolveModelName("Opus")).toBe("claude-opus-5-5");
    expect(resolveModelName(" sonnet 4.6 ")).toBe("claude-sonnet-4-6");
    expect(resolveModelName("claude-custom")).toBe("claude-custom");
  });

  test("masks keys", () => {
    expect(maskApiKey(null)).toBe("Not configured");
    expect(maskApiKey("short")).toBe("****");
    expect(maskApiKey("sk-ant-api03-abcdefgh1234")).toBe("sk-ant-a...1234");
  });

  test("saves and loads, never keeping one run's flags", () => {
    const config = { ...loadConfig(), default_model: "claude-haiku-5-5", allowed_tools: ["Bash"] };
    saveConfig(config);
    const loaded = loadConfig();
    expect(loaded.default_model).toBe("claude-haiku-5-5");
    expect(loaded.allowed_tools).toBeUndefined();
  });

  test("API key precedence: flag, env, saved", () => {
    saveConfig({ ...loadConfig(), anthropic_api_key: "saved" });
    expect(getApiKey()).toBe("saved");
    process.env.ANTHROPIC_API_KEY = "env";
    expect(getApiKey()).toBe("env");
    expect(getApiKey(" flag ")).toBe("flag");
    delete process.env.ANTHROPIC_API_KEY;
    saveConfig({ ...loadConfig(), anthropic_api_key: null });
  });

  test("prompt suggestions follow Claude Code's setting", () => {
    const path = join(mkdtempSync(join(tmpdir(), "settings-")), "settings.json");
    const config = { ...defaultConfig(), claude_settings_path: path };
    expect(promptSuggestionsEnabled(config)).toBe(true);
    writeFileSync(path, JSON.stringify({ promptSuggestionEnabled: false }));
    expect(promptSuggestionsEnabled(config)).toBe(false);
    expect(promptSuggestionsEnabled({ ...config, reuse_claude_cli_config: false })).toBe(true);
  });
});

describe("theme", () => {
  test("cagent's own setting, else Claude Code's /theme, else dark; auto reads COLORFGBG", () => {
    expect(themeName(defaultConfig())).toBe("dark");
    writeFileSync(CLAUDE_CLI_CONFIG, JSON.stringify({ theme: "light-daltonized" }));
    try {
      expect(themeName(defaultConfig())).toBe("light-daltonized");
      expect(themeName({ ...defaultConfig(), reuse_claude_cli_config: false })).toBe("dark");
      expect(themeName({ ...defaultConfig(), theme: "dark-ansi" })).toBe("dark-ansi");
    } finally {
      writeFileSync(CLAUDE_CLI_CONFIG, "{}");
    }
    const drawn = (name: string | null, bg?: string) => {
      setTheme(name, bg);
      return `${theme.light ? "light" : "dark"}${theme.daltonized ? "-daltonized" : ""}${theme.ansi ? "-ansi" : ""}`;
    };
    try {
      const names = ["dark", "light", "dark-ansi", "light-ansi", "dark-daltonized", "light-daltonized", "nonsense", null];
      expect(names.map((name) => drawn(name, "15;7"))).toEqual(["dark", "light", "dark-ansi", "light-ansi", "dark-daltonized", "light-daltonized", "dark", "dark"]);
      // auto: background 0 to 6 and 8 are dark, 7 and 9 to 15 light; none or nonsense is dark
      const backgrounds = ["15;0", "0;8", "0;7", "0;default;15", "0;9", "", undefined, "0;16"];
      expect(backgrounds.map((bg) => drawn("auto", bg))).toEqual(["dark", "dark", "light", "light", "light", "dark", "dark", "dark"]);
      expect([drawn("dark-daltonized"), theme.claude, theme.success]).toEqual(["dark-daltonized", "#ff9933", "#3399ff"]); // Claude Code's colour-blind orange and blue
      expect([drawn("light-ansi"), theme.claude, theme.secondary]).toEqual(["light-ansi", "redBright", "blackBright"]); // the terminal's own colours
      // auto: the terminal's own answer beats COLORFGBG
      setTheme("auto", "0;15", "dark");
      expect(theme.light).toBe(false);
      setTheme("auto", "15;0", "light");
      expect(theme.light).toBe(true);
    } finally {
      setTheme("dark");
    }
  });
});

describe("terminal background", () => {
  test("an answer is light when its luminance is over half, as Claude Code cuts it", () => {
    const answers = ["rgb:ffff/ffff/ffff", "rgb:1e1e/1e1e/1e1e", "rgba:fa/fa/fa/ff", "rgb:0/f/0", "#fdf6e3", "#1e1e1e", "#fff", "nonsense", ""];
    expect(answers.map(backgroundOf)).toEqual(["light", "dark", "light", "light", "light", "dark", "light", undefined, undefined]);
  });

  /** A fake terminal: `answer` gives what it sends back for each thing written to it. */
  const terminal = (answer: (written: string) => string[], gap = 5) => {
    const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode(on: boolean) { input.isRaw = on; return input; } });
    const written: string[] = [];
    const output = { isTTY: true, write: (text: string) => (written.push(text), answer(text).forEach((r, i) => setTimeout(() => input.write(r), i * gap)), true) };
    return { input, output, written };
  };
  const ask = async (answer: (written: string) => string[], mux: "tmux" | "screen" | null = null, timeoutMs = 500) => {
    const { input, output, written } = terminal(answer);
    const background = await terminalBackground(input as any, output as any, timeoutMs, mux, 40);
    expect([input.isRaw, input.listenerCount("data")]).toEqual([false, 0]); // raw mode and listeners put back
    return { background, written };
  };
  const QUERY = "\x1b]11;?\x07\x1b[c";

  test("asks with OSC 11 and waits for the device attributes that follow, so no answer reaches the prompt late", async () => {
    const plain = async (replies: string[], timeoutMs?: number) => {
      const { background, written } = await ask(() => replies, null, timeoutMs);
      expect(written).toEqual([QUERY]);
      return background;
    };
    expect(await plain(["\x1b]11;rgb:ffff/ffff/ffff\x07", "\x1b[?62;22c"])).toBe("light");
    expect(await plain(["\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\\x1b[?1;2c"])).toBe("dark"); // ST-terminated, one chunk
    expect(await plain(["\x1b]11;rgb:ff", "ff/ffff/ffff\x07\x1b[?1;2", "c"])).toBe("light"); // split across reads
    expect(await plain(["\x1b[?1;2;4c"])).toBeUndefined(); // only the device attributes: no OSC 11 here
    expect(await plain([], 20)).toBeUndefined(); // no answer at all: gives up
    // keys typed while asking go back to stdin for Ink, without the answers
    const { input, output } = terminal(() => ["a", "\x1b]11;rgb:ffff/ffff/ffff\x07", "é", "\x1b[?62;22c"]);
    expect(await terminalBackground(input as any, output as any, 500, null)).toBe("light");
    expect(String(input.read())).toBe("aé");
    // an answer cut off by the limit: waited for once more, then taken whole; one that never ends is dropped, never typed
    const slow = async (replies: string[]) => {
      const t = terminal(() => replies, 50); // 50 ms between pieces, past the 30 ms limit
      const background = await terminalBackground(t.input as any, t.output as any, 30, null);
      return { background, keys: String(t.input.read() ?? "") };
    };
    expect(await slow(["k\x1b]11;rgb:ffff/ff", "ff/ffff\x07\x1b[?62c"])).toEqual({ background: "light", keys: "k" });
    expect(await slow(["k\x1b]11;rgb:ffff/ff"])).toEqual({ background: undefined, keys: "k" });
    expect(await slow(["\x1b]11;rgb:0/0/0\x1b", "\\\x1b[?62c"])).toEqual({ background: "dark", keys: "" }); // cut inside its ST
    expect(await slow(["\x1b]11;rgb:0/0/0\x07\x1b[?62;"])).toEqual({ background: "dark", keys: "" }); // device attributes never end
  });

  test("the rest of an answer that stalled past both waits is taken out whenever it comes; typed keys before and after pass", async () => {
    const stalled = async (replies: string[], encoding?: BufferEncoding) => {
      const t = terminal(() => replies, 50);
      const background = await terminalBackground(t.input as any, t.output as any, 30, null);
      if (encoding) t.input.setEncoding(encoding); // as Ink sets utf8
      const read = () => String(t.input.read() ?? "");
      const next = async (text: string) => {
        t.input.write(text);
        await new Promise((r) => setTimeout(r, 5));
        return read();
      };
      return { background, read, next };
    };
    let t = await stalled(["k\x1b]11;rgb:ffff/ff"]);
    expect([t.background, t.read()]).toEqual([undefined, "k"]); // the key typed while asking, put back
    expect(await t.next("hi")).toBe("hi"); // typed before the rest came
    expect([await t.next("\x1b\\"), await t.next("\x07")]).toEqual(["\x1b\\", "\x07"]); // Alt+\ and Ctrl+G: an answer's end alone is a key too
    // keys read together that look like a rest but don't end the answer into a colour pass, however long it is watched
    expect([await t.next("ff\x07"), await t.next("ab\x1b\\")]).toEqual(["ff\x07", "ab\x1b\\"]);
    expect(await t.next("ff/ffff\x07x")).toBe("x"); // the rest taken, the key after it kept
    expect(await t.next("ff\x07")).toBe("ff\x07"); // once taken, nothing more is
    t = await stalled(["é\x1b]11;rgb:0/0"], "utf8");
    expect(t.read()).toBe("é");
    expect(await t.next("/0\x1b\\ok")).toBe("ok"); // ST-terminated rest, read as utf8 strings
    // device attributes: their rest counts only as exactly what the terminal's whole answer, seen before, still lacks
    await ask(() => ["\x1b]11;rgb:0/0/0\x07", "\x1b[?62;22c"]); // a whole answer, remembered
    t = await stalled(["\x1b]11;rgb:0/0/0\x07\x1b[?62;"]);
    expect([t.background, await t.next("c"), await t.next("2c"), await t.next("22c")]).toEqual(["dark", "c", "2c", ""]); // digits and c typed pass
    t = await stalled(["\x1b]11;rgb:0/0/0\x07\x1b[?99;"]); // not how this terminal answers: nothing told from keys, nothing taken
    expect(await t.next("22c")).toBe("22c");
    t = await stalled(["\x1b]11;rgb:0/0/0\x1b"]); // cut between the two bytes of its end: the "\\" left is a key too
    expect(await t.next("\\")).toBe("\\");
    // a newer stalled answer replaces the older one's watch, on the same stdin, and reads still work after
    const first = terminal(() => ["\x1b]11;rgb:ffff/ff"], 50);
    await terminalBackground(first.input as any, first.output as any, 30, null);
    first.output.write = () => (setTimeout(() => first.input.write("\x1b]11;#ff"), 0), true);
    await terminalBackground(first.input as any, first.output as any, 30, null);
    const next = async (text: string) => (first.input.write(text), await new Promise((r) => setTimeout(r, 5)), String(first.input.read() ?? ""));
    // the first one's rest no longer watched; "ff" doesn't make "#ff" a colour; "ffff" does
    expect([await next("ff/ffff\x07"), await next("ff\x07"), await next("ffff\x07"), await next("ok")]).toEqual(["ff/ffff\x07", "ff\x07", "", "ok"]);
    const quiet = { isTTY: false, write: () => expect.unreachable() };
    expect(await terminalBackground(new PassThrough() as any, quiet as any)).toBeUndefined(); // not a terminal: never asks
  });

  test("inside tmux or screen it asks the outer terminal through passthrough first, then plainly, as Claude Code does", async () => {
    const TMUX = "\x1bPtmux;\x1b\x1b]11;?\x07\x1b\\";
    const light = "\x1b]11;rgb:ffff/ffff/ffff\x07";
    // passthrough on: the outer terminal answers, and nothing more is asked (tmux would answer device attributes at once)
    expect(await ask((w) => (w === TMUX ? [light] : []), "tmux")).toEqual({ background: "light", written: [TMUX] });
    // passthrough off: tmux drops it; asked plainly, tmux answers with the colours it knows
    expect(await ask((w) => (w === QUERY ? [light, "\x1b[?1;2;4c"] : []), "tmux")).toEqual({ background: "light", written: [TMUX, QUERY] });
    // and when tmux knows none, device attributes only
    expect(await ask((w) => (w === QUERY ? ["\x1b[?1;2;4c"] : []), "tmux")).toEqual({ background: undefined, written: [TMUX, QUERY] });
    // screen wraps without the "tmux;" name
    const SCREEN = "\x1bP\x1b\x1b]11;?\x07\x1b\\";
    expect(await ask((w) => (w === SCREEN ? [light] : []), "screen")).toEqual({ background: "light", written: [SCREEN] });
  });

  test("iTerm2's tmux integration is told as Claude Code tells it: from the environment, else by asking tmux", () => {
    let asked = 0;
    const tmux = (stdout: string, status = 0) => () => (asked++, { status, stdout });
    const never = () => expect.unreachable() as never;
    const TMUX = "/tmp/tmux-501/default,1,0";
    expect(tmuxControlMode({ TERM: "xterm-256color" }, never)).toBe(false); // not in tmux
    expect(tmuxControlMode({ TMUX, TERM_PROGRAM: "iTerm.app", TERM: "xterm-256color" }, never)).toBe(true);
    expect(tmuxControlMode({ TMUX, TERM_PROGRAM: "iTerm.app", TERM: "screen-256color" }, never)).toBe(false); // iTerm2 running tmux plainly
    expect(tmuxControlMode({ TMUX, TERM_PROGRAM: "ghostty", TERM: "xterm-256color" }, never)).toBe(false);
    expect([tmuxControlMode({ TMUX, TERM: "tmux-256color" }, tmux("1\n")), tmuxControlMode({ TMUX }, tmux("0\n")), tmuxControlMode({ TMUX }, tmux("", 1))]).toEqual([true, false, false]);
    expect(asked).toBe(3); // tmux asked only with no TERM_PROGRAM to go by
  });

  // Node's TTY stream, which Bun's PassThrough doesn't mimic: pausing after a flowing read once left stdin dead for Ink.
  test.skipIf(process.platform !== "darwin")("on a real terminal (Node, a pty), keys reach a reader added after the query, as Ink's is", async () => {
    const probe = `
      import { terminalBackground } from ${JSON.stringify(join(import.meta.dir, "../src/ui/theme.ts"))};
      const background = await terminalBackground(process.stdin, process.stdout, 1000, null);
      process.stdin.setRawMode(true);
      process.stdin.setEncoding("utf8");
      let got = "";
      process.stdin.on("readable", () => { for (let c; (c = process.stdin.read()) !== null; ) got += c; });
      process.stdout.write("READY\\n");
      setTimeout(() => (process.stdout.write("RESULT " + JSON.stringify({ background, got }) + "\\n"), process.exit(0)), 500);`;
    // script gives node a pty; cat makes its stdin a pipe, which script needs (Bun's are sockets).
    const child = spawn("sh", ["-c", 'cat | script -q /dev/null node --input-type=module -e "$PROBE"'], { env: { ...process.env, PROBE: probe }, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    const result = await new Promise<string>((resolve) => {
      let answered = false;
      let typed = false;
      child.stdout.on("data", (chunk) => {
        out += chunk;
        if (!answered && out.includes("\x1b]11;?")) (answered = true), child.stdin.write("\x1b]11;rgb:ffff/ffff/ffff\x07\x1b[?62;22c");
        if (!typed && out.includes("READY")) (typed = true), child.stdin.write("hi");
        const found = /RESULT (.*)\r?\n/.exec(out);
        if (found) resolve(found[1]!);
      });
      child.on("exit", () => resolve(out));
    });
    child.kill();
    expect(JSON.parse(result)).toEqual({ background: "light", got: "hi" });
  }, 15_000);

  test("a theme report while the UI runs asks again, keeps the answer from Ink, and redraws on a change", async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: true, setRawMode(on: boolean) { input.isRaw = on; return input; } });
    let background = "rgb:ffff/ffff/ffff";
    const written: string[] = [];
    const output = { isTTY: true, write: (text: string) => (written.push(text), text.startsWith("\x1b]11;?") && setTimeout(() => input.write(`k\x1b]11;${background}\x07\x1b[?62c`), 5), true) }; // "k" typed meanwhile
    const ink: string[] = []; // what Ink reads, as Ink reads it
    const read = () => {
      for (let chunk; (chunk = input.read()) !== null; ) ink.push(String(chunk));
    };
    const tick = () => new Promise((r) => setTimeout(r, 60));
    let redraws = 0;
    const off = onThemeChange(() => redraws++);
    setTheme("auto", "", "dark");
    const stop = watchTerminalTheme(input as any, output as any);
    input.on("readable", read);
    try {
      input.write("\x1b[?997;2n"); // the terminal went light
      await tick();
      expect([theme.light, redraws, written[0], input.listeners("readable")]).toEqual([true, 1, "\x1b[?2031h", [read]]);
      expect(ink.join("")).toBe("\x1b[?997;2nk"); // Ink saw the report (and drops it) and the key typed meanwhile, never the answer
      input.write("\x1b[?997;2n"); // reported again, still light: nothing to redraw
      await tick();
      expect(redraws).toBe(1);
      background = "rgb:0000/0000/0000";
      input.write("\x1b[?997;1n");
      await tick();
      expect([theme.light, redraws]).toEqual([false, 2]);
      input.write("hi");
      await tick();
      expect(ink.at(-1)).toBe("hi"); // typing still reaches Ink
    } finally {
      stop();
      off();
      setTheme("dark");
    }
    expect([written.at(-1), input.listenerCount("data")]).toEqual(["\x1b[?2031l", 0]);
  });
});

describe("usage ledger", () => {
  test("keeps the Python ledger's format and sums by month", async () => {
    writeFileSync(USAGE_FILE, JSON.stringify({ records: [{ ...usage(5), timestamp: "2001-01-15T10:00:00.000001", prompt_preview: "old" }] }));
    recordUsage(usage(0.25));
    recordUsage({ ...usage(0.5), prompt: "x".repeat(80) });
    expect(getTotalSpent()).toBeCloseTo(5.75);
    expect(getMonthSpent()).toBeCloseTo(0.75);
    const last = loadLedger().at(-1)!;
    expect(last.prompt_preview).toBe("x".repeat(57) + "...");
    expect(last.timestamp).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}$/); // local time, no zone, as Python wrote
    expect(localIso(new Date(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02T03:04:05.000");
  });

  test("notes the key that paid, masked, and sums one key's spend; older records count only in the totals", () => {
    const [a, b] = ["sk-ant-api03-aaaaaaaaaaaa-1111", "sk-ant-api03-bbbbbbbbbbbb-2222"];
    writeFileSync(USAGE_FILE, JSON.stringify({ records: [{ ...usage(1), timestamp: localIso(), prompt_preview: "before keys" }] }));
    recordUsage({ ...usage(0.25), apiKey: a });
    recordUsage({ ...usage(0.5), session_id: "t", apiKey: b });
    expect(getMonthSpent()).toBeCloseTo(1.75);
    expect(getMonthSpent(new Date(), a)).toBeCloseTo(0.25);
    expect(spendOnKey(b, "t")).toEqual({ key: maskApiKey(b), session: 0.5, month: 0.5 });
    expect(spendOnKey(b, "s").session).toBe(0);
    expect(spendOnKey(b, null).session).toBe(0);
    expect(loadLedger().at(-1)!.key).toBe("sk-ant-a...2222");
    expect(readFileSync(USAGE_FILE, "utf8")).not.toContain("bbbbbbbbbbbb");
  });
});

describe("sessions", () => {
  test("typed text: tool results and injected entries are not prompts", () => {
    expect(typedText("fix it")).toBe("fix it");
    expect(typedText([{ type: "text", text: "[note]" }, { type: "text", text: "typed" }])).toBe("typed");
    expect(typedText([{ type: "image" }])).toBe("(image)");
    expect(typedText([{ type: "tool_result" }])).toBeNull();
    expect(typedText("<command-name>/compact</command-name>")).toBeNull();
    expect(typedText("[Request interrupted by user]")).toBeNull();
  });
});

describe("skills", () => {
  test("reads name and description from frontmatter, else the first prose line", () => {
    const dir = mkdtempSync(join(tmpdir(), "skill-"));
    writeFileSync(join(dir, "SKILL.md"), '---\nname: "pretty"\ndescription: Does things\n---\n# Title\n');
    expect(parseSkillMetadata(dir)).toMatchObject({ name: "pretty", description: "Does things" });
    writeFileSync(join(dir, "SKILL.md"), "# Title\n\nFirst line of prose.\n");
    expect(parseSkillMetadata(dir).description).toBe("First line of prose.");
  });

  test("a narrow table cuts no heading or path: a grid down to 41 columns, then a list", () => {
    const source = "/opt/shared/team/.agents/skills";
    const skills = { deploy: { name: "deploy", description: "Ship it", source } } as any;
    const grid = renderSkillsTable(skills, 41).split("\n");
    expect(Math.max(...grid.map((l) => l.length))).toBeLessThanOrEqual(41);
    expect(grid[2]).toMatch(/│ Skill Name │ Description │ Source +│/);
    expect(grid.map((l) => l.split("│")[3]?.trim() ?? "").join("")).toContain(source);
    expect(grid.join("\n")).not.toContain("…");
    const list = renderSkillsTable(skills, 40);
    expect(list).not.toContain("┌");
    expect(list).toContain("Description: Ship it");
  });
});

describe("mcp", () => {
  test("filters by name and drops disabled servers and bookkeeping keys", () => {
    const project = mkdtempSync(join(tmpdir(), "proj-"));
    writeFileSync(join(project, ".mcp.json"), JSON.stringify({ mcpServers: { a: { command: "a" }, b: { command: "b", disabled: true }, c: { url: "http://c" } } }));
    expect(Object.keys(getActiveMcpServers(null, project))).toEqual(["a", "c"]);
    expect(Object.keys(getActiveMcpServers(["c"], project))).toEqual(["c"]);
    expect(getActiveMcpServers(null, project).a).toEqual({ command: "a" });
  });

  test("a settings file without mcpServers yields only server-shaped entries", () => {
    const project = mkdtempSync(join(tmpdir(), "proj-"));
    mkdirSync(join(project, ".claude"));
    writeFileSync(join(project, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: [] }, hooks: {}, srv: { command: "x" } }));
    expect(Object.keys(discoverAllMcpServers(project))).toEqual(["srv"]);
  });

  test("the table is a grid where it fits and a list on a phone-width terminal", () => {
    const servers = { hub: { command: "/opt/homebrew/bin/mcp-hub", args: ["serve"], _source: "~/.claude.json" } };
    for (const columns of [100, 40, 32]) {
      const lines = renderMcpTable(servers, columns).split("\n");
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(columns);
      expect(lines.some((l) => l.startsWith("┌"))).toBe(columns === 100);
      for (const value of ["hub", "/opt/homebrew/bin/mcp-hub", "serve", "~/.claude.json"]) expect(lines.join(" ")).toContain(value);
    }
  });
});

describe("agents", () => {
  test("built-ins, specs and definitions", () => {
    expect(Object.keys(BUILTIN_AGENTS)).toEqual(["coder", "architect", "reviewer", "tester", "debugger"]);
    expect(getAgentSpec("reviewer")?.tools).toEqual(["Read", "Grep", "Glob"]);
    expect(getAgentSpec("nope")).toBeUndefined();
    const defs = getAgentDefinitions("claude-sonnet-5-5");
    expect(defs.coder).toMatchObject({ model: "claude-sonnet-5-5", tools: BUILTIN_AGENTS.coder!.tools });
  });

  test("custom agents: global, then the project's files win", () => {
    writeFileSync(join(CONFIG_DIR, "agents.json"), JSON.stringify({ devops: { description: "global", prompt: "g" } }));
    const project = mkdtempSync(join(tmpdir(), "proj-"));
    mkdirSync(join(project, ".claude-agent"));
    writeFileSync(join(project, ".claude-agent", "agents.json"), JSON.stringify({ devops: { description: "local", prompt: "l", model: "haiku" } }));
    expect(loadCustomAgents().devops?.description).toBe("global");
    expect(loadCustomAgents(project).devops?.description).toBe("local");
    expect(getAgentDefinitions("m", project).devops).toMatchObject({ model: "haiku", tools: ["Read", "Write", "Edit", "Bash", "Grep", "Glob"] });
  });
});
