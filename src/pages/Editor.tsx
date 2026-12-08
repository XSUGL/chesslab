import { useMemo, useState } from "react";
import { ArrowUpDown, Bot, Camera, Copy, Eraser, RotateCcw, Search, Trash } from "lucide-react";
import { DEFAULT_POSITION, validateFen } from "chess.js";
import { Chessboard, defaultPieces } from "react-chessboard";
import type { Nav } from "../App";
import { BOARD_THEMES, useSettings } from "../lib/settings";

type Pos = Record<string, string>; // "e4" -> "wP"

const FILES = "abcdefgh";
const PIECES = ["K", "Q", "R", "B", "N", "P"];

function placementToPos(placement: string): Pos {
  const pos: Pos = {};
  placement.split("/").forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else {
        const color = ch === ch.toUpperCase() ? "w" : "b";
        pos[FILES[f] + (8 - i)] = color + ch.toUpperCase();
        f++;
      }
    }
  });
  return pos;
}

function posToPlacement(pos: Pos): string {
  const rows: string[] = [];
  for (let r = 8; r >= 1; r--) {
    let row = "";
    let empty = 0;
    for (const f of FILES) {
      const p = pos[f + r];
      if (!p) empty++;
      else {
        if (empty) row += empty;
        empty = 0;
        row += p[0] === "w" ? p[1] : p[1].toLowerCase();
      }
    }
    rows.push(row + (empty ? empty : ""));
  }
  return rows.join("/");
}

function autoCastling(pos: Pos) {
  let c = "";
  if (pos.e1 === "wK") {
    if (pos.h1 === "wR") c += "K";
    if (pos.a1 === "wR") c += "Q";
  }
  if (pos.e8 === "bK") {
    if (pos.h8 === "bR") c += "k";
    if (pos.a8 === "bR") c += "q";
  }
  return c || "-";
}

async function fileToJpegBase64(file: File, maxSide = 1568): Promise<{ data: string; preview: string }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.9);
  return { data: url.split(",")[1], preview: url };
}

