import { describe, expect, test } from "bun:test";
import { TranscriptBuilder, type Item, type Live } from "../src/stream.ts";

function setup(showThinking = true) {
  const items: Item[] = [];
  const lives: Live[] = [];
  const builder = new TranscriptBuilder({ commit: (i) => items.push(i), live: (l) => lives.push(l) }, showThinking);
  return { builder, items, lives };
}

const ev = (event: any, parent: string | null = null) => ({ type: "stream_event", event, parent_tool_use_id: parent }) as any;
const assistant = (content: any[], parent: string | null = null) => ({ type: "assistant", message: { content }, parent_tool_use_id: parent }) as any;
const user = (content: any[], parent: string | null = null) => ({ type: "user", message: { content }, parent_tool_use_id: parent }) as any;

describe("TranscriptBuilder", () => {
  test("streams thinking then text live, and commits each when its block ends", () => {
    const { builder, items, lives } = setup();
    builder.handle(ev({ type: "content_block_start", content_block: { type: "thinking" } }));
    builder.handle(ev({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "\nhmm" } }));
    builder.handle(ev({ type: "content_block_stop" }));
    builder.handle(ev({ type: "content_block_start", content_block: { type: "text" } }));
    builder.handle(ev({ type: "content_block_delta", delta: { type: "text_delta", text: "Hello " } }));
    builder.handle(ev({ type: "content_block_delta", delta: { type: "text_delta", text: "world" } }));
    expect(lives.at(-1)).toEqual({ text: "Hello world", thinking: "" });
    builder.handle(ev({ type: "content_block_stop" }));
    expect(items).toEqual([
      { kind: "thinking", text: "hmm" },
      { kind: "assistant", text: "Hello world" },
    ]);
    expect(builder.streamedChars).toBe("hmm".length + "Hello world".length);
  });

  test("hidden thinking streams nothing", () => {
    const { builder, items } = setup(false);
    builder.handle(ev({ type: "content_block_start", content_block: { type: "thinking" } }));
    builder.handle(ev({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "secret" } }));
    builder.handle(ev({ type: "content_block_stop" }));
    builder.handle(assistant([{ type: "thinking", thinking: "secret" }]));
    expect(items).toEqual([]);
  });

  test("a streamed reply is not printed again when the full message arrives", () => {
    const { builder, items } = setup();
    builder.handle(ev({ type: "content_block_start", content_block: { type: "text" } }));
    builder.handle(ev({ type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } }));
    builder.handle(ev({ type: "content_block_stop" }));
    builder.handle(assistant([{ type: "text", text: "Hi" }]));
    expect(items).toEqual([{ kind: "assistant", text: "Hi" }]);
  });

  test("a reply that was not streamed is printed whole", () => {
    const { builder, items } = setup();
    builder.handle(assistant([{ type: "text", text: "Whole reply" }]));
    expect(items).toEqual([{ kind: "assistant", text: "Whole reply" }]);
  });

  test("tool calls and results carry their ids; results not right under their call name their tool", () => {
    const { builder, items } = setup();
    builder.handle(assistant([{ type: "tool_use", id: "a", name: "Read", input: { file_path: "x.py" } }, { type: "tool_use", id: "b", name: "Grep", input: { pattern: "y" } }]));
    builder.handle(user([{ type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "1\n2" }] }, { type: "tool_result", tool_use_id: "b", content: "hit", is_error: true }]));
    expect(items.map((i) => i.kind)).toEqual(["tool", "tool", "result", "result"]);
    const [, , ra, rb] = items as any[];
    expect(ra).toMatchObject({ toolUseId: "a", name: "Read", text: "1\n2", isError: false, showName: true, parentId: null });
    expect(rb).toMatchObject({ toolUseId: "b", name: "Grep", isError: true, showName: true });
  });

  test("a subagent's calls are tagged with their Task, and its prose is not shown", () => {
    const { builder, items } = setup();
    builder.handle(assistant([{ type: "text", text: "sub thinking aloud" }, { type: "tool_use", id: "s1", name: "Glob", input: {} }], "task1"));
    builder.handle(ev({ type: "content_block_start", content_block: { type: "text" } }, "task1"));
    expect(items).toEqual([{ kind: "tool", id: "s1", name: "Glob", args: {}, parentId: "task1" }]);
  });

  test("an interrupted turn's diagnostics are not shown, real errors are", () => {
    const { builder, items } = setup();
    builder.handle({ type: "result", subtype: "error_during_execution", errors: ["[ede_diagnostic] result_type=user"] } as any);
    expect(items).toEqual([]);
    builder.handle({ type: "result", subtype: "error_max_turns", errors: [] } as any);
    expect(items).toEqual([{ kind: "note", text: "✖ error_max_turns", color: "red" }]);
  });

  test("slash command output shows under the prompt", () => {
    const { builder, items } = setup();
    builder.handle({ type: "system", subtype: "local_command_output", content: "Context: 12%" } as any);
    expect(items[0]).toMatchObject({ kind: "result", text: "Context: 12%" });
  });
});
