import { runPrisma } from './reporting-seed';

/**
 * Removes the reopenings of earlier tests, with the closings they belong to.
 *
 * The database refuses this, because both are permanent records. No other
 * fixture can then clear the days, so this turns the triggers off for one
 * transaction, as day-reopening.integration.spec.ts does.
 */
export function clearReopenedDays(): void {
  runPrisma(`
    await prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw\`SET LOCAL session_replication_role = 'replica'\`;
      await transaction.dayReopening.deleteMany({});
      await transaction.dayClosingLine.deleteMany({});
      await transaction.dayClosing.deleteMany({});
    });
  `);
}
