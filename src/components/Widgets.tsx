import { useEffect, useRef } from "react";
import { CLASS_INFO, formatEval, winPct, type AnalyzedMove } from "../lib/analysis";

export function EvalBar({ cp, mate, orientation }: { cp: number; mate?: number; orientation: "white" | "black" }) {
  const white = winPct(cp); // 0..100 share for White
  const flipped = orientation === "black";
  const label = formatEval(cp, mate);
  return (
    <div className={"eval-bar" + (flipped ? " flipped" : "")} title={label}>
      <div className="eval-white" style={{ height: `${white}%` }} />
      <span className={"eval-label " + (cp >= 0 ? "on-white" : "on-black")}>{label.replace("+", "")}</span>
    </div>
  );
}

export type SimpleMove = { san: string; classification?: AnalyzedMove["classification"] };

export function MoveList({
  moves,
  current,
  onSelect,
  startsWithBlack = false,
}: {
  moves: SimpleMove[];
  /** Number of plies played up to the shown position (0 = start). */
  current: number;
  onSelect: (ply: number) => void;
  startsWithBlack?: boolean;
}) {
  // Keep the current move visible by scrolling the list itself — never the page
  // (scrollIntoView also scrolled the whole page down on narrow screens).
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = boxRef.current;
    const el = box?.querySelector<HTMLElement>(".mv.active");
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top + 4;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 4;
  }, [current, moves.length]);
  const rows: { no: number; w?: { m: SimpleMove; ply: number }; b?: { m: SimpleMove; ply: number } }[] = [];
  let ply = 0;
  let no = 1;
  const list = [...moves];
  if (startsWithBlack && list.length) {
    rows.push({ no, b: { m: list.shift()!, ply: ++ply } });
    no++;
  }
  while (list.length) {
    const w = list.shift()!;
    const row: (typeof rows)[number] = { no, w: { m: w, ply: ++ply } };
    if (list.length) row.b = { m: list.shift()!, ply: ++ply };
    rows.push(row);
    no++;
  }
  const cell = (c?: { m: SimpleMove; ply: number }) =>
    c ? (
      <button
        className={"mv" + (c.ply === current ? " active" : "")}
        onClick={() => onSelect(c.ply)}
      >
        {c.m.classification && (
          <span className="mv-dot" style={{ background: CLASS_INFO[c.m.classification].color }}>
            {CLASS_INFO[c.m.classification].symbol}
          </span>
        )}
        {c.m.san}
      </button>
    ) : (
      <span className="mv empty">…</span>
    );
  return (
    <div className="move-list" ref={boxRef}>
      {rows.length === 0 && <div className="muted small">Ходов пока нет</div>}
      {rows.map((r) => (
        <div className="mv-row" key={r.no}>
          <span className="mv-no">{r.no}.</span>
          {cell(r.w)}
          {cell(r.b)}
        </div>
      ))}
    </div>
  );
}

export function EvalGraph({
  evals,
  current,
  onSelect,
  marks,
}: {
  evals: number[]; // White POV centipawns per position
  current: number;
  onSelect: (ply: number) => void;
  marks?: { ply: number; color: string }[];
}) {
  const W = 600;
  const H = 110;
  const n = Math.max(1, evals.length - 1);
  const pts = evals.map((cp, i) => [(i / n) * W, H - (winPct(cp) / 100) * H] as const);
  const area = `M0,${H} ` + pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(" ") + ` L${W},${H} Z`;
  return (
    <svg
      className="eval-graph"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      onClick={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const ply = Math.round(((e.clientX - r.left) / r.width) * n);
        onSelect(Math.max(0, Math.min(evals.length - 1, ply)));
      }}
    >
      <rect x="0" y="0" width={W} height={H} fill="#312e2b" />
      <path d={area} fill="#f0f0f0" />
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="#888" strokeWidth="1" strokeDasharray="4 4" />
      {marks?.map((m) => {
        const p = pts[m.ply];
        return p ? <circle key={m.ply} cx={p[0]} cy={p[1]} r="4" fill={m.color} stroke="#000" strokeWidth="0.5" /> : null;
      })}
      {pts[current] && (
        <line x1={pts[current][0]} x2={pts[current][0]} y1="0" y2={H} stroke="#81b64c" strokeWidth="2" />
      )}
    </svg>
  );
}
