import { runPrisma } from './reporting-seed';

/**
 * Removes the reopenings of earlier tests, with the closings they belong to.
 *
 * The database refuses to delete a reopening. No other fixture can then clear the
 * days, so this turns the triggers off for that one step, as
 * day-reopening.integration.spec.ts does. The rest is deleted the normal way, so
 * that what belongs to a closing goes with it.
 */
export function clearReopenedDays(): void {
  runPrisma(`
    await prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw\`SET LOCAL session_replication_role = 'replica'\`;
      await transaction.dayReopening.deleteMany({});
      await transaction.$executeRaw\`SET LOCAL session_replication_role = 'origin'\`;
      await transaction.dayClosingLine.deleteMany({});
      await transaction.dayClosing.deleteMany({});
    });
  `);
}
