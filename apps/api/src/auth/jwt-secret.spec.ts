import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { requireJwtSecret } from './jwt-secret';

const REPOSITORY = resolve(__dirname, '../../../..');

function exampleSecret(file: string): string {
  const settings = readFileSync(resolve(REPOSITORY, file), 'utf8');
  return /^JWT_SECRET="(.+)"$/m.exec(settings)![1]!;
}

describe('requireJwtSecret', () => {
  it.each(['.env.example', 'deploy/.env.prod.example'])(
    'refuses the published value from %s in production only',
    (file) => {
      const secret = exampleSecret(file);
      expect(() => requireJwtSecret(secret, 'production')).toThrow(
        /example settings file/,
      );
      expect(requireJwtSecret(secret, undefined)).toBe(secret);
    },
  );

  it('refuses a missing or short secret everywhere', () => {
    expect(() => requireJwtSecret(undefined, undefined)).toThrow(/32/);
    expect(() => requireJwtSecret('short', 'production')).toThrow(/32/);
  });

  it('accepts a random secret in production', () => {
    const secret = 'k'.repeat(48);
    expect(requireJwtSecret(secret, 'production')).toBe(secret);
  });
});
