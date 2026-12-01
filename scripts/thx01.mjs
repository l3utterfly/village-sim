/**
 * THX-01 in Node: the same model file, input sequence and calibration the Layla
 * app uses on a phone, so answers here match the device.
 *
 * This follows Layla's `src/services/classifier/decision-models/thx01.ts` and
 * the System One mapping in `src/services/layla-api/handlers/decision-models.ts`.
 * The input contract is in `thx01/README.md`.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-node";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "thx01");
const MODEL_PATH = join(DIR, "thx01.onnx");
const TOKENIZER_PATH = join(DIR, "tokenizer", "tokenizer.json");
const TOKENIZER_CONFIG_PATH = join(DIR, "tokenizer", "tokenizer_config.json");
const CONFIG_PATH = join(DIR, "rl_agent_config.json");

// The tokenizer's <bos>, <eos> and <mask>: [CLS], [SEP] and the option marker.
const CLS_ID = 2;
const SEP_ID = 1;
const MASK_ID = 4;
const MASK_TEXT = "<mask>";

/** Each option keeps at most this many tokens after its marker. */
const OPTION_MAX_TOKENS = 48;
/** Every question is a pass of the model, so a request may not ask more than this. */
export const MAX_QUESTIONS = 16;
/** State far longer than the model can read is cut before it is tokenized. */
const MAX_STATE_CHARS_PER_TOKEN = 16;

const QTYPE = { choice: 0, score: 1, noul: 2 };
const TEMP_MIN = 0.5;
const TEMP_MAX = 5.0;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const stripMask = (text) => text.split(MASK_TEXT).join(" ");

/** A request the caller got wrong, as opposed to a failure here. */
export class BadRequest extends Error {}

/** The files the model needs that are not in `scripts/thx01`. */
export function missingFiles() {
  return [MODEL_PATH, TOKENIZER_PATH, TOKENIZER_CONFIG_PATH, CONFIG_PATH].filter(
    (path) => !existsSync(path),
  );
}

