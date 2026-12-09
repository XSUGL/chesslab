import { Chess } from "chess.js";
import { Engine, lineToCp } from "../engine/engine";

export type MoveClass = "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder";

export const CLASS_INFO: Record<MoveClass, { label: string; color: string; symbol: string }> = {
  best: { label: "Лучший", color: "#81b64c", symbol: "★" },
  excellent: { label: "Отличный", color: "#5d9e3a", symbol: "!" },
  good: { label: "Хороший", color: "#77915f", symbol: "✓" },
  inaccuracy: { label: "Неточность", color: "#f7c631", symbol: "?!" },
  mistake: { label: "Ошибка", color: "#ffa459", symbol: "?" },
  blunder: { label: "Зевок", color: "#fa412d", symbol: "??" },
};

export type PositionEval = {
  fen: string;
  /** Evaluation in centipawns from White's point of view (mates as ±100000-ish). */
  cp: number;
  mate?: number; // from White's POV
  bestmove: string | null;
  pv: string[];
};

export type AnalyzedMove = {
  san: string;
  uci: string;
  color: "w" | "b";
  fenBefore: string;
  fenAfter: string;
  classification: MoveClass;
  winLoss: number;
  accuracy: number;
  bestSan: string | null;
  bestUci: string | null;
};

export type GameAnalysis = {
  positions: PositionEval[];
  moves: AnalyzedMove[];
  accuracy: { w: number; b: number };
  estElo: { w: number; b: number };
  counts: { w: Record<MoveClass, number>; b: Record<MoveClass, number> };
};

/** Lichess win-probability model: centipawns (White POV) -> White's win chance 0..100. */
export function winPct(cp: number): number {
  const c = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function classify(winLoss: number, isBest: boolean): MoveClass {
  if (isBest || winLoss < 0.5) return "best";
  if (winLoss < 2) return "excellent";
  if (winLoss < 5) return "good";
  if (winLoss < 10) return "inaccuracy";
  if (winLoss < 20) return "mistake";
  return "blunder";
}

export function moveAccuracy(winLoss: number) {
  const a = 103.1668100711649 * Math.exp(-0.04354415386753951 * winLoss) - 3.166924740191411;
  return Math.max(0, Math.min(100, a + 1)); // +1 uncertainty bonus, as lichess does
}

function gameAccuracy(accs: number[]) {
  if (!accs.length) return 0;
  const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
  const harmonic = accs.length / accs.reduce((a, b) => a + 1 / Math.max(b, 1), 0);
  return (mean + harmonic) / 2;
}

/** Very rough "performance rating" from accuracy (for fun, not science). */
export function accuracyToElo(acc: number): number {
  const pts: [number, number][] = [
    [0, 100], [40, 300], [55, 600], [65, 900], [72, 1200], [78, 1500],
    [83, 1800], [87, 2100], [91, 2400], [94, 2700], [97, 3000], [100, 3200],
  ];
  for (let i = 1; i < pts.length; i++) {
    if (acc <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return Math.round((y0 + ((acc - x0) / (x1 - x0)) * (y1 - y0)) / 50) * 50;
    }
  }
  return 3200;
}

/** The accuracy scale can't tell the strongest players apart, so it stops at "3000+". */
export const eloLabel = (elo: number) => (elo >= 3000 ? "3000+" : String(elo));

export function uciToSan(fen: string, uci: string | null): string | null {
  if (!uci) return null;
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return m.san;
  } catch {
    return null;
  }
}

export async function evaluatePosition(engine: Engine, fen: string, depth: number): Promise<PositionEval> {
  const chess = new Chess(fen);
  const whiteToMove = chess.turn() === "w";
  if (chess.isCheckmate()) {
    return { fen, cp: whiteToMove ? -100000 : 100000, mate: 0, bestmove: null, pv: [] };
  }
  if (chess.isDraw() || chess.isStalemate()) {
    return { fen, cp: 0, bestmove: null, pv: [] };
  }
  const res = await engine.search(fen, { depth, multipv: 1 });
  const line = res.lines[0];
  const stmCp = line ? lineToCp(line) : 0;
  const sign = whiteToMove ? 1 : -1;
  return {
    fen,
    cp: stmCp * sign,
    mate: line?.mate !== undefined ? line.mate * sign : undefined,
    bestmove: res.bestmove,
    pv: line?.pv ?? [],
  };
}

export async function analyzeGame(
  engine: Engine,
  pgnOrMoves: { startFen: string; uci: string[] },
  depth: number,
  onProgress: (done: number, total: number) => void,
  signal?: { cancelled: boolean },
): Promise<GameAnalysis | null> {
  const chess = new Chess(pgnOrMoves.startFen);
  const fens = [chess.fen()];
  const sans: { san: string; uci: string; color: "w" | "b" }[] = [];
  for (const u of pgnOrMoves.uci) {
    const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    sans.push({ san: m.san, uci: u, color: m.color });
    fens.push(chess.fen());
  }

  await engine.setOption("UCI_LimitStrength", false);
  const positions: PositionEval[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (signal?.cancelled) return null;
    positions.push(await evaluatePosition(engine, fens[i], depth));
    onProgress(i + 1, fens.length);
  }

  const emptyCounts = (): Record<MoveClass, number> => ({
    best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0,
  });
  const counts = { w: emptyCounts(), b: emptyCounts() };
  const accs: { w: number[]; b: number[] } = { w: [], b: [] };

  const moves: AnalyzedMove[] = sans.map((m, i) => {
    const before = positions[i];
    const after = positions[i + 1];
    const sign = m.color === "w" ? 1 : -1;
    const wpBefore = winPct(before.cp * sign);
    const wpAfter = winPct(after.cp * sign);
    const winLoss = Math.max(0, wpBefore - wpAfter);
    const isBest = before.bestmove === m.uci;
    const classification = classify(winLoss, isBest);
    const accuracy = moveAccuracy(winLoss);
    counts[m.color][classification]++;
    accs[m.color].push(accuracy);
    return {
      ...m,
      fenBefore: fens[i],
      fenAfter: fens[i + 1],
      classification,
      winLoss,
      accuracy,
      bestUci: before.bestmove,
      bestSan: uciToSan(fens[i], before.bestmove),
    };
  });

  const accuracy = { w: gameAccuracy(accs.w), b: gameAccuracy(accs.b) };
  return {
    positions,
    moves,
    accuracy,
    estElo: { w: accuracyToElo(accuracy.w), b: accuracyToElo(accuracy.b) },
    counts,
  };
}

export function formatEval(cp: number, mate?: number): string {
  if (mate !== undefined) {
    if (mate === 0) return cp > 0 ? "1-0" : "0-1";
    return (mate > 0 ? "M" : "-M") + Math.abs(mate);
  }
  const v = cp / 100;
  return (v > 0 ? "+" : "") + v.toFixed(1);
}
