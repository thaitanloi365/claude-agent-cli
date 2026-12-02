import { describe, expect, test } from "bun:test";
import { createPermissionCallback, decide, normalizePermissionMode, type Ask } from "../src/permissions.ts";

const opts = (signal = new AbortController().signal) => ({ signal, toolUseID: "t1" }) as any;

describe("normalizePermissionMode", () => {
  test("maps friendly names to the SDK's", () => {
    expect(normalizePermissionMode(undefined)).toBe("acceptEdits");
    expect(normalizePermissionMode("bypass")).toBe("bypassPermissions");
    expect(normalizePermissionMode("ask")).toBe("default");
    expect(normalizePermissionMode("edits")).toBe("acceptEdits");
    expect(normalizePermissionMode("dont_ask")).toBe("dontAsk");
    expect(normalizePermissionMode("plan")).toBe("plan");
    expect(normalizePermissionMode("auto")).toBe("auto");
  });
});

describe("decide", () => {
  test("accept edits allows edits and reads, asks for the rest", () => {
    for (const tool of ["Edit", "Write", "Read", "Grep", "Glob", "Skill"]) expect(decide("acceptEdits", tool, new Set(), true)?.behavior).toBe("allow");
    expect(decide("acceptEdits", "Bash", new Set(), true)).toBeUndefined();
  });

  test("plan mode allows reads only", () => {
    expect(decide("plan", "Read", new Set(), true)?.behavior).toBe("allow");
    expect(decide("plan", "Edit", new Set(), true)).toMatchObject({ behavior: "deny", interrupt: false });
  });

  test("dontAsk denies, and no terminal denies", () => {
    expect(decide("dontAsk", "Bash", new Set(), true)?.behavior).toBe("deny");
    expect(decide("default", "Bash", new Set(), false)?.behavior).toBe("deny");
  });

  test("bypass still asks when the CLI asks (a hook or ask rule)", () => {
    expect(decide("bypassPermissions", "Bash", new Set(), true)).toBeUndefined();
  });
});

describe("createPermissionCallback", () => {
  const callback = (answers: string[], mode = "default") => {
    const asked: string[] = [];
    const ask: Ask = async (r) => {
      asked.push(r.toolName);
      return answers.shift() as any;
    };
    return { cb: createPermissionCallback(() => mode, ask), asked };
  };

  test("yes allows once", async () => {
    const { cb, asked } = callback(["y", "y"]);
    expect((await cb("Bash", {}, opts()))!.behavior).toBe("allow");
    expect((await cb("Bash", {}, opts()))!.behavior).toBe("allow");
    expect(asked).toEqual(["Bash", "Bash"]);
  });

  test("always allows the tool for the session and tells the CLI", async () => {
    const { cb, asked } = callback(["a"]);
    const first = await cb("Bash", {}, opts());
    expect(first).toMatchObject({ behavior: "allow", updatedPermissions: [{ type: "addRules", rules: [{ toolName: "Bash" }], behavior: "allow", destination: "session" }] });
    expect((await cb("Bash", {}, opts()))!.behavior).toBe("allow");
    expect(asked).toEqual(["Bash"]);
  });

  test("no denies; stop denies and interrupts", async () => {
    const { cb } = callback(["d", "c"]);
    expect(await cb("Bash", {}, opts())).toMatchObject({ behavior: "deny", interrupt: false });
    expect(await cb("Bash", {}, opts())).toMatchObject({ behavior: "deny", interrupt: true });
  });

  test("parallel questions wait their turn, and an 'always' answers the ones waiting", async () => {
    const { cb, asked } = callback(["a"]);
    const results = await Promise.all([cb("Bash", {}, opts()), cb("Bash", {}, opts())]);
    expect(results.map((r) => r!.behavior)).toEqual(["allow", "allow"]);
    expect(asked).toEqual(["Bash"]);
  });

  test("an aborted request is denied without asking", async () => {
    const { cb, asked } = callback(["y"]);
    const controller = new AbortController();
    controller.abort();
    expect(await cb("Bash", {}, opts(controller.signal))).toMatchObject({ behavior: "deny", interrupt: true });
    expect(asked).toEqual([]);
  });

  test("the mode is read on every call", async () => {
    let mode = "plan";
    const cb = createPermissionCallback(() => mode, async () => "y");
    expect((await cb("Edit", {}, opts()))!.behavior).toBe("deny");
    mode = "acceptEdits";
    expect((await cb("Edit", {}, opts()))!.behavior).toBe("allow");
  });
});
