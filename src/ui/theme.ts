/** Claude Code's theme colours: dark, light, and their colour-blind (daltonized) and ANSI-only kinds; setTheme picks one before
 * anything is drawn. An ANSI-only theme names the terminal's own 16 colours, as chalk and Ink call them. */

import { spawnSync } from "node:child_process";

const DARK = {
  light: false,
  daltonized: false,
  ansi: false,
  claude: "#d77757",
  shimmer: "#eb9f7f",
  permission: "#b1b9f9",
  success: "#4eba65",
  error: "#ff6b80",
  warning: "#ffc107",
  secondary: "#999999",
  subtle: "#505050",
  bash: "#fd5db1",
  plan: "#48968c",
  acceptEdits: "#af87ff",
  userBg: "#373737",
  background: "#00cccc", // the footer's background-task count
};

const LIGHT: typeof DARK = {
  light: true,
  daltonized: false,
  ansi: false,
  claude: "#d77757",
  shimmer: "#f59575",
  permission: "#5769f7",
  success: "#2c7a39",
  error: "#ab2b3f",
  warning: "#966c1e",
  secondary: "#666666",
  subtle: "#afafaf",
  bash: "#ff0087",
  plan: "#006666",
  acceptEdits: "#8700ff",
  userBg: "#f0f0f0",
  background: "#009999",
};

const DARK_DALTONIZED: typeof DARK = {
  ...DARK,
  daltonized: true,
  claude: "#ff9933",
  shimmer: "#ffb765",
  permission: "#99ccff",
  success: "#3399ff",
  error: "#ff6666",
  warning: "#ffcc00",
  bash: "#3399ff",
  plan: "#669999",
};

const LIGHT_DALTONIZED: typeof DARK = {
  ...LIGHT,
  daltonized: true,
  claude: "#ff9933",
  shimmer: "#ffb765",
  permission: "#3366ff",
  success: "#006699",
  error: "#cc0000",
  warning: "#ff9900",
  bash: "#0066cc",
  plan: "#336666",
  userBg: "#dcdcdc",
};

const DARK_ANSI: typeof DARK = {
  ...DARK,
  ansi: true,
  claude: "redBright",
  shimmer: "yellowBright",
  permission: "blueBright",
  success: "greenBright",
  error: "redBright",
  warning: "yellowBright",
  secondary: "white",
  subtle: "white",
  bash: "magentaBright",
  plan: "cyanBright",
  acceptEdits: "magentaBright",
  userBg: "blackBright",
  background: "cyanBright",
};

const LIGHT_ANSI: typeof DARK = {
  ...LIGHT,
  ansi: true,
  claude: "redBright",
  shimmer: "yellowBright",
  permission: "blue",
  success: "green",
  error: "red",
  warning: "yellow",
  secondary: "blackBright",
  subtle: "blackBright",
  bash: "magenta",
  plan: "cyan",
  acceptEdits: "magenta",
  userBg: "white",
  background: "cyan",
};

export const theme = { ...DARK };

/** Draw in a Claude Code theme: dark, light, dark-daltonized, light-daltonized, dark-ansi, light-ansi. "auto" takes the
 * terminal's background as it answered terminalBackground, else as COLORFGBG gives it, else dark, as Claude Code does. */
export function setTheme(name: string | null | undefined, colorfgbg = process.env.COLORFGBG, background?: "light" | "dark"): void {
  const bg = Number(colorfgbg?.split(";").at(-1) || NaN);
  const fromEnv = Number.isInteger(bg) && bg > 6 && bg <= 15 && bg !== 8; // backgrounds 0 to 6 and 8 are dark
  const light = name === "auto" ? (background ? background === "light" : fromEnv) : Boolean(name?.startsWith("light"));
  const kind = name?.endsWith("-daltonized") ? "daltonized" : name?.endsWith("-ansi") ? "ansi" : "";
  const palettes = light ? { daltonized: LIGHT_DALTONIZED, ansi: LIGHT_ANSI, "": LIGHT } : { daltonized: DARK_DALTONIZED, ansi: DARK_ANSI, "": DARK };
  Object.assign(theme, palettes[kind]);
}

