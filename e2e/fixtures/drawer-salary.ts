import { runPrisma } from './reporting-seed';

/**
 * Removes the Advances and answers that point at drawer entries. A drawer entry
 * with one of them cannot be deleted, so run this before a business day reset.
 */
export function clearDrawerSalaries(): void {
  runPrisma(`
    await prisma.staffCompensationAdjustment.deleteMany({
      where: { drawerEntryId: { not: null } },
    });
    await prisma.drawerSalaryAnswerRecord.deleteMany({});
  `);
}
