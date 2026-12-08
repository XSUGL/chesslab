import { defaultPieces } from "react-chessboard";
import type { BotLevel } from "../engine/bot";

// Background tint by strength tier: green (beginner) → blue → purple → gold → red (engine)
function tierColor(elo: number) {
  if (elo < 700) return "#5c8a3a";
  if (elo < 1300) return "#3f6f9e";
  if (elo < 1900) return "#6c4fa3";
  if (elo < 2700) return "#b0862b";
  return "#a33a33";
}

export function BotAvatar({ level, size = 56 }: { level: BotLevel; size?: number }) {
  const Piece = defaultPieces["w" + level.piece];
  return (
    <span
      className="bot-avatar"
      style={{ width: size, height: size, background: `linear-gradient(160deg, ${tierColor(level.elo)}, #1f1e1c)` }}
    >
      <Piece svgStyle={{ width: size * 0.82, height: size * 0.82 }} />
    </span>
  );
}