/** Light or dark from a terminal's colour answer ("rgb:ffff/ffff/ffff", "#1e1e1e"), by Claude Code's luminance cut. */
export function backgroundOf(spec: string): "light" | "dark" | undefined {
  const rgb = /^rgba?:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i.exec(spec)?.slice(1);
  const hex = /^#((?:[0-9a-f]{3})+)$/i.exec(spec)?.[1];
  const size = (hex?.length ?? 0) / 3; // #rgb, #rrggbb, … : a third each
  const parts = rgb ?? (hex ? [hex.slice(0, size), hex.slice(size, 2 * size), hex.slice(2 * size)] : undefined);
  if (!parts) return undefined;
  const [r, g, b] = parts.map((hex) => parseInt(hex, 16) / (16 ** hex.length - 1)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? "light" : "dark";
}

const QUERY = "\x1b]11;?\x07";
const ANSWER = /\x1b\]11;([^\x07\x1b]*)(?:\x07|\x1b\\)/;
const ATTRIBUTES = /\x1b\[\?[\d;]*c/; // the device-attributes answer
/** Either answer cut off at the end of what was read: "ESC ]11;rgb:ff", "ESC ]11;…ESC", "ESC [?62;". */
const UNFINISHED = /\x1b(?:\]1?1?(?:;[^\x07\x1b]*\x1b?)?|\[\?[\d;]*)$/;

/** Whether tmux runs as iTerm2's integration (tmux -CC), where passthrough doesn't reach iTerm2. Claude Code's own test: its
 * environment, else (no TERM_PROGRAM to go by) tmux's word for it. */
export function tmuxControlMode(
  env = process.env,
  ask: () => { status: number | null; stdout: string } = () => spawnSync("tmux", ["display-message", "-p", "#{client_control_mode}"], { encoding: "utf8", timeout: 2000 }),
): boolean {
  if (!env.TMUX) return false;
  const term = env.TERM ?? "";
  if (env.TERM_PROGRAM === "iTerm.app" && !term.startsWith("screen") && !term.startsWith("tmux")) return true;
  if (env.TERM_PROGRAM) return false;
  const answer = ask(); // no tmux to run: an error, not control mode
  return answer.status === 0 && answer.stdout.trim() === "1";
}

let controlMode: boolean | undefined; // asked once, as Claude Code does

/** The multiplexer that passes a query on to the outer terminal, as Claude Code tells it: tmux or screen, not tmux -CC. */
function multiplexer(): "tmux" | "screen" | null {
  if (!process.env.TMUX && !process.env.STY) return null;
  if ((controlMode ??= tmuxControlMode())) return null;
  return process.env.TMUX ? "tmux" : "screen";
}

/** Asks the terminal for its background (OSC 11), as Claude Code does for "auto". Inside tmux or screen it first asks the
 * outer terminal through passthrough, waiting up to `muxTimeoutMs` (tmux drops it unless allow-passthrough is on). Then, or
 * else, it asks plainly with a device-attributes query after, which every terminal answers: once that answer is in, any
 * background answer is too, and none can reach the prompt later. */
export async function terminalBackground(input = process.stdin, output = process.stdout, timeoutMs = 1000, mux = multiplexer(), muxTimeoutMs = 2000): Promise<"light" | "dark" | undefined> {
  if (!input.isTTY || !output.isTTY) return undefined;
  const wasRaw = input.isRaw;
  let reply = "";
  let check = () => {};
  // Read as Ink does, on "readable": no flowing, no pause. Pausing after a flowing read leaves one pending, and then Node never
  // starts reading the terminal again for Ink's listener, so no key would arrive.
  const onReadable = () => {
    for (let chunk: Buffer | string | null; (chunk = input.read()) !== null; ) {
      reply += typeof chunk === "string" ? Buffer.from(chunk, input.readableEncoding ?? "utf8").toString("latin1") : chunk.toString("latin1");
      check();
    }
  };
  /** Resolves once `ready` holds for the reply so far, or after `ms`. */
  const until = (ready: () => boolean, ms: number) =>
    new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        check = () => {};
        resolve();
      };
      const timer = setTimeout(finish, ms);
      check = () => {
        if (ready()) finish();
      };
      check();
    });
  input.setRawMode(true);
  input.on("readable", onReadable);
  try {
    if (mux) {
      output.write(`\x1bP${mux === "tmux" ? "tmux;" : ""}${QUERY.replaceAll("\x1b", "\x1b\x1b")}\x1b\\`);
      await until(() => ANSWER.test(reply), muxTimeoutMs);
      if (ANSWER.test(reply)) return backgroundOf(ANSWER.exec(reply)![1]!);
    }
    output.write(`${QUERY}\x1b[c`);
    await until(() => ATTRIBUTES.test(reply), timeoutMs);
    // The limit cut an answer off: wait once more for its end, so neither half reaches the prompt as typed text.
    if (UNFINISHED.test(reply)) await until(() => !UNFINISHED.test(reply), timeoutMs);
    return backgroundOf(ANSWER.exec(reply)?.[1] ?? "");
  } finally {
    input.off("readable", onReadable);
    input.setRawMode(wasRaw);
    // Keys typed while asking go back to the front of stdin for Ink to read, as in Claude Code; only the answers are taken,
    // and an answer still unfinished is dropped, with its rest when that comes.
    attributes = ATTRIBUTES.exec(reply)?.[0] ?? attributes;
    const cut = UNFINISHED.exec(reply)?.[0];
    const keys = Buffer.from(reply.replace(new RegExp(ANSWER.source, "g"), "").replace(new RegExp(ATTRIBUTES.source, "g"), "").replace(UNFINISHED, ""), "latin1");
    if (keys.length) input.unshift(input.readableEncoding ? keys.toString(input.readableEncoding) : keys); // in the form Ink reads
    // Watched only when a rest can be told from keys: not the lone "\" an ST cut leaves, nor unknown device attributes.
    if (cut && !cut.endsWith("\x1b") && (!cut.startsWith("\x1b[") || attributes?.startsWith(cut))) dropRest(input, cut, keys);
  }
}

