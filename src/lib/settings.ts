import { useSyncExternalStore } from "react";

export const BOARD_THEMES = {
  green: { name: "Зелёная", light: "#ebecd0", dark: "#779556" },
  brown: { name: "Дерево", light: "#f0d9b5", dark: "#b58863" },
  blue: { name: "Синяя", light: "#dee3e6", dark: "#8ca2ad" },
  purple: { name: "Фиолетовая", light: "#e8e0f0", dark: "#8b72a8" },
  gray: { name: "Графит", light: "#c9c9c9", dark: "#6e6e6e" },
} as const;
export type BoardTheme = keyof typeof BOARD_THEMES;

export type Settings = {
  theme: BoardTheme;
  sound: boolean;
  coords: boolean;
  animations: boolean;
};

const KEY = "chessbot.settings.v1";
const DEFAULTS: Settings = { theme: "green", sound: true, coords: true, animations: true };

let cache: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return DEFAULTS;
  }
}

export function getSettings() {
  return cache;
}

export function updateSettings(patch: Partial<Settings>) {
  cache = { ...cache, ...patch };
  localStorage.setItem(KEY, JSON.stringify(cache));
  for (const l of listeners) l();
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => cache,
  );
}
