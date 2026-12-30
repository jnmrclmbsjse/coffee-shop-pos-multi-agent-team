import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Stops work inside a transaction that takes too long. The transaction cannot be
 * used after that. A timer alone would leave a slow query running, and the
 * business day locked.
 */
export async function withinTime<Answer>(
  client: Prisma.TransactionClient,
  longestMs: number,
  work: () => Promise<Answer>,
): Promise<Answer> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await client.$executeRaw(
      Prisma.sql`SELECT set_config('statement_timeout', ${String(longestMs)}, true)`,
    );
    const answer = await Promise.race([
      work(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('It took too long')),
          longestMs,
        );
      }),
    ]);
    await client.$executeRaw(Prisma.sql`SET LOCAL statement_timeout TO DEFAULT`);
    return answer;
  } finally {
    clearTimeout(timer);
  }
}

const LONGEST_READ_MS = 4000;
const LONGEST_QUERY_MS = 2000;

/** Reads that belong together, and that must not keep a page waiting. */
export function readAtOneMoment<Answer>(
  prisma: PrismaService,
  read: (client: Prisma.TransactionClient) => Promise<Answer>,
): Promise<Answer> {
  return prisma.$transaction(
    async (transaction) => {
      await transaction.$executeRaw(
        Prisma.sql`SELECT set_config('statement_timeout', ${String(LONGEST_QUERY_MS)}, true)`,
      );
      return read(transaction);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: LONGEST_READ_MS,
    },
  );
}
