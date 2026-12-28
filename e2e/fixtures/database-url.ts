import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

/**
 * The database that the fixtures write to. They delete days, sales and permanent
 * records, so a database on any other machine is refused.
 */
export function databaseUrl(): string {
  return onlyLocal(process.env.DATABASE_URL || urlFromEnvFile());
}

export function onlyLocal(url: string): string {
  const { hostname, searchParams } = new URL(url);
  // A `host` parameter replaces the host in the address.
  if (!LOCAL_HOSTS.includes(hostname) || searchParams.has('host')) {
    throw new Error(
      `The browser tests delete data, so they only use a database on localhost or 127.0.0.1. DATABASE_URL points to "${searchParams.get('host') ?? hostname}".`,
    );
  }
  return url;
}

function urlFromEnvFile(): string {
  const env = readFileSync(resolve(__dirname, '../../.env'), 'utf8');
  const match = /^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m.exec(env);
  if (!match) throw new Error('DATABASE_URL not found in environment or .env');
  return match[1]!;
}
