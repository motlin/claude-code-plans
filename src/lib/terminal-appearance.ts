import {z} from "zod";

/**
 * Settings ▸ Code appearance ▸ Terminal colors. Like claude.ai/code, the
 * terminal follows the selected light/dark code theme by default; the local
 * Ghostty config's palette is the alternative.
 */
export const TerminalAppearanceSchema = z.enum(["code-theme", "ghostty"]);
export type TerminalAppearance = z.infer<typeof TerminalAppearanceSchema>;

export const DEFAULT_TERMINAL_APPEARANCE: TerminalAppearance = "code-theme";
