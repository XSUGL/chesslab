import { Chess, DEFAULT_POSITION } from "chess.js";
import { getSettings } from "./settings";

export type GameRecord = {
  startFen: string;
  uci: string[];
  headers: Record<string, string>;
};

/** Parse a PGN (or a bare FEN) into a start position plus a UCI move list. */
export function parseGameInput(text: string): GameRecord {
  const t = text.trim();
  if (!t) throw new Error("Пусто");
  // Bare FEN?
  if (/^[rnbqkpRNBQKP1-8]+(\/[rnbqkpRNBQKP1-8]+){7}\s+[wb]/.test(t)) {
    new Chess(t); // validates
    return { startFen: t, uci: [], headers: {} };
  }
  const c = new Chess();
  c.loadPgn(t);
  const headers = Object.fromEntries(
    Object.entries(c.getHeaders()).filter(([, v]) => v != null && v !== "") as [string, string][],
  );
  const history = c.history({ verbose: true });
  const startFen = history.length ? history[0].before : c.fen();
  return { startFen, uci: history.map((m) => m.lan), headers };
}

export function recordToPgn(rec: GameRecord, result?: string): string {
  const c = new Chess(rec.startFen);
  for (const [k, v] of Object.entries(rec.headers)) c.setHeader(k, v);
  if (rec.startFen !== DEFAULT_POSITION) {
    c.setHeader("SetUp", "1");
    c.setHeader("FEN", rec.startFen);
  }
  for (const u of rec.uci) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  if (result) c.setHeader("Result", result);
  return c.pgn();
}

export type SavedGame = {
  id: string;
  date: number;
  pgn: string;
  white: string;
  black: string;
  result: string;
  botElo?: number;
};

const KEY = "chessbot.games.v1";

export function loadSavedGames(): SavedGame[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveGame(g: Omit<SavedGame, "id" | "date">): SavedGame {
  const full: SavedGame = { ...g, id: crypto.randomUUID(), date: Date.now() };
  const all = [full, ...loadSavedGames()].slice(0, 200);
  localStorage.setItem(KEY, JSON.stringify(all));
  return full;
}

export function deleteSavedGame(id: string) {
  localStorage.setItem(KEY, JSON.stringify(loadSavedGames().filter((g) => g.id !== id)));
}

// ---- tiny synthesized move sounds (no audio files needed) ----
let ctx: AudioContext | null = null;
export function playSound(kind: "move" | "capture" | "check" | "end") {
  if (!getSettings().sound) return;
  try {
    ctx ??= new AudioContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const freq = { move: 520, capture: 330, check: 880, end: 440 }[kind];
    osc.type = kind === "capture" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(freq, now);
    if (kind === "end") osc.frequency.linearRampToValueAtTime(220, now + 0.4);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === "end" ? 0.5 : 0.12));
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.6);
  } catch {
    /* audio not available */
  }
}

export function soundForSan(san: string, gameOver = false) {
  if (gameOver) return playSound("end");
  if (san.includes("+") || san.includes("#")) return playSound("check");
  if (san.includes("x")) return playSound("capture");
  playSound("move");
}
