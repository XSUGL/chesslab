import type { Arrow } from "react-chessboard";
import type { CSSProperties } from "react";

const RU: Record<string, string> = { K: "Кр", Q: "Ф", R: "Л", B: "С", N: "К" };
/** Nf3 → Кf3: the course writes moves the Russian way. */
export const ruSan = (san: string) => san.replace(/[KQRBN]/g, (c) => RU[c]);

/** Course text: **bold** is the only markup. */
export function Rich({ text }: { text: string }) {
  return <>{text.split("**").map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}</>;
}

export const GREEN = "rgba(129,182,76,.9)";
export const RED = "rgba(230,60,50,.85)";
export const BLUE = "rgba(0,160,255,.85)";

/** "e2e4" → green arrow, "!e2e4" → red arrow. */
export function toArrows(list: string[] = []): Arrow[] {
  return list.map((a) => {
    const red = a.startsWith("!");
    const u = red ? a.slice(1) : a;
    return { startSquare: u.slice(0, 2), endSquare: u.slice(2, 4), color: red ? RED : GREEN };
  });
}

const ring = (color: string): CSSProperties => ({ boxShadow: `inset 0 0 0 4px ${color}` });
export function toMarks(list: string[] = [], color = "rgba(255,200,40,.95)"): Record<string, CSSProperties> {
  return Object.fromEntries(list.map((s) => [s, ring(color)]));
}
