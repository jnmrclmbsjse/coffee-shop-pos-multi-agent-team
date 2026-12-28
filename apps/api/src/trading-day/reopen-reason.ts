const MAX_REASON_LENGTH = 255;

// Control characters, line breaks, halves of a character pair, and characters
// that change the reading direction. The reason is shown on one line.
const HIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
// A letter, number, sign or symbol that leaves a mark on the screen.
const VISIBLE =
  /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{P}\p{S}]/u;

/** What is wrong with a trimmed reason to reopen a day, or null. */
export function reopenReasonProblem(reason: unknown): string | null {
  if (typeof reason !== 'string' || !VISIBLE.test(reason)) {
    return 'Write why you are reopening this day.';
  }
  if (HIDDEN.test(reason)) {
    return 'The reason has a line break or a hidden character. Type it again on one line.';
  }
  if (reason.length > MAX_REASON_LENGTH) {
    return `The reason is too long. Use ${MAX_REASON_LENGTH} characters or fewer.`;
  }
  return null;
}
