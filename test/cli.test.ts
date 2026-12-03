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
