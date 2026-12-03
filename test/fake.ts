/** A stand-in for the SDK's query(): scripted replies to each prompt, and the control calls recorded. */
import { mock } from "bun:test";
import type { Options, SDKMessage, SDKResultMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

export function result(fields: Partial<SDKResultMessage> & Record<string, unknown> = {}): SDKResultMessage {
  return {
    type: "result",
    subtype: "success",
    duration_ms: 1000,
    duration_api_ms: 900,
    is_error: false,
    num_turns: 1,
    result: "ok",
    session_id: "s1",
    total_cost_usd: 0,
    usage: { input_tokens: 3, output_tokens: 5, cache_read_input_tokens: 7, cache_creation_input_tokens: 0 },
    ...fields,
  } as unknown as SDKResultMessage;
}

export class FakeQuery {
  sent: SDKUserMessage[] = [];
  closed = false;
  private out: SDKMessage[] = [];
  private wake?: () => void;
  interrupt = mock(async () => undefined);
  setPermissionMode = mock(async () => undefined);
  setModel = mock(async () => undefined);
  applyFlagSettings = mock(async (_settings: unknown) => undefined);
  stopTask = mock(async (_taskId: string) => undefined);
  rewindFiles = mock(async () => ({ canRewind: true }));
  initializationResult = mock(async () => ({ commands: [{ name: "compact", description: "Compact", argumentHint: "" }], models: [] }));

  constructor(
    prompt: AsyncIterable<SDKUserMessage> | string,
    public options: Options,
    reply: (message: SDKUserMessage, fake: FakeQuery) => SDKMessage[],
  ) {
    if (typeof prompt !== "string") {
      void (async () => {
        for await (const message of prompt) {
          this.sent.push(message);
          for (const m of reply(message, this)) this.emit(m);
        }
        this.emit(null); // the CLI exits once its input ends
      })();
    }
  }

  emit(message: SDKMessage | null): void {
    this.out.push(message as SDKMessage);
    this.wake?.();
  }

  close(): void {
    this.closed = true;
    this.emit(null);
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKMessage> {
    while (true) {
      while (this.out.length) {
        const next = this.out.shift();
        if (next === null) return;
        yield next!;
      }
      await new Promise<void>((done) => (this.wake = done));
    }
  }
}

/** query() that answers every prompt with `reply`; `instances` holds one FakeQuery per connection. */
export function fakeSdk(reply: (message: SDKUserMessage, fake: FakeQuery) => SDKMessage[] = () => [result()]) {
  const instances: FakeQuery[] = [];
  const query = ((params: { prompt: AsyncIterable<SDKUserMessage> | string; options: Options }) => {
    const fake = new FakeQuery(params.prompt, params.options, reply);
    instances.push(fake);
    return fake;
  }) as any;
  return { query, instances };
}

export const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms));