export function Editor({ nav, initialFen }: { nav: Nav; initialFen?: string }) {
  const settings = useSettings();
  const theme = BOARD_THEMES[settings.theme] ?? BOARD_THEMES.green;
  const [pos, setPos] = useState<Pos>(() => placementToPos((initialFen ?? DEFAULT_POSITION).split(" ")[0]));
  const [turn, setTurn] = useState<"w" | "b">(() => ((initialFen ?? DEFAULT_POSITION).split(" ")[1] as "w" | "b") || "w");
  const [tool, setTool] = useState<string>("wP"); // piece code or "x" (eraser) or "move"
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [fenInput, setFenInput] = useState("");
  const [photo, setPhoto] = useState<{ preview: string; status: string; error?: string; notes?: string } | null>(null);

  const fen = useMemo(() => `${posToPlacement(pos)} ${turn} ${autoCastling(pos)} - 0 1`, [pos, turn]);
  const validity = useMemo(() => validateFen(fen), [fen]);
  const kingsOk = Object.values(pos).filter((p) => p === "wK").length === 1 && Object.values(pos).filter((p) => p === "bK").length === 1;
  const valid = validity.ok && kingsOk;

  function clickSquare(square: string) {
    setPos((p) => {
      const next = { ...p };
      if (tool === "x" || next[square] === tool) delete next[square];
      else if (tool !== "move") next[square] = tool;
      return next;
    });
  }

  async function onPhoto(file: File) {
    try {
      setPhoto({ preview: "", status: "Подготовка изображения…" });
      const { data, preview } = await fileToJpegBase64(file);
      setPhoto({ preview, status: "Распознаю позицию… (10–40 сек)" });
      const r = await fetch("/api/recognize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ image: data, mediaType: "image/jpeg" }),
      });
      const res = (await r.json()) as {
        placement?: string;
        sideToMove?: "w" | "b" | "unknown";
        whiteAtBottom?: boolean;
        confidence?: string;
        notes?: string;
        error?: string;
      };
      if (!r.ok || !res.placement) throw new Error(res.error || `Ошибка ${r.status}`);
      setPos(placementToPos(res.placement));
      if (res.sideToMove === "w" || res.sideToMove === "b") setTurn(res.sideToMove);
      setOrientation(res.whiteAtBottom === false ? "black" : "white");
      const conf = { high: "высокая", medium: "средняя", low: "низкая" }[res.confidence ?? ""] ?? res.confidence;
      setPhoto({
        preview,
        status: `Готово · уверенность: ${conf}. Проверьте расстановку и поправьте, если нужно.`,
        notes: res.notes,
      });
    } catch (e) {
      setPhoto((p) => ({ preview: p?.preview ?? "", status: "", error: (e as Error).message }));
    }
  }

  const palette = (color: "w" | "b") =>
    PIECES.map((t) => {
      const code = color + t;
      const P = defaultPieces[code];
      return (
        <button key={code} className={"pal" + (tool === code ? " active" : "")} onClick={() => setTool(code)} title={code}>
          <P />
        </button>
      );
    });

  return (
    <div className="page editor">
      <div className="board-col">
        <div className="palette">{palette("b")}</div>
        <div className="board-wrap">
          <Chessboard
            options={{
              id: "editor-board",
              position: fen,
              boardOrientation: orientation,
              lightSquareStyle: { backgroundColor: theme.light },
              darkSquareStyle: { backgroundColor: theme.dark },
              allowDragOffBoard: true,
              animationDurationInMs: 0,
              onSquareClick: ({ square }) => clickSquare(square),
              onPieceDrop: ({ sourceSquare, targetSquare, piece }) => {
                setPos((p) => {
                  const next = { ...p };
                  delete next[sourceSquare];
                  if (targetSquare) next[targetSquare] = piece.pieceType;
                  return next;
                });
                return true;
              },
            }}
          />
        </div>
        <div className="palette">
          {palette("w")}
          <button className={"pal eraser" + (tool === "x" ? " active" : "")} onClick={() => setTool("x")} title="Ластик">
            <Eraser />
          </button>
        </div>
      </div>

      <div className="panel">
        <h2>Расстановка позиции</h2>
        <p className="muted small">
          Выберите фигуру и кликайте по клеткам (повторный клик — убрать). Фигуры можно перетаскивать, а утащив за доску —
          удалить.
        </p>

        <div className="photo-box">
          <label className="btn primary big file-btn">
            <Camera size={20} /> Распознать по фото
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onPhoto(f);
                e.target.value = "";
              }}
            />
          </label>
          <div className="muted tiny">Фото доски сверху или скриншот из приложения. Лучше без сильного наклона и бликов.</div>
          {photo && (
            <div className="photo-result">
              {photo.preview && <img src={photo.preview} alt="Загруженное фото" />}
              <div>
                {photo.status && <div className="small">{photo.status}</div>}
                {photo.notes && <div className="muted small">{photo.notes}</div>}
                {photo.error && <div className="error">{photo.error}</div>}
              </div>
            </div>
          )}
        </div>

        <label className="lbl">Ход</label>
        <div className="seg">
          <button className={turn === "w" ? "active" : ""} onClick={() => setTurn("w")}>
            Белых
          </button>
          <button className={turn === "b" ? "active" : ""} onClick={() => setTurn("b")}>
            Чёрных
          </button>
        </div>

        <div className="controls">
          <button className="btn" onClick={() => setPos(placementToPos(DEFAULT_POSITION.split(" ")[0]))}>
            <RotateCcw size={16} /> Начальная
          </button>
          <button className="btn" onClick={() => setPos({})}>
            <Trash size={16} /> Очистить
          </button>
          <button className="btn" onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}>
            <ArrowUpDown size={16} /> Развернуть
          </button>
        </div>

        <label className="lbl">FEN</label>
        <div className="row">
          <input className="text mono" value={fenInput || fen} onChange={(e) => setFenInput(e.target.value)} />
          <button
            className="btn"
            disabled={!fenInput}
            onClick={() => {
              const parts = fenInput.trim().split(/\s+/);
              setPos(placementToPos(parts[0]));
              if (parts[1] === "w" || parts[1] === "b") setTurn(parts[1]);
              setFenInput("");
            }}
          >
            Загрузить
          </button>
          <button className="btn" onClick={() => navigator.clipboard.writeText(fen)} title="Скопировать FEN">
            <Copy size={16} />
          </button>
        </div>

        {!valid && (
          <div className="error">
            {!kingsOk ? "Нужно ровно по одному королю каждого цвета." : `Позиция некорректна: ${validity.error}`}
          </div>
        )}

        <div className="row">
          <button className="btn primary" disabled={!valid} onClick={() => nav("play", { fen })}>
            <Bot size={16} /> Играть с ботом отсюда
          </button>
          <button className="btn primary" disabled={!valid} onClick={() => nav("analysis", { pgn: fen })}>
            <Search size={16} /> Анализ позиции
          </button>
        </div>
      </div>
    </div>
  );
}
