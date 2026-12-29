import { expect, test } from '@playwright/test';
import { onlyLocal } from './fixtures/database-url';
import { runPrisma } from './fixtures/reporting-seed';

test.describe('the database of the browser tests', () => {
  for (const url of [
    'postgresql://pos:pw@localhost:5432/pos_test?schema=public',
    'postgresql://pos:pw@127.0.0.1:5432/pos_test',
  ]) {
    test(`takes ${new URL(url).hostname}`, () => {
      expect(onlyLocal(url)).toBe(url);
    });
  }

  for (const url of [
    'postgresql://pos:pw@db.example.com:5432/pos',
    'postgresql://pos:pw@localhost.example.com:5432/pos',
    'postgresql://pos:pw@localhost:5432/pos?host=db.example.com',
  ]) {
    test(`refuses ${url.split('@')[1]}`, () => {
      expect(() => onlyLocal(url)).toThrow(/only use a database on localhost/);
      expect(() => onlyLocal(url)).not.toThrow(/pw/);
    });
  }

  test('a fixture stops before it connects to another host', () => {
    const own = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://pos:pw@db.invalid:5432/pos';
    try {
      expect(() => runPrisma('')).toThrow(/only use a database on localhost/);
    } finally {
      if (own === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = own;
    }
  });
});
