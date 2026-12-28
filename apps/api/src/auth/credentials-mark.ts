import { createHash } from 'node:crypto';

export interface Credentials {
  id: string;
  passwordHash: string;
  pinHash: string | null;
}

/**
 * Tells one stored hash from the next. Every hash has a random salt of its
 * own, so a mark cannot be used to check a guessed password or PIN.
 */
function markOf(hashes: string): string {
  return createHash('sha256').update(hashes).digest('base64url').slice(0, 16);
}

/**
 * Changes with the password or PIN, so replacing one ends the account's open
 * sessions and withdraws the limits of browsers that used the old one.
 */
export function credentialsMark(
  user: Pick<Credentials, 'passwordHash' | 'pinHash'>,
): string {
  return markOf(`${user.passwordHash}|${user.pinHash ?? ''}`);
}

/** Changes with the PIN alone. An account without a PIN has a mark as well. */
export function pinMark(pinHash: string | null | undefined): string {
  return markOf(pinHash ?? '');
}
