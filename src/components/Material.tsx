import { defaultPieces } from "react-chessboard";
import type { Chess } from "chess.js";

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const ORDER = ["q", "r", "b", "n", "p"];

/** Pieces of `color` that were captured, plus the material balance from `color`'s side. */
export function materialInfo(chess: Chess) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } } as Record<
    "w" | "b",
    Record<string, number>
  >;
  for (const row of chess.board()) for (const sq of row) if (sq && sq.type !== "k") count[sq.color][sq.type]++;
  const lost = (c: "w" | "b") => ORDER.flatMap((t) => Array(Math.max(0, START[t] - count[c][t])).fill(t) as string[]);
  const score = (c: "w" | "b") => ORDER.reduce((s, t) => s + count[c][t] * VALUE[t], 0);
  return { lost, diff: score("w") - score("b") };
}

/** Shows the pieces `side` has captured (i.e. the opponent's lost pieces) and the material edge. */
export function Captured({ chess, side }: { chess: Chess; side: "w" | "b" }) {
  const { lost, diff } = materialInfo(chess);
  const opp = side === "w" ? "b" : "w";
  const pieces = lost(opp);
  const edge = side === "w" ? diff : -diff;
  return (
    <span className="captured">
      {pieces.map((t, i) => {
        const P = defaultPieces[opp + t.toUpperCase()];
        return (
          <span key={i} className={"cap-piece" + (i > 0 && pieces[i - 1] === t ? " stacked" : "")}>
            <P />
          </span>
        );
      })}
      {edge > 0 && <span className="cap-edge">+{edge}</span>}
    </span>
  );
}
