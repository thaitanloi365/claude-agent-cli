// The Claude Code behavior a live key switch rests on, checked against the claude this SDK
// bundles: Anthropic doesn't document that a settings change makes a running claude ask its
// apiKeyHelper again. If a Claude Code update stops it, these fail; sessions then still move
// on the helper's refresh time.
import { afterAll, describe, expect, test } from "bun:test";
import { query, type Options, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const seen: string[] = []; // each model request's x-api-key, in order
const api = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    if (new URL(req.url).pathname.startsWith("/v1/messages")) seen.push(req.headers.get("x-api-key") ?? "");
    const error = { type: "error", error: { type: "invalid_request_error", message: "fake" } };
    return Response.json(error, { status: 400 });
  },
});
afterAll(() => api.stop(true));

/** A running claude on the fake API, its key from `cat <file>`. */
function claude(extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cagent-keyswitch-"));
  const keyFile = join(dir, "key");
  const apiKeyHelper = `cat '${keyFile}'`;
  const pending: SDKUserMessage[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  const input: AsyncIterable<SDKUserMessage> = {
    async *[Symbol.asyncIterator]() {
      while (!closed) {
        const next = pending.shift();
        if (next) yield next;
        else await new Promise<void>((done) => (wake = done));
      }
    },
  };
  const options: Options = {
    cwd: dir,
    model: "claude-haiku-5-5",
    settingSources: [],
    settings: { apiKeyHelper },
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ANTHROPIC_BASE_URL: api.url.origin,
      CLAUDE_CONFIG_DIR: join(dir, "claude"),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      ...extraEnv,
    },
  };
  const q = query({ prompt: input, options });
  let results = 0;
  void (async () => {
    for await (const m of q as AsyncIterable<SDKMessage>) if (m.type === "result") results++;
  })();
  return {
    q,
    apiKeyHelper,
    setKey: (key: string) => writeFileSync(keyFile, `${key}\n`),
    /** Sends one message and waits for its turn to end; the keys its requests carried. */
    async turn(text: string): Promise<string[]> {
      const [before, from] = [results, seen.length];
      pending.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null } as SDKUserMessage);
      wake?.();
      while (results === before) await Bun.sleep(50);
      return [...new Set(seen.slice(from))];
    },
    close() {
      closed = true;
      wake?.();
      q.close();
    },
  };
}

describe("a running claude and its apiKeyHelper", () => {
  test("applyFlagSettings moves it to the new key at its next request", async () => {
    const c = claude();
    try {
      c.setKey("sk-ant-api03-KEYAAAA");
      expect(await c.turn("one")).toEqual(["sk-ant-api03-KEYAAAA"]);
      c.setKey("sk-ant-api03-KEYBBBB");
      await c.q.applyFlagSettings({ apiKeyHelper: c.apiKeyHelper });
      expect(await c.turn("two")).toEqual(["sk-ant-api03-KEYBBBB"]);
    } finally {
      c.close();
    }
  }, 60_000);

  test("without it, the key still moves after the helper's refresh time", async () => {
    const c = claude({ CLAUDE_CODE_API_KEY_HELPER_TTL_MS: "1000" });
    try {
      c.setKey("sk-ant-api03-KEYAAAA");
      expect(await c.turn("one")).toEqual(["sk-ant-api03-KEYAAAA"]);
      c.setKey("sk-ant-api03-KEYBBBB");
      await Bun.sleep(1500);
      await c.turn("two"); // may still carry A: claude serves the old key while it asks again
      expect(await c.turn("three")).toEqual(["sk-ant-api03-KEYBBBB"]);
    } finally {
      c.close();
    }
  }, 60_000);
});
