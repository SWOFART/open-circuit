import { THEME_MODES, type ThemeMode } from "../theme/preference";
import { message } from "./messages";

export interface ThemeSwitchProps {
  readonly mode: ThemeMode;
  readonly onChange: (mode: ThemeMode) => void;
}

/**
 * The choice of theme: System (follows the operating system), Light or Dark. The mode is named
 * in words, so no meaning rests on a color or an icon.
 */
export function ThemeSwitch({ mode, onChange }: ThemeSwitchProps) {
  return (
    <label className="theme-switch">
      <span>{message("theme.label")}</span>
      <select
        aria-label={message("theme.label")}
        value={mode}
        onChange={(event) => onChange(event.target.value as ThemeMode)}
      >
        {THEME_MODES.map((value) => (
          <option key={value} value={value}>
            {message(`theme.mode.${value}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
