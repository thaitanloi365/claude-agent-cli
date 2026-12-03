// Every test runs with a throwaway HOME, so the real ~/.claude-agent-cli (config, ledger, history) is never touched.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "cagent-test-home-")));
process.env.HOME = home;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.TMUX; // the background query asks through tmux or screen when it runs inside one
delete process.env.STY;
process.env.FORCE_COLOR = "0";

// Refuse to run at all if cagent would still write outside the throwaway home.
const { CONFIG_DIR, CLAUDE_CLI_SETTINGS, CLAUDE_CLI_CONFIG } = await import("../src/config.ts");
for (const path of [CONFIG_DIR, CLAUDE_CLI_SETTINGS, CLAUDE_CLI_CONFIG]) {
  if (!path.startsWith(home)) {
    console.error(`test setup: ${path} is outside the test home ${home}; refusing to run.`);
    process.exit(1);
  }
}
