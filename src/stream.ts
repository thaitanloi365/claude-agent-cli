/** Turns SDK messages into transcript items and a live (still streaming) area: the port of streaming.py. */

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { resultText } from "./render.ts";

export type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool"; id: string; name: string; args: Record<string, unknown>; parentId: string | null }
  | { kind: "result"; toolUseId: string | null; name: string; text: string; isError: boolean; showName: boolean; parentId: string | null; meta?: Record<string, any> }
  | { kind: "note"; text: string; color?: string }
  | { kind: "error"; title: string; message: string; hint?: string }
  | { kind: "ansi"; render: (columns: number) => string } // drawn again at the new width when the terminal resizes
  | { kind: "shell"; command: string; output: string; code: number }
  | { kind: "banner"; model: string; agent: string; mode: string; cwd: string };

export type Live = { text: string; thinking: string };

export interface Sink {
  commit(item: Item): void;
  live(state: Live): void;
}

/** Feeds a Sink from SDK messages. Only the main thread streams; a subagent's calls show indented, its prose not at all. */
export class TranscriptBuilder {
  private text = "";
  private thinking = "";
  private inText = false;
  private inThinking = false;
  private streamedText = false;
  private streamedThinking = false;
  private toolNames = new Map<string, string>();
  private lastCallId: string | null = null;
  /** Rough output tokens for the spinner: streamed characters / 4. */
  // shortcut: an estimate, not the API's count; read message_delta usage if the spinner must be exact.
  streamedChars = 0;

  constructor(
    private sink: Sink,
    public showThinking = true,
  ) {}

  private push(): void {
    this.sink.live({ text: this.inText ? this.text : "", thinking: this.inThinking ? this.thinking : "" });
  }

  private endThinking(): void {
    if (!this.inThinking) return;
    this.inThinking = false;
    if (this.thinking.trim()) this.sink.commit({ kind: "thinking", text: this.thinking.trim() });
    this.thinking = "";
    this.push();
  }

  private endText(): void {
    if (!this.inText) return;
    this.inText = false;
    if (this.text.trim()) this.sink.commit({ kind: "assistant", text: this.text });
    this.text = "";
    this.push();
  }

  endBlocks(): void {
    this.endThinking();
    this.endText();
  }

  private onStreamEvent(event: any): void {
    const type = event?.type;
    if (type === "content_block_start") {
      const block = event.content_block ?? {};
      if (block.type === "text") {
        this.endThinking();
        this.inText = true;
        this.streamedText = true;
        this.text = "";
      } else if (block.type === "thinking") {
        this.endText();
      } else {
        this.endBlocks();
      }
    } else if (type === "content_block_delta") {
      const delta = event.delta ?? {};
      if (delta.type === "thinking_delta" && this.showThinking) {
        let chunk: string = delta.thinking ?? "";
        if (!this.inThinking) chunk = chunk.replace(/^\n+/, "");
        if (!chunk) return;
        // The thinking header waits for real text: some models stream no thinking content.
        this.inThinking = true;
        this.streamedThinking = true;
        this.thinking += chunk;
        this.streamedChars += chunk.length;
        this.push();
      } else if (delta.type === "text_delta" && delta.text) {
        if (!this.inText) {
          this.endThinking();
          this.inText = true;
          this.streamedText = true;
        }
        this.text += delta.text;
        this.streamedChars += delta.text.length;
        this.push();
      } else if (delta.type === "input_json_delta") {
        this.streamedChars += String(delta.partial_json ?? "").length;
      }
    } else if (type === "content_block_stop" || type === "message_stop" || type === "message_delta") {
      this.endBlocks();
    }
  }

  handle(msg: SDKMessage): void {
    const sub = "parent_tool_use_id" in msg && msg.parent_tool_use_id != null;
    switch (msg.type) {
      case "stream_event":
        if (!sub) this.onStreamEvent(msg.event);
        return;
      case "assistant": {
        this.endBlocks();
        for (const block of msg.message.content as any[]) {
          if (block.type === "text" && !sub && !this.streamedText && block.text?.trim()) {
            this.sink.commit({ kind: "assistant", text: block.text });
          } else if (block.type === "thinking" && !sub && !this.streamedThinking && this.showThinking && block.thinking?.trim()) {
            this.sink.commit({ kind: "thinking", text: block.thinking.trim() });
          } else if (block.type === "tool_use") {
            this.sink.commit({ kind: "tool", id: block.id, name: block.name, args: block.input ?? {}, parentId: sub ? (msg as any).parent_tool_use_id : null });
            this.toolNames.set(block.id, block.name);
            this.lastCallId = block.id;
          }
        }
        if (!sub) {
          this.streamedText = false;
          this.streamedThinking = false;
        }
        return;
      }
      case "user": {
        const content = msg.message.content;
        if (!Array.isArray(content)) return;
        const results = (content as any[]).filter((b) => b.type === "tool_result");
        for (const block of results) {
          this.sink.commit({
            kind: "result",
            toolUseId: block.tool_use_id ?? null,
            name: this.toolNames.get(block.tool_use_id) ?? "Tool",
            text: resultText(block.content),
            isError: Boolean(block.is_error),
            // Name the tool only when its call is not the line right above.
            showName: block.tool_use_id !== this.lastCallId,
            parentId: sub ? (msg as any).parent_tool_use_id : null,
            // The CLI's own account of the call (an Edit's patch, a Write's content); one per message, so only when it is this result's.
            ...(results.length === 1 && (msg as any).tool_use_result && typeof (msg as any).tool_use_result === "object" ? { meta: (msg as any).tool_use_result } : {}),
          });
          this.lastCallId = null;
        }
        return;
      }
      case "system": {
        const m = msg as any;
        if (m.subtype === "local_command_output" && m.content) this.sink.commit({ kind: "result", toolUseId: null, name: "", text: m.content, isError: false, showName: false, parentId: null });
        else if (m.subtype === "compact_boundary") this.sink.commit({ kind: "note", text: "✻ Conversation compacted", color: "gray" });
        else if (m.subtype === "api_retry") {
          this.sink.commit({ kind: "note", text: `API error (${m.error_status ?? m.error}); retrying in ${Math.round(m.retry_delay_ms / 1000)}s · attempt ${m.attempt}/${m.max_retries}`, color: "yellow" });
        } else if (m.subtype === "informational" && m.content) {
          this.sink.commit({ kind: "note", text: m.content, color: m.level === "warning" ? "yellow" : "gray" });
        }
        return;
      }
      case "result": {
        this.endBlocks();
        const m = msg as any;
        // An interrupted turn ends as error_during_execution with only the CLI's diagnostics: nothing to show.
        const errors: string[] = Array.isArray(m.errors) ? m.errors.filter((e: string) => !String(e).startsWith("[ede_diagnostic]")) : [];
        if (m.subtype !== "success" && !m.result && (errors.length || m.subtype !== "error_during_execution")) {
          this.sink.commit({ kind: "note", text: `✖ ${errors.join("\n") || m.subtype}`, color: "red" });
        }
        return;
      }
    }
  }
}
