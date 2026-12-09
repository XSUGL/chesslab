import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Bot, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FolderOpen, MoveUpRight, Pencil, RefreshCw } from "lucide-react";
import { Chess } from "chess.js";
import type { Arrow } from "react-chessboard";
import { Board } from "../components/Board";
import { EvalBar, EvalGraph, MoveList } from "../components/Widgets";
import { Engine, lineToCp, type EngineLine } from "../engine/engine";
import { analyzeGame, CLASS_INFO, eloLabel, formatEval, type GameAnalysis, type MoveClass } from "../lib/analysis";
import { parseGameInput, type GameRecord } from "../lib/game";
import { GameLoader } from "./GameLoader";
import type { Nav } from "../App";

const DEPTHS = [10, 14, 18] as const;

export function Analysis({ nav, initialPgn }: { nav: Nav; initialPgn?: string }) {
  const [rec, setRec] = useState<GameRecord | null>(null);
  const [error, setError] = useState("");
  const [ply, setPly] = useState(0);
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [depth, setDepth] = useState<number>(14);
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [variation, setVariation] = useState<string[]>([]); // user's own moves from the viewed ply
  const [liveLines, setLiveLines] = useState<EngineLine[]>([]);
  const [showArrows, setShowArrows] = useState(true);

  const gameEngine = useRef<Engine | null>(null);
  const liveEngine = useRef<Engine | null>(null);
  const cancelToken = useRef<{ cancelled: boolean }>({ cancelled: false });

  useEffect(() => {
    gameEngine.current = new Engine();
    liveEngine.current = new Engine();
    return () => {
      cancelToken.current.cancelled = true;
      gameEngine.current?.terminate();
      liveEngine.current?.terminate();
    };
  }, []);

  function load(text: string) {
    try {
      const r = parseGameInput(text);
      setRec(r);
      setError("");
      setPly(0);
      setVariation([]);
      setAnalysis(null);
      cancelToken.current.cancelled = true;
      gameEngine.current?.stop();
      const black = (r.headers.Black ?? "").toLowerCase();
      setOrientation(black === "me" || black === "я" ? "black" : "white");
      return r;
    } catch (e) {
      setError("Не получилось прочитать PGN/FEN: " + (e as Error).message);
      return null;
    }
  }

  useEffect(() => {
    if (initialPgn) {
      const r = load(initialPgn);
      if (r && r.uci.length) void runAnalysis(r, depth);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPgn]);

  async function runAnalysis(r: GameRecord, d: number) {
    cancelToken.current.cancelled = true;
    const token = { cancelled: false };
    cancelToken.current = token;
    setAnalysis(null);
    setProgress({ done: 0, total: r.uci.length + 1 });
    const eng = gameEngine.current!;
    eng.stop();
    const res = await analyzeGame(eng, r, d, (done, total) => !token.cancelled && setProgress({ done, total }), token);
    if (token.cancelled || !res) return;
    setAnalysis(res);
    setProgress(null);
  }

  // Positions along the main line
  const mainFens = useMemo(() => {
    if (!rec) return [];
    const c = new Chess(rec.startFen);
    const out = [c.fen()];
    for (const u of rec.uci) {
      c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push(c.fen());
    }
    return out;
  }, [rec]);
  const mainSans = useMemo(() => {
    if (!rec) return [];
    const c = new Chess(rec.startFen);
    return rec.uci.map((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
  }, [rec]);

  const viewFen = useMemo(() => {
    if (!rec) return null;
    const c = new Chess(mainFens[ply]);
    for (const u of variation) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    return c.fen();
  }, [rec, mainFens, ply, variation]);

  // Live multi-line engine output for the viewed position
  useEffect(() => {
    if (!viewFen) return;
    const eng = liveEngine.current!;
    eng.stop();
    setLiveLines([]);
    let alive = true;
    const c = new Chess(viewFen);
    if (c.isGameOver()) return;
    const t = setTimeout(() => {
      eng.search(viewFen, { depth: 18, multipv: 3, onInfo: (l) => alive && setLiveLines(l) });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
      eng.stop();
    };
  }, [viewFen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!rec) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") {
        if (variation.length) setVariation((v) => v.slice(0, -1));
        else setPly((p) => Math.max(0, p - 1));
      }
      if (e.key === "ArrowRight" && !variation.length) setPly((p) => Math.min(rec.uci.length, p + 1));
      if (e.key === "f") setOrientation((o) => (o === "white" ? "black" : "white"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rec, variation.length]);

  if (!rec) {
    return (
      <div className="page">
        <div className="panel wide">
          <h2>Анализ партии</h2>
          <GameLoader
            onLoad={(text) => {
              const r = load(text);
              if (r && r.uci.length) void runAnalysis(r, depth);
            }}
          />
          {error && <div className="error">{error}</div>}
        </div>
      </div>
    );
  }

  const whiteToMove = new Chess(viewFen!).turn() === "w";
  const liveTop = liveLines[0];
  const liveCp = liveTop ? lineToCp(liveTop) * (whiteToMove ? 1 : -1) : analysis?.positions[ply]?.cp ?? 0;
  const liveMate = liveTop?.mate !== undefined ? liveTop.mate * (whiteToMove ? 1 : -1) : undefined;

  const movesWithClass = mainSans.map((san, i) => ({ san, classification: analysis?.moves[i]?.classification }));
  const playedMove = ply > 0 && !variation.length ? analysis?.moves[ply - 1] : undefined;
  const lastUci = variation.length ? variation[variation.length - 1] : ply > 0 ? rec.uci[ply - 1] : null;

  const arrows: Arrow[] = [];
  if (showArrows) {
    const best = liveTop?.pv[0] ?? (!variation.length ? analysis?.positions[ply]?.bestmove : null);
    if (best) arrows.push({ startSquare: best.slice(0, 2), endSquare: best.slice(2, 4), color: "rgba(129,182,76,.85)" });
  }

  const evals = analysis?.positions.map((p) => p.cp) ?? [];
  const marks =
    analysis?.moves
      .map((m, i) => ({ ply: i + 1, c: m.classification }))
      .filter((m) => m.c === "blunder" || m.c === "mistake" || m.c === "inaccuracy")
      .map((m) => ({ ply: m.ply, color: CLASS_INFO[m.c].color })) ?? [];

  const h = rec.headers;
  const startsWithBlack = new Chess(rec.startFen).turn() === "b";

  return (
    <div className="page analysis">
      <div className="board-col">
        <div className="player-bar">
          <span>
            <span className="side-dot b" /> {h.Black ?? "Чёрные"} {h.BlackElo && <span className="elo-pill">{h.BlackElo}</span>}
          </span>
          {analysis && <span className="acc-pill">{analysis.accuracy.b.toFixed(1)}%</span>}
        </div>
        <div className="board-row">
          <EvalBar cp={liveCp} mate={liveMate} orientation={orientation} />
          <Board
            id="analysis-board"
            fen={viewFen!}
            orientation={orientation}
            movable="both"
            onMove={(from, to, promo) => {
              const c = new Chess(viewFen!);
              try {
                const m = c.move({ from, to, promotion: promo });
                // Playing the actual next game move just steps forward
                if (!variation.length && rec.uci[ply] === m.lan) setPly(ply + 1);
                else setVariation((v) => [...v, m.lan]);
                return true;
              } catch {
                return false;
              }
            }}
            lastMove={lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null}
            arrows={arrows}
            badge={
              playedMove
                ? {
                    square: playedMove.uci.slice(2, 4),
                    text: CLASS_INFO[playedMove.classification].symbol,
                    color: CLASS_INFO[playedMove.classification].color,
                  }
                : null
            }
          />
        </div>
        <div className="player-bar">
          <span>
            <span className="side-dot w" /> {h.White ?? "Белые"} {h.WhiteElo && <span className="elo-pill">{h.WhiteElo}</span>}
          </span>
          {analysis && <span className="acc-pill">{analysis.accuracy.w.toFixed(1)}%</span>}
        </div>
        {analysis && <EvalGraph evals={evals} current={ply} onSelect={(p) => { setVariation([]); setPly(p); }} marks={marks} />}
      </div>

      <div className="panel">
        {progress && (
          <div className="progress">
            <div>
              Анализ… {progress.done}/{progress.total}
            </div>
            <div className="bar">
              <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          </div>
        )}

        {playedMove && (
          <div className="move-verdict" style={{ borderColor: CLASS_INFO[playedMove.classification].color }}>
            <span className="mv-dot big" style={{ background: CLASS_INFO[playedMove.classification].color }}>
              {CLASS_INFO[playedMove.classification].symbol}
            </span>
            <div>
              <b>{playedMove.san}</b> — {CLASS_INFO[playedMove.classification].label.toLowerCase()}
              {playedMove.classification !== "best" && playedMove.bestSan && (
                <div className="muted small">
                  Лучше: <b>{playedMove.bestSan}</b> · потеря шансов {playedMove.winLoss.toFixed(1)}%
                </div>
              )}
            </div>
          </div>
        )}

        {variation.length > 0 && (
          <div className="note">
            Своя линия: {variationSan(mainFens[ply], variation)}{" "}
            <button className="link" onClick={() => setVariation([])}>
              ← вернуться к партии
            </button>
          </div>
        )}

        <div className="engine-lines">
          {liveLines.length === 0 && <div className="muted small">Движок думает…</div>}
          {liveLines.map((l) => {
            const cp = lineToCp(l) * (whiteToMove ? 1 : -1);
            const mate = l.mate !== undefined ? l.mate * (whiteToMove ? 1 : -1) : undefined;
            return (
              <div className="eline" key={l.multipv}>
                <span className={"eval-chip " + (cp >= 0 ? "w" : "b")}>{formatEval(cp, mate)}</span>
                <span className="pv">{pvToSan(viewFen!, l.pv.slice(0, 8))}</span>
              </div>
            );
          })}
          {liveLines[0] && <div className="muted tiny">глубина {liveLines[0].depth}</div>}
        </div>

        <MoveList
          moves={movesWithClass}
          current={variation.length ? -1 : ply}
          onSelect={(p) => {
            setVariation([]);
            setPly(p);
          }}
          startsWithBlack={startsWithBlack}
        />
        <div className="nav-btns">
          <button className="btn" onClick={() => { setVariation([]); setPly(0); }}><ChevronsLeft size={18} /></button>
          <button className="btn" onClick={() => (variation.length ? setVariation((v) => v.slice(0, -1)) : setPly((p) => Math.max(0, p - 1)))}><ChevronLeft size={18} /></button>
          <button className="btn" onClick={() => { setVariation([]); setPly((p) => Math.min(rec.uci.length, p + 1)); }}><ChevronRight size={18} /></button>
          <button className="btn" onClick={() => { setVariation([]); setPly(rec.uci.length); }}><ChevronsRight size={18} /></button>
        </div>

        {analysis && <Summary a={analysis} white={h.White ?? "Белые"} black={h.Black ?? "Чёрные"} />}

        <div className="controls">
          <button className="btn" onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}>
            <ArrowUpDown size={15} /> Развернуть
          </button>
          <button className={"btn" + (showArrows ? " on" : "")} onClick={() => setShowArrows((s) => !s)}>
            <MoveUpRight size={15} /> Стрелки
          </button>
          <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} title="Глубина анализа">
            {DEPTHS.map((d) => (
              <option key={d} value={d}>
                Глубина {d}
              </option>
            ))}
          </select>
          <button className="btn" onClick={() => runAnalysis(rec, depth)} disabled={!rec.uci.length}>
            <RefreshCw size={15} /> Переанализировать
          </button>
          <button className="btn" onClick={() => nav("play", { fen: viewFen! })}>
            <Bot size={15} /> Играть отсюда
          </button>
          <button className="btn" onClick={() => nav("editor", { fen: viewFen! })}>
            <Pencil size={15} /> В редактор
          </button>
          <button className="btn" onClick={() => { cancelToken.current.cancelled = true; setRec(null); setAnalysis(null); setProgress(null); }}>
            <FolderOpen size={15} /> Другая партия
          </button>
        </div>
        <div className="muted tiny">FEN: {viewFen}</div>
      </div>
    </div>
  );
}

function pvToSan(fen: string, pv: string[]) {
  const c = new Chess(fen);
  const out: string[] = [];
  for (const u of pv) {
    try {
      const num = c.turn() === "w" ? `${c.moveNumber()}. ` : out.length === 0 ? `${c.moveNumber()}… ` : "";
      out.push(num + c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
    } catch {
      break;
    }
  }
  return out.join(" ");
}

function variationSan(fen: string, uci: string[]) {
  return pvToSan(fen, uci);
}

function Summary({ a, white, black }: { a: GameAnalysis; white: string; black: string }) {
  const order: MoveClass[] = ["best", "excellent", "good", "inaccuracy", "mistake", "blunder"];
  return (
    <div className="summary">
      <table>
        <thead>
          <tr>
            <th></th>
            <th>{white}</th>
            <th>{black}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="acc-row">
            <td>Точность</td>
            <td>{a.accuracy.w.toFixed(1)}</td>
            <td>{a.accuracy.b.toFixed(1)}</td>
          </tr>
          <tr>
            <td title="Приблизительная оценка по точности ходов. Выше 3000 она не различает силу: проверяющий движок сам слабее.">Рейтинг партии ≈</td>
            <td>{eloLabel(a.estElo.w)}</td>
            <td>{eloLabel(a.estElo.b)}</td>
          </tr>
          {order.map((k) => (
            <tr key={k}>
              <td>
                <span className="mv-dot" style={{ background: CLASS_INFO[k].color }}>
                  {CLASS_INFO[k].symbol}
                </span>
                {CLASS_INFO[k].label}
              </td>
              <td>{a.counts.w[k]}</td>
              <td>{a.counts.b[k]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

