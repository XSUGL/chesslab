import { useEffect, useState } from "react";
import { defaultPieces } from "react-chessboard";
import { Play } from "./pages/Play";
import { Analysis } from "./pages/Analysis";
import { Editor } from "./pages/Editor";
import { Home } from "./pages/Home";
import { Learn } from "./pages/Learn";
import { SettingsMenu } from "./components/SettingsMenu";

export type Page = "home" | "play" | "learn" | "analysis" | "editor";
export type NavPayload = { fen?: string; pgn?: string; elo?: number };
export type Nav = (page: Page, payload?: NavPayload) => void;

const PAGES: { id: Page; label: string }[] = [
  { id: "play", label: "Играть" },
  { id: "learn", label: "Обучение" },
  { id: "analysis", label: "Анализ" },
  { id: "editor", label: "Расстановка" },
];

function pageFromHash(): Page {
  const h = location.hash.replace("#/", "").replace("#", "") as Page;
  return ["home", "play", "learn", "analysis", "editor"].includes(h) ? h : "home";
}

const Knight = defaultPieces.wN;

export default function App() {
  const [page, setPage] = useState<Page>(pageFromHash);
  // Each navigation with a payload gets a fresh object so pages react to it
  const [payload, setPayload] = useState<NavPayload & { n?: number }>({});

  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const nav: Nav = (p, data) => {
    setPayload({ ...(data ?? {}), n: Date.now() });
    setPage(p);
    if (location.hash !== `#/${p}`) history.pushState(null, "", `#/${p}`);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="app">
      <header className="topbar">
        <a className="logo" href="#/" onClick={(e) => { e.preventDefault(); nav("home"); }}>
          <span className="logo-icon"><Knight /></span>
          <span className="logo-text">
            Chess<span className="accent">Lab</span>
          </span>
        </a>
        <nav>
          {PAGES.map((p) => (
            <button key={p.id} className={"tab" + (page === p.id ? " active" : "")} onClick={() => nav(p.id)}>
              {p.label}
            </button>
          ))}
        </nav>
        <SettingsMenu />
      </header>
      <main>
        {page === "home" && <Home nav={nav} />}
        {page === "play" && <Play key={"play" + (payload.fen || payload.elo ? payload.n : "")} nav={nav} initialFen={payload.fen} initialElo={payload.elo} />}
        {page === "learn" && <Learn key={"learn" + payload.n} nav={nav} />}
        {page === "analysis" && <Analysis key={"an" + (payload.pgn ? payload.n : "")} nav={nav} initialPgn={payload.pgn} />}
        {page === "editor" && <Editor key={"ed" + (payload.fen ? payload.n : "")} nav={nav} initialFen={payload.fen} />}
      </main>
      <footer className="footer">
        Движок:{" "}
        <a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noreferrer">
          Stockfish.js
        </a>{" "}
        (GPLv3) · работает прямо в браузере
      </footer>
    </div>
  );
}
