/**
 * The question sheet's step after a single pick (2.37: one answer and more questions to come, the pick
 * itself goes on after a beat). Review r04 #5: the step is the pick's own. Any later pick, words written
 * in "Something else", or a move to another question takes it back, and it goes on only from the question
 * it was picked on (read when it fires, never from the moment it was set).
 */
export const HOP_MS = 260;

export function questionHop(at: () => number, go: (i: number) => void, ms = HOP_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    /** A pick on question `from`: on to the next after a beat when `advance` (else nothing waits). */
    pick(from: number, advance: boolean) {
      cancel();
      if (!advance) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (at() === from) go(from + 1);
      }, ms);
    },
    cancel,
  };
}
