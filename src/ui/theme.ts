/** Claude Code's theme colours, dark or light; setTheme picks one before anything is drawn. */

const DARK = {
  light: false,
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

export const theme = { ...DARK };

export function setTheme(light: boolean): void {
  Object.assign(theme, light ? LIGHT : DARK);
}

/** Whether a Claude Code theme name is a light one. "auto" reads the terminal's background from COLORFGBG, as Claude Code
 * does when the terminal hasn't told it; shortcut: Claude Code also asks the terminal (OSC 11), cagent falls back to dark. */
export function isLight(name: string | null | undefined, colorfgbg = process.env.COLORFGBG): boolean {
  if (name !== "auto") return Boolean(name?.startsWith("light"));
  const bg = Number(colorfgbg?.split(";").at(-1) || NaN);
  return Number.isInteger(bg) && bg > 6 && bg <= 15 && bg !== 8; // 0 to 6 and 8 are dark backgrounds
}
