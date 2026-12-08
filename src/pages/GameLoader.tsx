import { useState } from "react";
import { X } from "lucide-react";
import { deleteSavedGame, loadSavedGames, type SavedGame } from "../lib/game";

type RemoteGame = {
  pgn: string;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  result: string;
  date: number;
  timeClass?: string;
  url?: string;
};

type Tab = "paste" | "mine" | "chesscom" | "lichess";

export function GameLoader({ onLoad }: { onLoad: (pgn: string) => void }) {
  const [tab, setTab] = useState<Tab>("paste");
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<SavedGame[]>(() => loadSavedGames());
  const [user, setUser] = useState(() => localStorage.getItem("chessbot.username") ?? "");
  const [remote, setRemote] = useState<RemoteGame[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  async function fetchRemote(site: "chesscom" | "lichess") {
    if (!user.trim()) return;
    localStorage.setItem("chessbot.username", user.trim());
    setLoading(true);
    setErr("");
    setRemote(null);
    try {
      const r = await fetch(`/api/games/${site}/${encodeURIComponent(user.trim())}`);
      const data = (await r.json()) as { games?: RemoteGame[]; error?: string };
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setRemote(data.games ?? []);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="loader">
      <div className="seg">
        {(
          [
            ["paste", "PGN / FEN"],
            ["mine", "Мои партии"],
            ["chesscom", "chess.com"],
            ["lichess", "lichess"],
          ] as const
        ).map(([k, t]) => (
          <button
            key={k}
            className={tab === k ? "active" : ""}
            onClick={() => {
              setTab(k);
              setRemote(null);
              setErr("");
              if (k === "mine") setSaved(loadSavedGames());
            }}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "paste" && (
        <>
          <textarea
            className="pgn-input"
            rows={10}
            placeholder={'Вставьте PGN партии или FEN позиции\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 ...'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn primary" onClick={() => onLoad(text)} disabled={!text.trim()}>
            Анализировать
          </button>
        </>
      )}

      {tab === "mine" && (
        <div className="game-list">
          {saved.length === 0 && <div className="muted">Сыгранные с ботом партии появятся здесь.</div>}
          {saved.map((g) => (
            <div className="game-item" key={g.id}>
              <button className="game-main" onClick={() => onLoad(g.pgn)}>
                <b>{g.white}</b> — <b>{g.black}</b> <span className="res">{g.result}</span>
                <div className="muted tiny">{new Date(g.date).toLocaleString("ru-RU")}</div>
              </button>
              <button
                className="btn tiny-btn"
                title="Удалить"
                onClick={() => {
                  deleteSavedGame(g.id);
                  setSaved(loadSavedGames());
                }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {(tab === "chesscom" || tab === "lichess") && (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void fetchRemote(tab);
            }}
          >
            <input
              className="text"
              placeholder={tab === "chesscom" ? "Ник на chess.com" : "Ник на lichess"}
              value={user}
              onChange={(e) => setUser(e.target.value)}
            />
            <button className="btn primary" disabled={loading || !user.trim()}>
              {loading ? "Загрузка…" : "Найти партии"}
            </button>
          </form>
          {err && <div className="error">{err}</div>}
          {remote && remote.length === 0 && <div className="muted">Партий не найдено.</div>}
          {remote && (
            <div className="game-list">
              {remote.map((g, i) => (
                <div className="game-item" key={i}>
                  <button className="game-main" onClick={() => onLoad(g.pgn)}>
                    <b>{g.white}</b> {g.whiteElo && <span className="muted">({g.whiteElo})</span>} —{" "}
                    <b>{g.black}</b> {g.blackElo && <span className="muted">({g.blackElo})</span>}{" "}
                    <span className="res">{g.result}</span>
                    <div className="muted tiny">
                      {new Date(g.date).toLocaleString("ru-RU")} {g.timeClass && `· ${g.timeClass}`}
                    </div>
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
