import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Chess } from "chess.js";
import { ArrowRight, Check, Lightbulb, RotateCcw, SkipForward, X } from "lucide-react";
import { Board } from "../components/Board";
import { lineToCp, type Engine } from "../engine/engine";
import { soundForSan } from "../lib/game";
import { BLUE, Rich } from "./Rich";
import type { Practice } from "./types";

const HOLD_MOVES = 20;
const GOALS = { win: "Цель: поставить мат", promote: "Цель: безопасно превратить пешку", draw: `Цель: продержаться ${HOLD_MOVES} ходов` };

/** Play a position out against the full-strength engine. */
export function PracticeView({ practice, engine, onDone, header }: {
  practice: Practice;
  engine: RefObject<Engine | null>;
  onDone: (ok: boolean) => void;
  header: React.ReactNode;
}) {
  const [moves, setMoves] = useState<string[]>([]);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const run = useRef(0);
  const chess = useMemo(() => {
    const c = new Chess(practice.fen);
    for (const u of moves) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    return c;
  }, [practice, moves]);
  const mine = Math.ceil(moves.length / 2);
  const history = { startFen: practice.fen, moves };

  const judge = (c: Chess, list: string[], cpForUser?: number): { ok: boolean; text: string } | null => {
    if (c.isCheckmate()) return c.turn() === practice.side ? { ok: false, text: "Вам поставили мат." } : { ok: true, text: `Мат! Ходов: ${Math.ceil(list.length / 2)}.` };
    if (c.isDraw()) {
      const why = c.isStalemate() ? "Пат" : c.isThreefoldRepetition() ? "Троекратное повторение" : c.isInsufficientMaterial() ? "Не хватает фигур для мата" : "Правило 50 ходов";
      return { ok: practice.goal === "draw", text: `${why}: ничья.` };
    }
    if (practice.goal === "draw") {
      if (cpForUser !== undefined && cpForUser < -350) return { ok: false, text: "Позиция уже проиграна. Где-то была ошибка, попробуйте ещё раз." };
      if (list.length >= HOLD_MOVES * 2) return { ok: true, text: "Вы удержали ничью!" };
    }
    if (practice.goal === "promote") {
      const l = list.at(-1);
      const userMoved = c.turn() !== practice.side;
      if (userMoved && l && /[qr]$/.test(l) && l.length === 5 && !c.moves({ verbose: true }).some((m) => m.to === l.slice(2, 4)))
        return { ok: true, text: "Пешка превратилась, дальше победа — дело техники." };
      const mat = c.board().flat().some((p) => p && p.color === practice.side && "pqr".includes(p.type) && p.type !== "r");
      if (!mat) return { ok: false, text: "Пешка потеряна, выиграть уже нельзя." };
    }
    return null;
  };

  const apply = (uci: string, cp?: number) => {
    const c = new Chess(practice.fen);
    for (const u of moves) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    soundForSan(m.san, c.isGameOver());
    const list = [...moves, uci];
    setMoves(list);
    setHint(null);
    const r = judge(c, list, cp);
    if (r) setResult(r);
  };

  // The engine's turn.
  useEffect(() => {
    const eng = engine.current;
    if (result || !eng || chess.turn() === practice.side) return;
    let alive = true;
    const started = performance.now();
    eng.stop();
    eng.search(chess.fen(), { history, depth: 14, movetime: 700 }).then(async (r) => {
      const left = 350 - (performance.now() - started);
      if (left > 0) await new Promise((f) => setTimeout(f, left));
      if (alive && r.bestmove) apply(r.bestmove, r.lines[0] ? -lineToCp(r.lines[0]) : undefined);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chess, result]);

  const restart = () => {
    run.current++;
    engine.current?.stop();
    setMoves([]);
    setResult(null);
    setHint(null);
  };
  const askHint = () => {
    const eng = engine.current;
    if (!eng) return;
    const id = run.current;
    eng.stop();
    const at = chess.fen();
    void eng.search(at, { history, depth: 18, movetime: 1200 }).then((r) => {
      if (id === run.current && at === chess.fen()) setHint(r.bestmove);
    });
  };

  const last = moves.at(-1);
  const myTurn = !result && chess.turn() === practice.side;
  return (
    <div className="page learn-run">
      <div className="board-col">
        {header}
        <div className="task-prompt"><span className={"side-dot " + practice.side} /> <Rich text={practice.text} /></div>
        <Board
          id="learn"
          fen={chess.fen()}
          orientation={practice.side === "w" ? "white" : "black"}
          movable={myTurn ? practice.side : "none"}
          onMove={(f, t, p) => {
            apply(f + t + (p ?? ""));
            return true;
          }}
          lastMove={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null}
          arrows={hint ? [{ startSquare: hint.slice(0, 2), endSquare: hint.slice(2, 4), color: BLUE }] : []}
        />
      </div>
      <div className="panel">
        <div className="note">{GOALS[practice.goal]} · ход {mine + (myTurn ? 1 : 0)}</div>
        {result && (
          <div className={"verdict " + (result.ok ? "good" : "bad")} role="status">
            <span className="verdict-ico">{result.ok ? <Check size={20} /> : <X size={20} />}</span>
            <div><b>{result.ok ? "Получилось!" : "Не получилось"}</b><p>{result.text}</p></div>
          </div>
        )}
        {!result && <p className="muted small">{myTurn ? "Ваш ход." : "Соперник думает…"}</p>}
        {result?.ok ? (
          <button className="btn primary big" onClick={() => onDone(true)}>Дальше <ArrowRight size={18} /></button>
        ) : (
          <div className="row">
            {!result && <button className="btn" onClick={askHint} disabled={!myTurn}><Lightbulb size={16} /> Подсказка</button>}
            <button className={"btn" + (result ? " primary" : "")} onClick={restart} disabled={!moves.length}><RotateCcw size={16} /> Начать заново</button>
            <button className="btn" onClick={() => onDone(false)}><SkipForward size={16} /> Пропустить</button>
          </div>
        )}
      </div>
    </div>
  );
}