let unwatchRest = () => {}; // one stalled answer watched at a time: a newer one replaces it
let attributes: string | undefined; // the terminal's device-attributes answer, once one came whole: it sends the same each time

/** How long the rest of the stalled answer `cut` is at the start of `text`, or 0. It counts only when it ends the answer
 * into exactly a colour, or is exactly what the terminal's known device-attributes answer still lacks: no key sends that,
 * even with several keys read together. A bare end (ESC \, BEL) is also a key (Alt+\, Ctrl+G), so it passes; the prompt
 * ignores it. */
function restLength(cut: string, text: string): number {
  if (cut.startsWith("\x1b[")) {
    const missing = attributes?.startsWith(cut) ? attributes.slice(cut.length) : "";
    return missing && text.startsWith(missing) ? missing.length : 0;
  }
  const found = /^[0-9a-z:/#;]+(?:\x07|\x1b\\)/i.exec(text)?.[0];
  const spec = found ? /^\x1b\]11;([^\x07\x1b]*)/.exec(cut + found)?.[1] : undefined;
  return spec && /^(?:rgba?:[0-9a-f]{1,4}(?:\/[0-9a-f]{1,4}){2,3}|#(?:[0-9a-f]{3})+)$/i.test(spec) ? found!.length : 0; // exactly a colour
}

/** Takes the rest of a stalled answer out of what Ink reads next, whenever it comes; typed keys pass (see restLength), and
 * the keys put back before it (`given`) are not looked at. */
function dropRest(input: NodeJS.ReadStream, cut: string, given: Buffer): void {
  unwatchRest();
  const read = input.read;
  let skip: number | undefined;
  unwatchRest = () => {
    input.read = read;
    unwatchRest = () => {};
  };
  input.read = function (size?: number) {
    const chunk = read.call(input, size);
    if (chunk === null) return chunk;
    const text: string = typeof chunk === "string" ? chunk : chunk.toString("latin1");
    // The keys put back come first, in whatever form Ink reads them.
    skip ??= typeof chunk === "string" ? given.toString(input.readableEncoding ?? "utf8").length : given.length;
    const at = Math.min(skip, text.length);
    skip -= at;
    const length = restLength(cut, text.slice(at));
    if (!length) return chunk;
    unwatchRest();
    const kept = text.slice(0, at) + text.slice(at + length);
    if (!kept) return input.read(size); // nothing else came with it: the next chunk, or none yet
    return typeof chunk === "string" ? kept : Buffer.from(kept, "latin1");
  };
}

const themeListeners = new Set<() => void>();

/** Calls back when the theme changed mid-session; returns how to stop. */
export function onThemeChange(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => void themeListeners.delete(listener);
}

/** For "auto", as Claude Code does: asks the terminal to report theme changes (mode 2031), and on each report asks for its
 * background again and switches to it. Ink reads stdin with read(), which also emits "data", so the report is seen here
 * without taking it from Ink; Ink's listener is held back while asking, or the answer would reach the prompt as typed text,
 * and gets the keys typed meanwhile afterwards. Returns how to stop. */
export function watchTerminalTheme(input = process.stdin, output = process.stdout): () => void {
  if (!input.isTTY || !output.isTTY) return () => {};
  let asking = false;
  const onData = async (chunk: Buffer | string) => {
    if (asking || !/\x1b\[\?997;[12]n/.test(String(chunk))) return;
    asking = true;
    const ink = input.listeners("readable") as ((...args: unknown[]) => void)[];
    for (const listener of ink) input.off("readable", listener);
    try {
      const background = await terminalBackground(input, output);
      const light = theme.light;
      setTheme("auto", process.env.COLORFGBG, background);
      if (theme.light !== light) for (const listener of themeListeners) listener();
    } finally {
      for (const listener of ink) input.on("readable", listener);
      asking = false;
    }
  };
  input.on("data", onData);
  output.write("\x1b[?2031h");
  return () => {
    input.off("data", onData);
    output.write("\x1b[?2031l");
  };
}
