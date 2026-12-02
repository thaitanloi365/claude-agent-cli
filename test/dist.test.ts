// dist/cli.js is committed so `npm install -g github:…` needs no build step; this keeps it in step with src/.
import { expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("dist/cli.js is built from the current source (run `make build`)", () => {
  const root = join(import.meta.dir, "..");
  const out = join(mkdtempSync(join(tmpdir(), "cagent-dist-")), "cli.js");
  const build: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.build;
  execSync(`npx ${build.replace("--outfile=dist/cli.js", `--outfile=${out}`)} --log-level=error`, { cwd: root });
  expect(readFileSync(join(root, "dist", "cli.js"), "utf8") === readFileSync(out, "utf8")).toBe(true);
});
