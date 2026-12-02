/** Skill discovery, and linking your skills into cagent's own Claude home. */

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, lstatSync } from "node:fs";
import { basename, join } from "node:path";
import chalk from "chalk";
import { CLAUDE_HOME, HOME } from "./config.ts";
import { table } from "./render.ts";

export type SkillInfo = { name: string; description: string; path: string; source?: string };

export function getSkillSources(): string[] {
  const home = HOME;
  return [join(home, ".claude", "skills"), join(home, ".gemini", "config", "skills"), join(home, ".agents", "skills")];
}

const NO_DESCRIPTION = "No description provided";
const unquote = (value: string) => value.trim().replace(/^["']+|["']+$/g, "");

/** Name and description from SKILL.md frontmatter, else the first line of prose. */
export function parseSkillMetadata(skillPath: string): SkillInfo {
  let name = basename(skillPath);
  let description = NO_DESCRIPTION;
  try {
    const content = readFileSync(join(skillPath, "SKILL.md"), "utf8");
    if (content.startsWith("---")) {
      const parts = content.split("---");
      if (parts.length >= 3) {
        for (const line of parts[1]!.split("\n")) {
          if (line.startsWith("description:")) description = unquote(line.slice("description:".length));
          else if (line.startsWith("name:")) name = unquote(line.slice("name:".length)) || name;
        }
      }
    }
    if (description === NO_DESCRIPTION) {
      const line = content.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#") && !l.startsWith("---"));
      if (line) description = line.slice(0, 100);
    }
  } catch {
    // no SKILL.md: keep the folder name
  }
  return { name, description, path: skillPath };
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => !name.startsWith("."));
  } catch {
    return [];
  }
}

const realpath = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

/** Link every global skill into cagent's Claude home (never replacing one that is there). */
export function syncSkillsToClaudeHome(claudeHome = CLAUDE_HOME): string[] {
  const target = join(claudeHome, "skills");
  mkdirSync(target, { recursive: true });
  const linked: string[] = [];
  for (const dir of getSkillSources()) {
    for (const name of entries(dir)) {
      const dest = join(target, name);
      const exists = (() => {
        try {
          lstatSync(dest);
          return true;
        } catch {
          return false;
        }
      })();
      const real = realpath(join(dir, name));
      if (exists || !real) continue;
      try {
        if (existsSync(join(real, "SKILL.md")) || statSync(real).isDirectory()) {
          symlinkSync(real, dest);
          linked.push(name);
        }
      } catch {
        // unreadable entry: skip it, as before
      }
    }
  }
  return linked;
}

export function discoverAllSkills(projectRoot?: string): Record<string, SkillInfo> {
  const skills: Record<string, SkillInfo> = {};
  const scan = (dir: string, source: string) => {
    for (const name of entries(dir)) {
      const real = realpath(join(dir, name));
      if (real && existsSync(join(real, "SKILL.md"))) skills[name] = { ...parseSkillMetadata(real), source };
    }
  };
  for (const dir of getSkillSources()) scan(dir, dir);
  if (projectRoot) {
    for (const dir of [join(projectRoot, ".claude", "skills"), join(projectRoot, ".agents", "skills")]) scan(dir, `project (${basename(dir)})`);
  }
  return skills;
}

export function renderSkillsTable(skills: Record<string, SkillInfo>, columns?: number): string {
  const names = Object.keys(skills).sort();
  const rows = names.length
    ? names.map((name) => {
        const info = skills[name]!;
        const desc = info.description.length > 65 ? info.description.slice(0, 62) + "..." : info.description;
        return [chalk.bold.green(name), desc, chalk.dim((info.source ?? "").replace(HOME, "~"))];
      })
    : [["-", "No skills discovered in system or workspace", "-"]];
  return table("Available Skills", ["Skill Name", "Description", "Source"], rows, columns);
}
