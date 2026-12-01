/**
 * Browser stand-in for the Layla host, used by `npm run dev` only.
 *
 * Decisions go to the local THX-01 server (`npm run model`), which runs the
 * same model the phone does, so villagers behave here as they will on a device.
 * If the server is not running when the page loads, decisions fall back to
 * made-up answers, and the model name in the header says so. The made-up
 * answers are worked out from the words of the question, so like the real
 * model they are the same every time for the same question.
 */
import {
  installLaylaMock,
  type LaylaApiEvent_onMakeDecisionResponse,
  type LaylaApiMakeDecision,
  type LaylaDecisionAnswer,
  type LaylaDecisionQuestion,
} from "@layla-network/sdk";

type Request = LaylaApiMakeDecision["data"];
type Response = LaylaApiEvent_onMakeDecisionResponse["data"];

const SERVER: string = import.meta.env.VITE_DECISION_SERVER ?? "http://localhost:8787";

/**
 * A desktop answers in well under 100 ms; a phone takes about 500. Each
 * decision is held back to at least this long, so the simulation is paced here
 * as it will be on a device. Set VITE_DECISION_MIN_MS=0 to see the raw speed.
 */
const MIN_DECISION_MS = Number(import.meta.env.VITE_DECISION_MIN_MS ?? 500);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let lane: Promise<unknown> = Promise.resolve();

/**
 * Answer one request at a time, each taking at least `MIN_DECISION_MS`, as the
 * host does: a request that arrives while another is being answered waits.
 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = async () => {
    const [result] = await Promise.all([work(), pause(MIN_DECISION_MS)]);
    return result;
  };
  const result = lane.then(run, run);
  lane = result.catch(() => undefined);
  return result;
}

// --- The real model, through the local server ------------------------------

async function serverStatus(): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(`${SERVER}/v1/status`, { signal: AbortSignal.timeout(1500) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function askServer(request: Request): Promise<Response> {
  let response: globalThis.Response;
  try {
    response = await fetch(`${SERVER}/v1/systemone`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: request.state, questions: request.questions }),
    });
  } catch {
    throw new Error(`The decision server at ${SERVER} stopped answering. Run "npm run model".`);
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Decision server error ${response.status}`);
  return { model: body.model, answers: body.answers, usage: body.usage };
}

// --- Made-up answers, when the server is not running ------------------------

/** A number from 0 to 1 worked out from a text: the same text always gives the same number. */
function fraction(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function spread(names: string[], seed: string): Record<string, number> {
  const weights = names.map((name) => fraction(`${seed}|${name}`) ** 2);
  const total = weights.reduce((sum, w) => sum + w, 0) || 1;
  return Object.fromEntries(names.map((name, i) => [name, weights[i] / total]));
}

function top(probabilities: Record<string, number>): [string, number] {
  return Object.entries(probabilities).reduce((best, entry) =>
    entry[1] > best[1] ? entry : best,
  );
}

function madeUpAnswer(question: LaylaDecisionQuestion, seed: string): LaylaDecisionAnswer {
  if (question.type === "noul") return { type: "noul", noul: fraction(seed) };
  if (question.type === "choice") {
    const names = Array.isArray(question.criteria)
      ? question.criteria
      : Object.keys(question.criteria);
    const probabilities = spread(names, seed);
    const [choice, confidence] = top(probabilities);
    return { type: "choice", choice, confidence, probabilities };
  }
  const levels = question.criteria.map(String);
  const probabilities = spread(
    levels.map((_, i) => String(i)),
    seed,
  );
  return {
    type: "score",
    score: Object.entries(probabilities).reduce((sum, [i, p]) => sum + Number(i) * p, 0),
    confidence: top(probabilities)[1],
    legend: Object.fromEntries(levels.map((level, i) => [String(i), level])),
    probabilities,
  };
}

async function makeUp(request: Request): Promise<Response> {
  const state = JSON.stringify(request.state);
  return {
    model: "mock",
    answers: Object.fromEntries(
      Object.entries(request.questions).map(([name, q]) => [
        name,
        madeUpAnswer(q, `${state}|${JSON.stringify(q)}`),
      ]),
    ),
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

// ---------------------------------------------------------------------------

export async function installDevMock(): Promise<void> {
  const status = await serverStatus();
  if (!status) {
    console.warn(
      `No decision server at ${SERVER}, so decisions are made up. Run "npm run model" and reload.`,
    );
  }
  installLaylaMock({
    latencyMs: 30,
    decisionModelStatus: status
      ? { ...status, provider: "THX-01 (local server)" }
      : { provider: "made-up answers (no local server)" },
    makeDecision: (request) =>
      inTurn(() => (status ? askServer(request) : makeUp(request))),
  });
}
