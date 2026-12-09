import { useMemo, useState, type CSSProperties } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard, defaultPieces, type Arrow } from "react-chessboard";
import { BOARD_THEMES, useSettings } from "../lib/settings";

export type BoardProps = {
  fen: string;
  orientation: "white" | "black";
  /** Which side the user may move: a color, both (analysis), or none. */
  movable: "w" | "b" | "both" | "none";
  onMove?: (from: string, to: string, promotion?: string) => boolean;
  lastMove?: { from: string; to: string } | null;
  arrows?: Arrow[];
  /** Small badge drawn on a square (e.g. move classification). */
  badge?: { square: string; text: string; color: string } | null;
  /** Extra square highlights (e.g. hint: "move this piece"). */
  highlights?: Record<string, CSSProperties>;
  id?: string;
  /** Replaces the usual "select a piece" behaviour of clicks (e.g. "mark the squares" exercises). */
  onSquare?: (square: string) => void;
};

export function Board({ fen, orientation, movable, onMove, lastMove, arrows, badge, highlights, id, onSquare }: BoardProps) {
  const settings = useSettings();
  const theme = BOARD_THEMES[settings.theme] ?? BOARD_THEMES.green;
  const [selected, setSelected] = useState<string | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string; color: "w" | "b" } | null>(null);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return null;
    }
  }, [fen]);

  const canMoveColor = (c: "w" | "b") =>
    !!chess && movable !== "none" && chess.turn() === c && (movable === "both" || movable === c);

  const legalTargets = useMemo(() => {
    if (!chess || !selected) return [];
    return chess.moves({ square: selected as Square, verbose: true }).map((m) => m.to as string);
  }, [chess, selected]);

  const tryMove = (from: string, to: string): boolean => {
    if (!chess || !onMove) return false;
    const moves = chess.moves({ square: from as Square, verbose: true }).filter((m) => m.to === to);
    if (!moves.length) return false;
    if (moves.some((m) => m.promotion)) {
      setPromo({ from, to, color: moves[0].color });
      return false;
    }
    return onMove(from, to);
  };

  const squareStyles: Record<string, CSSProperties> = {};
  if (lastMove) {
    squareStyles[lastMove.from] = { background: "rgba(255, 255, 51, 0.42)" };
    squareStyles[lastMove.to] = { background: "rgba(255, 255, 51, 0.42)" };
  }
  if (chess?.inCheck()) {
    const kingSq = findKing(chess, chess.turn());
    if (kingSq)
      squareStyles[kingSq] = {
        ...squareStyles[kingSq],
        background: "radial-gradient(circle, rgba(255,0,0,.85) 0%, rgba(231,0,0,.5) 35%, rgba(169,0,0,0) 75%)",
      };
  }
  for (const [sq, st] of Object.entries(highlights ?? {})) squareStyles[sq] = { ...squareStyles[sq], ...st };
  if (selected) squareStyles[selected] = { ...squareStyles[selected], background: "rgba(20, 85, 30, 0.5)" };
  for (const t of legalTargets) {
    const occupied = chess?.get(t as Square);
    squareStyles[t] = {
      ...squareStyles[t],
      background: occupied
        ? "radial-gradient(circle, transparent 58%, rgba(0,0,0,.2) 60%)"
        : "radial-gradient(circle, rgba(0,0,0,.2) 22%, transparent 24%)",
    };
  }

  const onSquareClick = ({ square, piece }: { square: string; piece: { pieceType: string } | null }) => {
    if (onSquare) return onSquare(square);
    if (selected && legalTargets.includes(square)) {
      tryMove(selected, square);
      setSelected(null);
      return;
    }
    if (piece && canMoveColor(piece.pieceType[0] as "w" | "b")) {
      setSelected(square === selected ? null : square);
    } else {
      setSelected(null);
    }
  };

  const promoPieces = ["q", "r", "b", "n"] as const;

  return (
    <div className="board-wrap">
      <Chessboard
        options={{
          id: id ?? "board",
          position: fen,
          boardOrientation: orientation,
          lightSquareStyle: { backgroundColor: theme.light },
          darkSquareStyle: { backgroundColor: theme.dark },
          lightSquareNotationStyle: { color: theme.dark },
          darkSquareNotationStyle: { color: theme.light },
          showNotation: settings.coords,
          showAnimations: settings.animations,
          squareStyles,
          arrows: arrows ?? [],
          animationDurationInMs: 180,
          allowDrawingArrows: true,
          clearArrowsOnPositionChange: true,
          canDragPiece: ({ piece }) => canMoveColor(piece.pieceType[0] as "w" | "b"),
          onPieceDrag: ({ square }) => setSelected(square),
          onPieceDrop: ({ sourceSquare, targetSquare }) => {
            setSelected(null);
            if (!targetSquare || sourceSquare === targetSquare) return false;
            return tryMove(sourceSquare, targetSquare);
          },
          onSquareClick,
          squareRenderer: badge
            ? ({ square, children }) => (
                <div style={{ position: "relative", width: "100%", height: "100%" }}>
                  {children}
                  {square === badge.square && (
                    <span className="sq-badge" style={{ background: badge.color }}>
                      {badge.text}
                    </span>
                  )}
                </div>
              )
            : undefined,
        }}
      />
      {promo && (
        <div className="promo-overlay" onClick={() => setPromo(null)}>
          <div className="promo-box" onClick={(e) => e.stopPropagation()}>
            {promoPieces.map((p) => {
              const key = promo.color + p.toUpperCase();
              const Piece = defaultPieces[key];
              return (
                <button
                  key={p}
                  className="promo-btn"
                  onClick={() => {
                    onMove?.(promo.from, promo.to, p);
                    setPromo(null);
                  }}
                >
                  <Piece />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function findKing(chess: Chess, color: "w" | "b"): string | null {
  for (const row of chess.board())
    for (const sq of row) if (sq && sq.type === "k" && sq.color === color) return sq.square;
  return null;
}
