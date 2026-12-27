import { AuthenticationError } from './api';

/** Says what went wrong, and blames the details typed only when they were refused. */
export function signInErrorMessage(error: unknown, refusedMessage: string): string {
  if (!(error instanceof AuthenticationError)) {
    return 'Could not reach the shop system. Check the internet connection, then try again.';
  }
  if (error.status === 429) {
    const seconds = error.retryAfterSeconds;
    return seconds === null
      ? 'Too many failed attempts. Wait a moment, then try again.'
      : `Too many failed attempts. Try again in ${seconds} ${
          seconds === 1 ? 'second' : 'seconds'
        }.`;
  }
  return error.status >= 500
    ? 'Sign-in is not working right now. Try again in a moment.'
    : refusedMessage;
}
