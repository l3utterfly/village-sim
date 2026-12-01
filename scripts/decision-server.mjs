/**
 * A small local server that answers decisions with the real THX-01 model, so
 * `npm run dev` in a browser gets the same answers a phone would.
 *
 *   GET  /v1/status      what `layla.classifier.decision.getStatus()` reports
 *   POST /v1/systemone   a System One request: { state, questions }
 *
 * Run it with `npm run model` from the village-sim folder. It listens on
 * localhost only. Set PORT to change the port (default 8787) and THREADS to
 * change how many CPU threads the model uses (default 4).
 */
import { createServer } from "node:http";
import { BadRequest, loadThx01, missingFiles } from "./thx01.mjs";

const PORT = Number(process.env.PORT) || 8787;
const THREADS = Number(process.env.THREADS) || 4;
const MAX_BODY_BYTES = 1_000_000;

const missing = missingFiles();
if (missing.length > 0) {
  console.error("The THX-01 model files are not in scripts/thx01. Missing:");
  for (const path of missing) console.error(`  ${path}`);
  console.error("See scripts/thx01/README.md for the expected model and tokenizer files.");
  process.exit(1);
}

console.log("Loading THX-01…");
const started = performance.now();
const thx01 = await loadThx01({ threads: THREADS });
console.log(`Loaded in ${Math.round(performance.now() - started)} ms.`);

function send(response, code, body) {
  response.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    // The dev page is served from another localhost port.
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BadRequest("request body is too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new BadRequest("request body is not JSON"));
      }
    });
    request.on("error", reject);
  });
}

/** One line per question: what was asked, what came back, and how long the model took. */
function log(body, result) {
  for (const [name, answer] of Object.entries(result.answers)) {
    const { tokens, ms } = result.details[name];
    const asked = String(body.questions[name].instructions ?? "").slice(0, 70);
    const got =
      answer.type === "noul"
        ? `yes ${answer.noul.toFixed(2)}`
        : answer.type === "choice"
          ? `${answer.choice} ${answer.probabilities[answer.choice].toFixed(2)}`
          : `score ${answer.score.toFixed(2)}`;
    console.log(`${String(Math.round(ms)).padStart(4)} ms ${String(tokens).padStart(4)} tok  ${got}  ← ${asked}`);
  }
}

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  try {
    if (request.method === "OPTIONS") return send(response, 204, {});
    if (request.method === "GET" && (path === "/" || path === "/v1/status")) {
      return send(response, 200, thx01.status);
    }
    if (request.method === "POST" && path === "/v1/systemone") {
      const body = await readJson(request);
      const result = await thx01.decide(body);
      log(body, result);
      // `inputIds` and `markerPos` are for tests; leave them out of what the page gets.
      const details = Object.fromEntries(
        Object.entries(result.details).map(([name, d]) => [name, { tokens: d.tokens, ms: d.ms }]),
      );
      return send(response, 200, { ...result, details });
    }
    return send(response, 404, { error: "not found" });
  } catch (error) {
    const bad = error instanceof BadRequest;
    if (!bad) console.error(error);
    return send(response, bad ? 400 : 500, { error: error?.message ?? String(error) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`THX-01 decision server on http://localhost:${PORT}`);
});
