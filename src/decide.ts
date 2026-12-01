/**
 * The one place the village talks to the decision model.
 *
 * Every question goes out in its own request: small questions are what the
 * model answers best. Villagers call this whenever they like, from their own
 * loops. The host answers one request at a time and queues the rest, so a
 * villager who asks while another is being answered simply waits a little
 * longer.
 *
 * The model gives the same answer to the same question every time, so answers
 * are remembered: a question that has been asked before, word for word, is
 * answered at once without troubling the model.
 */
import {
  LaylaSDK,
  type LaylaDecisionAnswerFor,
  type LaylaDecisionQuestion,
} from "@layla-network/sdk";

export const layla = new LaylaSDK();

export type Decision<Q extends LaylaDecisionQuestion> = {
  answer: LaylaDecisionAnswerFor<Q>;
  /** How long the answer took to come back, time spent queueing included. 0 if remembered. */
  ms: number;
  /** Whether the answer was remembered from an identical earlier question. */
  remembered: boolean;
};

/** How many answers are remembered. The oldest are dropped first. */
const MEMORY_SIZE = 500;
const memory = new Map<string, unknown>();

/**
 * Counts for the interface. The host answers one request at a time, so of the
 * requests that are out, one is being answered and the rest are queued behind
 * it. The queue itself is the host's and cannot be seen from here; these
 * numbers are worked out from how many requests have not come back yet.
 */
export type DecisionStats = {
  /** Requests sent to the decision model, the ones still out included. */
  requests: number;
  /** Questions answered from memory, with no request made. */
  remembered: number;
  /** Requests sent and not yet answered: one being answered, the rest queued. */
  waiting: number;
  /** Requests waiting behind the one being answered. */
  queued: number;
  /**
   * The most that have been queued at once, not counting the opening rush:
   * when the village starts, every villager asks their first question at the
   * same moment. Counting begins once that first queue has emptied.
   */
  mostQueued: number;
};

let stats: DecisionStats = { requests: 0, remembered: 0, waiting: 0, queued: 0, mostQueued: 0 };
const listeners = new Set<() => void>();
/** Whether the opening rush is over: the queue has emptied for the first time. */
let settled = false;

function update(change: Partial<DecisionStats>): void {
  const next = { ...stats, ...change };
  next.queued = Math.max(0, next.waiting - 1);
  if (settled) next.mostQueued = Math.max(next.mostQueued, next.queued);
  else if (next.requests > 0 && next.waiting === 0) settled = true;
  stats = next;
  for (const listener of listeners) listener();
}

/** The counts as they stand. A new object each time they change, for `useSyncExternalStore`. */
export const getDecisionStats = (): DecisionStats => stats;

/** Be told whenever the counts change. Returns how to stop being told. */
export function subscribeDecisionStats(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Ask one question about `state`. */
export async function ask<Q extends LaylaDecisionQuestion>(
  state: string,
  question: Q,
  signal?: AbortSignal,
): Promise<Decision<Q>> {
  const key = JSON.stringify([state, question]);
  const known = memory.get(key);
  if (known !== undefined) {
    update({ remembered: stats.remembered + 1 });
    return { answer: known as LaylaDecisionAnswerFor<Q>, ms: 0, remembered: true };
  }

  const started = performance.now();
  update({ requests: stats.requests + 1, waiting: stats.waiting + 1 });
  try {
    const { answers } = await layla.classifier.decision.make(
      { state, questions: { q: question } },
      { signal },
    );
    memory.set(key, answers.q);
    if (memory.size > MEMORY_SIZE) memory.delete(memory.keys().next().value as string);
    return { answer: answers.q, ms: Math.round(performance.now() - started), remembered: false };
  } finally {
    update({ waiting: stats.waiting - 1 });
  }
}
