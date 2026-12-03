/** Claude Code's theme colours: dark, light, and their colour-blind (daltonized) and ANSI-only kinds; setTheme picks one before
 * anything is drawn. An ANSI-only theme names the terminal's own 16 colours, as chalk and Ink call them. */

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

/** Draw in a Claude Code theme: dark, light, dark-daltonized, light-daltonized, dark-ansi, light-ansi.
 * "auto" reads the terminal's background from COLORFGBG, as Claude Code does when the terminal hasn't told it;
 * shortcut: Claude Code also asks the terminal (OSC 11), cagent falls back to dark. */
export function setTheme(name: string | null | undefined, colorfgbg = process.env.COLORFGBG): void {
  const bg = Number(colorfgbg?.split(";").at(-1) || NaN);
  const light = name === "auto" ? Number.isInteger(bg) && bg > 6 && bg <= 15 && bg !== 8 : Boolean(name?.startsWith("light")); // backgrounds 0 to 6 and 8 are dark
  const kind = name?.endsWith("-daltonized") ? "daltonized" : name?.endsWith("-ansi") ? "ansi" : "";
  const palettes = light ? { daltonized: LIGHT_DALTONIZED, ansi: LIGHT_ANSI, "": LIGHT } : { daltonized: DARK_DALTONIZED, ansi: DARK_ANSI, "": DARK };
  Object.assign(theme, palettes[kind]);
}
