import { Board } from "../components/Board";
import { Bot, BookOpen, Camera, ChartLine, GraduationCap, Search, SlidersHorizontal } from "lucide-react";
import type { Nav } from "../App";

const DEMO_FEN = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5";

export function Home({ nav }: { nav: Nav }) {
  return (
    <div className="page home">
      <section className="hero">
        <div className="hero-text">
          <h1>
            Шахматная <span className="accent">лаборатория</span>
          </h1>
          <p className="lead">
            Играйте с ботом любого уровня — от 250 до 3200 Elo, разбирайте партии как на chess.com и переносите позиции
            с фото прямо на доску.
          </p>
          <div className="row">
            <button className="btn primary big" onClick={() => nav("play")}>
              <Bot size={20} /> Играть с ботом
            </button>
            <button className="btn big" onClick={() => nav("analysis")}>
              <Search size={20} /> Анализ партии
            </button>
            <button className="btn big" onClick={() => nav("learn")}>
              <BookOpen size={20} /> Учиться
            </button>
          </div>
        </div>
        <div className="hero-board">
          <Board fen={DEMO_FEN} orientation="white" movable="none" arrows={[{ startSquare: "f3", endSquare: "g5", color: "rgba(129,182,76,.85)" }]} />
        </div>
      </section>

      <section className="features">
        <button className="feature wide" onClick={() => nav("learn")}>
          <div className="f-icon"><BookOpen /></div>
          <h3>Обучение от нуля</h3>
          <p>7 ступеней: от «как ходит конь» до уровня мастера. Уроки на доске, задачи с рейтингом, экзамены и повторение ошибок.</p>
        </button>
        <button className="feature" onClick={() => nav("play")}>
          <div className="f-icon"><SlidersHorizontal /></div>
          <h3>Бот с выбором Elo</h3>
          <p>14 уровней по шкале chess.com, любой рейтинг ползунком и «зона чита» с полным Stockfish. Режим «по-человечески»: ошибки, разные дебюты, время на раздумье.</p>
        </button>
        <button className="feature" onClick={() => nav("analysis")}>
          <div className="f-icon"><ChartLine /></div>
          <h3>Разбор партии</h3>
          <p>Точность, зевки и ошибки, лучшие ходы, график оценки. Импорт партий с chess.com и lichess по нику.</p>
        </button>
        <button className="feature" onClick={() => nav("editor")}>
          <div className="f-icon"><Camera /></div>
          <h3>Позиция по фото</h3>
          <p>Сфотографируйте доску или сделайте скриншот — расстановка появится на доске. Дальше играйте или анализируйте.</p>
        </button>
        <button className="feature" onClick={() => nav("play")}>
          <div className="f-icon"><GraduationCap /></div>
          <h3>Режим тренера</h3>
          <p>Оценка каждого хода, подсказки в два шага, угрозы соперника, возможность переходить после зевка. Часы и ничья.</p>
        </button>
      </section>
    </div>
  );
}
