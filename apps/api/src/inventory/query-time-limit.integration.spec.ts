import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withinTime } from './query-time-limit';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('A time limit inside a transaction, against Postgres', () => {
  let prisma: PrismaService;
  let usual: string;

  const limitOf = async (client: Pick<Prisma.TransactionClient, '$queryRaw'>) => {
    const [row] = await client.$queryRaw<{ limit: string }[]>(
      Prisma.sql`SELECT current_setting('statement_timeout') AS "limit"`,
    );
    return row!.limit;
  };
  const sleep = (client: Prisma.TransactionClient, seconds: number) =>
    client.$executeRaw(Prisma.sql`SELECT pg_sleep(${seconds}::float)`);

  beforeAll(async () => {
    // One connection, so the next query is on the one that had the limit.
    const url = new URL(testDatabaseUrl!);
    url.searchParams.set('connection_limit', '1');
    prisma = new PrismaService({ datasources: { db: { url: url.toString() } } });
    usual = await limitOf(prisma);
  });

  afterAll(() => prisma.$disconnect());

  it('ends with the work, inside the transaction and after it', async () => {
    const [during, after] = await prisma.$transaction(async (transaction) => {
      const limit = await withinTime(transaction, 200, () => limitOf(transaction));
      await sleep(transaction, 0.4);
      return [limit, await limitOf(transaction)];
    });

    expect(during).toBe('200ms');
    expect(after).toBe(usual);
    expect(await limitOf(prisma)).toBe(usual);
  });

  it('stops a slow query in the database, and leaves no limit behind', async () => {
    const startedAt = Date.now();
    await expect(
      prisma.$transaction((transaction) =>
        withinTime(transaction, 200, () => sleep(transaction, 5)),
      ),
    ).rejects.toThrow();

    // Waits for the connection, so for the end of the query too.
    expect(await limitOf(prisma)).toBe(usual);
    expect(Date.now() - startedAt).toBeLessThan(3_000);
  });
});
