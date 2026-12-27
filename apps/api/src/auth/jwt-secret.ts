/** The start of every value in the example settings files. */
const EXAMPLE_VALUE_PREFIX = 'replace-';

export function requireJwtSecret(
  secret: string | undefined,
  environment: string | undefined,
): string {
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 characters');
  }
  if (environment === 'production' && secret.startsWith(EXAMPLE_VALUE_PREFIX)) {
    throw new Error(
      'JWT_SECRET still has the value from the example settings file. Set a random one.',
    );
  }
  return secret;
}
