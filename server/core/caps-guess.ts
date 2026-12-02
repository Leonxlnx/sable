import type { Capabilities } from '../../shared/protocol';

/**
 * Capabilities a provider made without its CLI's answer (a probe that failed or timed out, a turn
 * running elsewhere): a stand-in, never better than an answer the CLI gave before. The bridge serves
 * the last real answer in its place and never stores a guess over it (`App.capsFast`).
 */
const guesses = new WeakSet<Capabilities>();

export function markGuess<T extends Capabilities>(caps: T): T {
  guesses.add(caps);
  return caps;
}

export const isGuess = (caps: Capabilities | undefined): boolean => !!caps && guesses.has(caps);
