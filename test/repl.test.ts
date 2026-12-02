import { describe, expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendHistory,
  clipboardImage,
  complete,
  gitLocation,
  IMAGE_MAX_EDGE,
  isSlashCommand,
  limitCountdown,
  loadHistory,
  matchFiles,
  runShell,
} from "../src/repl.ts";

const source = (files: string[] = []) => ({
  sdkCommands: [
    { name: "compact", description: "Compact the conversation. Keeps a summary.", argumentHint: "" },
    { name: "model", description: "dup of ours", argumentHint: "" },
  ],
  models: [],
  files: () => files,
});

describe("isSlashCommand", () => {
  test("pasted paths are prompts, not commands", () => {
    expect(isSlashCommand("/model opus")).toBe(true);
    expect(isSlashCommand("/var/folders/x.png describe this")).toBe(false);
    expect(isSlashCommand("hello /model")).toBe(false);
  });
});

describe("complete", () => {
  test("lists commands with descriptions, prefix matches first, SDK commands once", () => {
    const hits = complete("/co", source());
    expect(hits[0]!.value).toBe("/cost");
    expect(hits.map((h) => h.value)).toContain("/compact");
    expect(hits.find((h) => h.value === "/compact")!.meta).toBe("Compact the conversation");
    expect(complete("/", source()).filter((h) => h.value === "/model")).toHaveLength(1);
  });

  test("completes arguments of cagent's commands", () => {
    expect(complete("/permission pl", source())).toEqual([{ value: "plan", label: "plan", meta: "Read-only: Claude plans, nothing changes", start: 12 }]);
    expect(complete("/model ", source()).map((h) => h.value)).toEqual(["opus", "sonnet", "haiku"]);
  });

  test("completes @file mentions from the file list", () => {
    const hits = complete("look at @cal", source(["src/calc.py", "README.md", "calc.py"]));
    expect(hits.map((h) => h.value)).toEqual(["calc.py", "src/calc.py"]);
    expect(hits[0]!.start).toBe("look at @".length);
  });

  test("plain text has no menu", () => {
    expect(complete("hello", source())).toEqual([]);
  });
});

describe("matchFiles", () => {
  test("offers folders too, basename hits first", () => {
    expect(matchFiles(["src/ui/App.tsx", "src/app.ts"], "app")).toEqual(["src/app.ts", "src/ui/App.tsx"]);
    expect(matchFiles(["src/ui/App.tsx"], "ui")[0]).toBe("src/ui/");
  });
});

describe("history", () => {
  test("round-trips prompt_toolkit's file format, multi-line entries included", () => {
    const path = join(mkdtempSync(join(tmpdir(), "hist-")), "history");
    writeFileSync(path, "\n# 2026-01-01 10:00:00.1\n+older\n");
    appendHistory(path, "line one\nline two");
    expect(loadHistory(path)).toEqual(["older", "line one\nline two"]);
    expect(readFileSync(path, "utf8")).toMatch(/\n# \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+\n\+line one\n\+line two\n$/);
  });
});

describe("runShell", () => {
  test("bang command output goes to Claude next turn", async () => {
    const done = await runShell("echo hi; exit 3", tmpdir());
    expect(done.output).toBe("hi");
    expect(done.code).toBe(3);
    expect(done.note).toBe("[I ran `echo hi; exit 3` in the shell (exit code 3). Its output:]\nhi\n\n");
  });
});

describe("gitLocation", () => {
  test("names the branch, and the worktree when in a linked one", () => {
    const repo = mkdtempSync(join(tmpdir(), "repo-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "x");
    expect(gitLocation(repo)).toBe("main");
    const tree = join(repo, "..", `${repo.split("/").pop()}-feat`);
    git("worktree", "add", "-q", "-b", "feat", tree);
    expect(gitLocation(tree)).toBe(`feat (worktree ${tree.split("/").pop()})`);
    expect(gitLocation(tmpdir())).toBe("");
  });
});

describe("limitCountdown", () => {
  test("reads the latest rate-limit event", () => {
    expect(limitCountdown({ status: "allowed", resetsAt: 1000 + 2 * 3600 + 5 * 60, rateLimitType: "five_hour" }, 1000)).toBe("five hour resets in 2h 05m");
    expect(limitCountdown({ status: "allowed", resetsAt: 900 }, 1000)).toBe("");
    expect(limitCountdown(null)).toBe("");
  });
});

describe("clipboardImage", () => {
  const png = (w: number, h: number) => {
    const b = Buffer.alloc(24);
    b.write("\x89PNG", 0, "latin1");
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };

  test("shrinks only big screenshots (macOS)", () => {
    if (process.platform !== "darwin") return;
    for (const [w, shrunk] of [[3000, true], [800, false]] as const) {
      const calls: string[] = [];
      const run = mock((cmd: string, args: string[]) => {
        calls.push(cmd);
        if (cmd === "osascript") writeFileSync(args.find((a) => a.includes("POSIX file"))!.match(/POSIX file "(.+?)"/)![1]!, png(w, 100));
        return { status: 0 } as any;
      });
      expect(clipboardImage(run as any)!.subarray(0, 4).toString("latin1")).toBe("\x89PNG");
      expect(calls).toEqual(shrunk ? ["osascript", "sips"] : ["osascript"]);
    }
    expect(IMAGE_MAX_EDGE).toBe(1568);
  });

  test("no image on the clipboard gives null", () => {
    const run = mock(() => ({ status: 1, stdout: Buffer.alloc(0) }) as any);
    expect(clipboardImage(run as any)).toBeNull();
  });
});
