import { AuthenticationError } from './api';

export const CANNOT_REACH_MESSAGE =
  'Could not reach the shop system. Check the internet connection, then try again.';

export function throttleMessage(seconds: number): string {
  const [amount, unit] =
    seconds > 60 ? [Math.ceil(seconds / 60), 'minute'] : [seconds, 'second'];
  return `Too many failed attempts. Try again in ${amount} ${unit}${
    amount === 1 ? '' : 's'
  }.`;
}

/** Says what went wrong, and blames the details typed only when they were refused. */
export function signInErrorMessage(error: unknown, refusedMessage: string): string {
  if (!(error instanceof AuthenticationError)) {
    return CANNOT_REACH_MESSAGE;
  }
  if (error.status === 400 || error.status === 401) return refusedMessage;
  if (error.status === 429) {
    return error.retryAfterSeconds === null
      ? 'Too many failed attempts. Wait a moment, then try again.'
      : throttleMessage(error.retryAfterSeconds);
  }
  return 'Sign-in is not working right now. Try again in a moment.';
}
