type AppEnv = Env;

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });

export default {
  async fetch(request, env: AppEnv) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/recognize" && request.method === "POST") {
        return await recognize(request, env);
      }
      const m = url.pathname.match(/^\/api\/games\/(chesscom|lichess)\/([A-Za-z0-9_-]{2,40})$/);
      if (m && request.method === "GET") {
        return m[1] === "chesscom" ? await chessComGames(m[2]) : await lichessGames(m[2]);
      }
      if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    } catch (e) {
      return json({ error: (e as Error).message || "Internal error" }, 500);
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<AppEnv>;

// ---------------------------------------------------------------------------
// Photo / screenshot -> position (Workers AI vision model with structured JSON output)
// ---------------------------------------------------------------------------

const POSITION_SCHEMA = {
  type: "object",
  properties: {
    is_chessboard: { type: "boolean", description: "False if the image does not show a chess position." },
    rows_as_seen: {
      type: "array",
      description:
        "Exactly 8 strings: the board's rows exactly as they appear in the image, top row first, each read left to right as seen. Do NOT rotate or reorder anything. Each string has exactly 8 characters: K Q R B N P for White pieces, k q r b n p for Black pieces, '.' for an empty square.",
      items: { type: "string" },
    },
    white_at_bottom_in_image: {
      type: "boolean",
      description: "True if White's pieces / rank 1 are at the bottom of the image.",
    },
    side_to_move: { type: "string", enum: ["w", "b", "unknown"] },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    notes: { type: "string", description: "Short note in Russian about uncertain squares, or empty." },
  },
  required: ["is_chessboard", "rows_as_seen", "white_at_bottom_in_image", "side_to_move", "confidence", "notes"],
  additionalProperties: false,
} as const;

const PROMPT = `You are reading a chess position from an image (a photo of a physical board, or a screenshot of a chess app/website).

Work carefully:
1. Find the 8x8 board.
2. Transcribe it exactly as you see it: go row by row from the top of the image to the bottom, and within each row from left to right. Do not rotate or flip anything, even if Black is at the bottom. Identify each piece type and color; distinguish bishops from pawns and queens from kings carefully. Use '.' for empty squares; every row must have exactly 8 characters.
3. Separately decide whether White is at the bottom of the image (white_at_bottom_in_image). Use coordinates printed on the board (a-h, 1-8) if visible; otherwise infer from where the white and black pieces mostly are and from pawn directions.
4. If a highlight, arrow or last-move marker suggests whose turn it is, fill side_to_move; otherwise "unknown".
If the image is not a chess position, set is_chessboard to false and rows_as_seen to eight "........" strings.`;

type Recognized = {
  is_chessboard: boolean;
  rows_as_seen: string[];
  white_at_bottom_in_image: boolean;
  side_to_move: "w" | "b" | "unknown";
  confidence: "high" | "medium" | "low";
  notes: string;
};

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type ImageType = (typeof ALLOWED_TYPES)[number];

async function recognize(request: Request, env: AppEnv) {
  const body = (await request.json().catch(() => null)) as { image?: string; mediaType?: string } | null;
  if (!body?.image || typeof body.image !== "string") return json({ error: "Нет изображения" }, 400);
  const mediaType = (ALLOWED_TYPES as readonly string[]).includes(body.mediaType ?? "")
    ? (body.mediaType as ImageType)
    : "image/jpeg";
  const data = body.image.replace(/^data:[^;]+;base64,/, "");
  if (data.length > 7_000_000) return json({ error: "Изображение слишком большое" }, 413);

  // Cloudflare Workers AI via the AI binding — no API keys needed.
  const raw = await recognizeWithWorkersAI(env, mediaType, data, WORKERS_AI_MODEL);
  if ("error" in raw) return json({ error: raw.error }, raw.status);

  let parsed: Recognized;
  try {
    parsed = JSON.parse(extractJson(raw.text));
  } catch {
    return json({ error: "Не удалось разобрать ответ модели" }, 502);
  }
  if (!parsed.is_chessboard) return json({ error: "На изображении не найдена шахматная доска" }, 422);

  // Rows come in image order; if Black is at the bottom, rotate 180° to get rank 8..1 / files a..h.
  let rows = (parsed.rows_as_seen ?? []).map((r) => normalizeRow(r));
  while (rows.length < 8) rows.push("........");
  rows = rows.slice(0, 8);
  if (parsed.white_at_bottom_in_image === false) rows = rows.reverse().map((r) => [...r].reverse().join(""));
  const placement = ranksToPlacement(rows);
  return json({
    placement,
    sideToMove: parsed.side_to_move,
    whiteAtBottom: parsed.white_at_bottom_in_image,
    confidence: parsed.confidence,
    notes: parsed.notes,
  });
}

type RawResult = { text: string } | { error: string; status: number };

// Best result in our tests among image models available on the Workers Free plan.
const WORKERS_AI_MODEL = "@cf/qwen/qwen3.8-27b";

async function recognizeWithWorkersAI(env: AppEnv, mediaType: ImageType, data: string, model: string): Promise<RawResult> {
  // The model id is newer than the generated binding types, so call through a loose signature.
  const run = env.AI.run.bind(env.AI) as unknown as (model: string, input: unknown) => Promise<unknown>;
  const out = (await run(model, {
    messages: [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${mediaType};base64,${data}`, detail: "high" } },
          { type: "text", text: PROMPT },
        ],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "chess_position", schema: POSITION_SCHEMA, strict: true },
    },
    reasoning_effort: "medium", // Qwen 3.8 accepts low / medium / xhigh
    max_completion_tokens: 16000,
  })) as {
    response?: unknown;
    choices?: { message?: { content?: string | null } }[];
  };
  const content = out?.choices?.[0]?.message?.content ?? out?.response;
  if (content == null) return { error: "Пустой ответ модели", status: 502 };
  return { text: typeof content === "string" ? content : JSON.stringify(content) };
}

/** Tolerate models that wrap JSON in prose or code fences. */
function extractJson(text: string): string {
  const t = text.trim();
  if (t.startsWith("{")) return t;
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

/** Expand FEN digit compression / junk into an 8-char row of piece letters and dots. */
function normalizeRow(raw: string): string {
  const expanded = (raw ?? "").replace(/\s/g, "").replace(/[1-8]/g, (d) => ".".repeat(Number(d)));
  const cells = [...expanded].map((ch) => (/[KQRBNPkqrbnp]/.test(ch) ? ch : ".")).slice(0, 8);
  while (cells.length < 8) cells.push(".");
  return cells.join("");
}

/** Normalise model output into a valid FEN piece-placement field. */
function ranksToPlacement(ranks: string[]): string {
  const rows: string[] = [];
  for (let i = 0; i < 8; i++) {
    const raw = (ranks[i] ?? "").replace(/\s/g, "");
    // Accept either 8-char rows or FEN-style digit compression.
    const expanded = raw.replace(/[1-8]/g, (d) => ".".repeat(Number(d)));
    const cells = [...expanded].map((ch) => (/[KQRBNPkqrbnp]/.test(ch) ? ch : ".")).slice(0, 8);
    while (cells.length < 8) cells.push(".");
    rows.push(cells.join("").replace(/\.+/g, (m) => String(m.length)));
  }
  return rows.join("/");
}

// ---------------------------------------------------------------------------
// Import recent games from chess.com / lichess (public APIs, proxied for CORS)
// ---------------------------------------------------------------------------

const UA = { "user-agent": "personal-chess-site/1.0" };

type OutGame = {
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

async function chessComGames(user: string) {
  const u = user.toLowerCase();
  const arch = await fetch(`https://api.chess.com/pub/player/${u}/games/archives`, { headers: UA });
  if (arch.status === 404) return json({ error: "Игрок не найден на chess.com" }, 404);
  if (!arch.ok) return json({ error: `chess.com ответил ${arch.status}` }, 502);
  const { archives } = (await arch.json()) as { archives: string[] };
  const games: OutGame[] = [];
  // Walk back through monthly archives until we have ~30 games
  for (const monthUrl of [...archives].reverse().slice(0, 3)) {
    const r = await fetch(monthUrl, { headers: UA });
    if (!r.ok) break;
    const d = (await r.json()) as {
      games: {
        pgn?: string;
        url: string;
        end_time: number;
        time_class: string;
        rules: string;
        white: { username: string; rating: number; result: string };
        black: { username: string; rating: number; result: string };
      }[];
    };
    for (const g of d.games.reverse()) {
      if (!g.pgn || g.rules !== "chess") continue;
      const res = g.pgn.match(/\[Result "([^"]+)"\]/)?.[1] ?? "*";
      games.push({
        pgn: g.pgn,
        white: g.white.username,
        black: g.black.username,
        whiteElo: g.white.rating,
        blackElo: g.black.rating,
        result: res,
        date: g.end_time * 1000,
        timeClass: g.time_class,
        url: g.url,
      });
    }
    if (games.length >= 30) break;
  }
  return json({ games: games.slice(0, 30) });
}

async function lichessGames(user: string) {
  const r = await fetch(
    `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=30&pgnInJson=true&clocks=false&evals=false&opening=true`,
    { headers: { ...UA, accept: "application/x-ndjson" } },
  );
  if (r.status === 404) return json({ error: "Игрок не найден на lichess" }, 404);
  if (!r.ok) return json({ error: `lichess ответил ${r.status}` }, 502);
  const text = await r.text();
  const games: OutGame[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const g = JSON.parse(line) as {
      id: string;
      variant: string;
      createdAt: number;
      speed: string;
      winner?: "white" | "black";
      status: string;
      pgn: string;
      players: {
        white: { user?: { name: string }; rating?: number; aiLevel?: number };
        black: { user?: { name: string }; rating?: number; aiLevel?: number };
      };
    };
    if (g.variant !== "standard" && g.variant !== "fromPosition") continue;
    const name = (p: { user?: { name: string }; aiLevel?: number }) =>
      p.user?.name ?? (p.aiLevel ? `Stockfish lvl ${p.aiLevel}` : "Аноним");
    games.push({
      pgn: g.pgn,
      white: name(g.players.white),
      black: name(g.players.black),
      whiteElo: g.players.white.rating,
      blackElo: g.players.black.rating,
      result: g.winner === "white" ? "1-0" : g.winner === "black" ? "0-1" : g.status === "started" ? "*" : "1/2-1/2",
      date: g.createdAt,
      timeClass: g.speed,
      url: `https://lichess.org/${g.id}`,
    });
  }
  return json({ games });
}