/** System One text: a string as it is, JSON as compact JSON text, null as nothing. */
function asText(value) {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** A System One question as THX-01 reads it: its type, instructions, and option texts in order. */
function toModelQuestion(name, q) {
  const fail = (problem) => {
    throw new BadRequest(`question "${name}": ${problem}`);
  };
  if (!q || typeof q !== "object" || Array.isArray(q)) fail("must be an object");
  const instructions = asText(q.instructions);
  const criteria = q.criteria;

  if (q.type === "noul") {
    if (criteria != null && (typeof criteria !== "object" || Array.isArray(criteria))) {
      fail('"criteria" must be an object with "true" and "false"');
    }
    return {
      type: "noul",
      instructions,
      keys: ["false", "true"],
      options: [
        `false: ${asText(criteria?.false) || "no, the statement does not hold"}`,
        `true: ${asText(criteria?.true) || "yes, the statement holds"}`,
      ],
    };
  }

  if (q.type === "choice") {
    let entries;
    if (Array.isArray(criteria)) {
      entries = criteria.map((key, i) => {
        if (typeof key !== "string" || !key.trim()) fail(`option ${i} must be a name`);
        return [key, ""];
      });
    } else if (criteria && typeof criteria === "object") {
      entries = Object.entries(criteria).map(([key, text]) => [key, asText(text)]);
    } else {
      fail('"criteria" must map each option name to what it means');
    }
    if (entries.length === 0) fail("has no options");
    if (entries.some(([key]) => !key.trim())) fail("option names must not be blank");
    return {
      type: "choice",
      instructions,
      keys: entries.map(([key]) => key),
      options: entries.map(([key, text]) => (text ? `${key}: ${text}` : key)),
    };
  }

  if (q.type === "score") {
    if (!Array.isArray(criteria) || criteria.length === 0) {
      fail('"criteria" must list the levels, lowest first');
    }
    const levels = criteria.map(asText);
    if (levels.some((level) => !level.trim())) fail("levels must not be blank");
    return {
      type: "score",
      instructions,
      keys: levels.map((_, i) => String(i)),
      levels,
      options: levels.map((text, i) => `level ${i}: ${text}`),
    };
  }

  return fail('"type" must be noul, choice or score');
}

/**
 * Builds the model input: `[CLS] "<type> question: <instructions>" [SEP] [MASK] opt0 [MASK] opt1 ...
 * [SEP] state [SEP]`. The question and options share `headBudget` tokens; the state fills what is
 * left of `maxLen` and is cut from its end.
 */
export function buildSequence(headTokens, optionTokens, stateTokens, maxLen, headBudget) {
  let optIds = optionTokens.map((t) => [MASK_ID, ...t.slice(0, OPTION_MAX_TOKENS)]);
  let optBudget = headBudget - sum(optIds.map((o) => o.length));
  if (optBudget < 16) {
    const per = Math.max(4, Math.floor((headBudget - 16) / Math.max(1, optIds.length)));
    optIds = optIds.map((o) => o.slice(0, per));
    optBudget = headBudget - sum(optIds.map((o) => o.length));
  }
  const ids = [CLS_ID, ...headTokens.slice(0, Math.max(8, optBudget)), SEP_ID];
  const markers = [];
  for (const o of optIds) {
    markers.push(ids.length);
    ids.push(...o);
  }
  ids.push(SEP_ID);
  const room = Math.max(0, maxLen - ids.length - 1);
  ids.push(...stateTokens.slice(0, room), SEP_ID);
  return { inputIds: ids.slice(0, maxLen), markerPos: markers.filter((m) => m < maxLen) };
}

/** 1 - normalised entropy: 1 when one option has all the probability, 0 when it is uniform. */
function confidenceOf(p) {
  if (p.length < 2) return 1;
  const entropy = -p.reduce((acc, x) => (x > 0 ? acc + x * Math.log(x) : acc), 0);
  return Math.min(1, Math.max(0, 1 - entropy / Math.log(p.length)));
}

/** Loads the model once and keeps it in memory. */
export async function loadThx01({ threads = 4 } = {}) {
  const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  const config = {
    maxLen: raw.max_len ?? 512,
    headMaxLen: raw.head_max_len ?? 192,
    autoHeadBudget: raw.auto_head_budget ?? true,
    maxOptions: raw.tournament_above ?? 24,
    temperature: raw.temperature ?? [1, 1, 1],
    temperatureByOptions: raw.temperature_by_options ?? {},
  };
  const tokenizer = new Tokenizer(
    JSON.parse(readFileSync(TOKENIZER_PATH, "utf8")),
    JSON.parse(readFileSync(TOKENIZER_CONFIG_PATH, "utf8")),
  );
  const session = await ort.InferenceSession.create(MODEL_PATH, {
    executionProviders: ["cpu"],
    intraOpNumThreads: threads,
  });

  const encodeText = (text) => tokenizer.encode(text, { add_special_tokens: false }).ids;

  /**
   * Token ids for a text, matching the tokenizer the app uses. That one makes every space start a
   * new piece, so two spaces in a row give an empty piece between them. The JavaScript tokenizer
   * joins such runs into one token instead, so text with a run of spaces, or a space at its end,
   * is cut into pieces here and each piece is encoded on its own.
   */
  const tokenize = (text) => {
    if (!/ {2}| $/.test(text)) return encodeText(text);
    const marked = text.replaceAll(" ", "▁");
    const pieces = (marked.startsWith("▁") ? marked : "▁" + marked).match(/▁[^▁]*/g) ?? [];
    return pieces.flatMap((piece) => encodeText(piece === "▁" ? " " : piece.slice(1)));
  };

  /** Token budget shared by the question and its options. */
  const headBudget = (optionTokens) => {
    if (!config.autoHeadBudget) return config.headMaxLen;
    const need = 24 + sum(optionTokens.map((t) => Math.min(49, t.length + 1)));
    return Math.min(Math.max(config.headMaxLen, need), Math.floor(config.maxLen / 2));
  };

  /** The model input for one question. */
  const encode = (stateTokens, question) => {
    const n = question.options.length;
    if (n > config.maxOptions) {
      throw new BadRequest(`THX-01 takes at most ${config.maxOptions} options, got ${n}`);
    }
    const headTokens = tokenize(`${question.type} question: ${stripMask(question.instructions)}`);
    const optionTokens = question.options.map((option) => tokenize(" " + stripMask(option)));
    const sequence = buildSequence(
      headTokens,
      optionTokens,
      stateTokens,
      config.maxLen,
      headBudget(optionTokens),
    );
    if (sequence.markerPos.length !== n) {
      throw new BadRequest(`question and options do not fit in ${config.maxLen} tokens`);
    }
    return sequence;
  };

  /** Softmax of the logits over the temperature THX-01 was fitted with for this kind of question. */
  const probabilities = (logits, type) => {
    const k = logits.length;
    const bucket = k <= 2 ? "2" : k <= 5 ? "3-5" : k <= 10 ? "6-10" : "11+";
    const fitted = Number(
      config.temperatureByOptions[`${type}:${bucket}`] ?? config.temperature[QTYPE[type]],
    );
    const t = Number.isFinite(fitted) ? Math.min(TEMP_MAX, Math.max(TEMP_MIN, fitted)) : 1;
    const z = logits.map((x) => x / t);
    const max = Math.max(...z);
    const e = z.map((x) => Math.exp(x - max));
    const total = sum(e);
    return e.map((x) => x / total);
  };

  const run = async ({ inputIds, markerPos }, type) => {
    const n = markerPos.length;
    const int64 = (values) => BigInt64Array.from(values, BigInt);
    const output = await session.run({
      input_ids: new ort.Tensor("int64", int64(inputIds), [1, inputIds.length]),
      attention_mask: new ort.Tensor("int64", int64(inputIds.map(() => 1)), [1, inputIds.length]),
      marker_pos: new ort.Tensor("int64", int64(markerPos), [1, n]),
      marker_mask: new ort.Tensor("bool", new Uint8Array(n).fill(1), [1, n]),
      qtype: new ort.Tensor("int64", int64([QTYPE[type]]), [1]),
    });
    return Array.from(output.logits.data);
  };

  const toAnswer = (question, p) => {
    if (question.type === "noul") return { type: "noul", noul: p[1] };
    const byKey = Object.fromEntries(question.keys.map((key, i) => [key, p[i]]));
    if (question.type === "choice") {
      const best = p.indexOf(Math.max(...p));
      return {
        type: "choice",
        choice: question.keys[best],
        confidence: confidenceOf(p),
        probabilities: byKey,
      };
    }
    return {
      type: "score",
      score: p.reduce((acc, x, i) => acc + x * i, 0),
      confidence: confidenceOf(p),
      legend: Object.fromEntries(question.levels.map((level, i) => [String(i), level])),
      probabilities: byKey,
    };
  };

  // Decisions run one at a time, as they do on the device.
  let lane = Promise.resolve();

  /**
   * Answers a System One request body (`{ state, questions }`) with a System One response, plus
   * `details`: the token count, raw logits and model time of each question.
   */
  const decide = (body) => {
    const work = async () => {
      const stateValue = body?.state;
      if (typeof stateValue !== "string" && (typeof stateValue !== "object" || stateValue === null)) {
        throw new BadRequest('needs a "state": a string, an object or a list');
      }
      const questions = body.questions;
      if (!questions || typeof questions !== "object" || Array.isArray(questions)) {
        throw new BadRequest('needs a "questions" object keyed by question name');
      }
      const names = Object.keys(questions);
      if (names.length === 0) throw new BadRequest("needs at least one question");
      if (names.length > MAX_QUESTIONS) {
        throw new BadRequest(`takes at most ${MAX_QUESTIONS} questions, got ${names.length}`);
      }

      const asked = names.map((name) => toModelQuestion(name, questions[name]));
      const state = asText(stateValue).slice(0, config.maxLen * MAX_STATE_CHARS_PER_TOKEN);
      const stateTokens = tokenize(stripMask(state));
      const inputs = asked.map((question) => encode(stateTokens, question));

      const answers = {};
      const details = {};
      for (let i = 0; i < asked.length; i++) {
        const started = performance.now();
        const logits = await run(inputs[i], asked[i].type);
        const ms = performance.now() - started;
        answers[names[i]] = toAnswer(asked[i], probabilities(logits, asked[i].type));
        details[names[i]] = {
          tokens: inputs[i].inputIds.length,
          logits,
          ms: Math.round(ms * 10) / 10,
          inputIds: inputs[i].inputIds,
          markerPos: inputs[i].markerPos,
        };
      }
      return { model: "thx01", answers, usage: { input_tokens: 0, output_tokens: 0 }, details };
    };
    const result = lane.then(work, work);
    lane = result.catch(() => undefined);
    return result;
  };

  return {
    decide,
    status: {
      available: true,
      provider: "thx01",
      local: true,
      max_options: config.maxOptions,
      max_input_tokens: config.maxLen,
    },
  };
}
