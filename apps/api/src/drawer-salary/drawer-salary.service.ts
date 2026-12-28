import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { cents, DrawerSalaryAnswer } from '@coffee-shop/shared';
import type {
  ConfirmDrawerSalaryInput,
  DrawerSalaryAdvance,
  DrawerSalaryEntry,
  NearbyAdvance,
} from '@coffee-shop/shared';
import { Prisma, TradingDayStatus } from '@prisma/client';
import {
  savedEntryRemoved,
  saveRequestOnce,
} from '../client-requests/client-requests';
import { PrismaService } from '../prisma/prisma.service';

/** The owner may have written the same money down some days before or after. */
const NEARBY_DAYS = 3;

const advanceInclude = {
  staffMember: { select: { displayName: true } },
} satisfies Prisma.StaffCompensationAdjustmentInclude;

type AdvanceRecord = Prisma.StaffCompensationAdjustmentGetPayload<{
  include: typeof advanceInclude;
}>;

@Injectable()
export class DrawerSalaryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Everything that needs an answer from the owner, oldest first. One snapshot,
   * because an Advance can be cancelled between two of these reads.
   */
  list(): Promise<DrawerSalaryEntry[]> {
    return this.prisma.$transaction(
      (transaction) => this.readList(transaction),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async readList(
    transaction: Prisma.TransactionClient,
  ): Promise<DrawerSalaryEntry[]> {
    const waiting = await this.findWaiting(transaction);
    if (waiting.length === 0) return [];

    const [entries, advances] = await Promise.all([
      transaction.cashMovement.findMany({
        where: { id: { in: waiting.map(({ entryId }) => entryId) } },
        include: {
          tradingDay: { select: { businessDate: true, status: true } },
          salaryStaffMember: { select: { displayName: true, isActive: true } },
        },
        orderBy: [
          { tradingDay: { businessDate: 'asc' } },
          { recordedAt: 'asc' },
          { id: 'asc' },
        ],
      }),
      transaction.staffCompensationAdjustment.findMany({
        where: {
          id: {
            in: waiting.flatMap(({ advanceId }) => advanceId ?? []),
          },
        },
        include: {
          drawerConfirmedEntry: {
            select: {
              amountCents: true,
              salaryStaffMember: { select: { displayName: true } },
            },
          },
        },
      }),
    ]);
    const nearby = await this.findNearbyAdvances(transaction, entries);

    return entries.map((entry): DrawerSalaryEntry => {
      const shared = {
        id: entry.id,
        businessDate: toDateOnly(entry.tradingDay.businessDate),
        dayIsOpen: entry.tradingDay.status === TradingDayStatus.OPEN,
        amountCents: cents(entry.amountCents),
        description: entry.description,
        recordedByName: entry.recordedByNameSnapshot,
      };
      const advanceId = waiting.find(
        ({ entryId }) => entryId === entry.id,
      )!.advanceId;
      const advance = advances.find(({ id }) => id === advanceId);
      if (advance) {
        return {
          ...shared,
          status: 'CHANGED',
          staffMemberId: entry.salaryStaffMemberId,
          staffMemberName: entry.salaryStaffMember?.displayName ?? null,
          category: entry.expenseCategoryNameSnapshot,
          confirmed: {
            amountCents: cents(advance.drawerConfirmedEntry!.amountCents),
            staffMemberName:
              advance.drawerConfirmedEntry!.salaryStaffMember!.displayName,
          },
          advance: {
            id: advance.id,
            amountCents: cents(advance.amountCents),
            staffMemberId: advance.staffMemberId,
            effectiveDate: toDateOnly(advance.effectiveDate),
          },
        };
      }
      return {
        ...shared,
        status: 'UNCONFIRMED',
        staffMemberId: entry.salaryStaffMemberId!,
        staffMemberName: entry.salaryStaffMember!.displayName,
        staffMemberIsActive: entry.salaryStaffMember!.isActive,
        nearbyAdvances: nearby(
          entry.salaryStaffMemberId!,
          entry.tradingDay.businessDate,
        ),
      };
    });
  }

  async confirm(
    entryId: string,
    input: ConfirmDrawerSalaryInput,
    userId: string,
  ): Promise<DrawerSalaryAdvance> {
    const advance = await saveRequestOnce<AdvanceRecord>(
      this.prisma,
      {
        id: input.clientGeneratedId,
        operation: 'drawer-salary.confirm',
        content: { entryId: entryId.toLowerCase() },
      },
      async (id) => {
        const stored = await this.prisma.staffCompensationAdjustment.findUnique(
          { where: { id }, include: advanceInclude },
        );
        if (stored === null) throw savedEntryRemoved();
        return stored;
      },
      (remember) =>
        this.withEntry(entryId, async (transaction, entry) => {
          if (entry.advance) throw alreadyConfirmed();
          if (entry.isCorrected) throw entryChanged();
          if (entry.staffMember === null || entry.isNotSalary) {
            throw refusal(
              'DRAWER_ENTRY_NOT_SALARY',
              'Not saved. This entry is not salary.',
            );
          }
          const created = await transaction.staffCompensationAdjustment.create({
            data: {
              staffMemberId: entry.staffMember.id,
              kind: 'ADVANCE',
              effectiveDate: entry.businessDate,
              amountCents: entry.amountCents,
              description: `From the drawer, ${shortDate(entry.businessDate)}`,
              locationId: entry.staffMember.locationId,
              createdByUserId: userId,
              updatedByUserId: userId,
              drawerEntryId: entry.firstEntryId,
              drawerConfirmedEntryId: entry.id,
            },
            include: advanceInclude,
          });
          await Promise.all(remember(transaction, created.id));
          return created;
        }),
    );
    return {
      id: advance.id,
      staffMemberId: advance.staffMemberId,
      staffMemberName: advance.staffMember.displayName,
      amountCents: cents(advance.amountCents),
      effectiveDate: toDateOnly(advance.effectiveDate),
      description: advance.description,
    };
  }

  /**
   * An answer belongs to one version of the entry. After the next correction
   * the owner is asked again.
   */
  async answer(
    entryId: string,
    answer: DrawerSalaryAnswer,
    userId: string,
  ): Promise<void> {
    await this.withEntry(entryId, async (transaction, entry) => {
      // Before the repeat check: the page says what this answer did to pay.
      if (answer === DrawerSalaryAnswer.NOT_SALARY && entry.advance) {
        throw alreadyConfirmed();
      }
      if (answer === DrawerSalaryAnswer.KEEP_ADVANCE) {
        if (!entry.advance) {
          throw refusal(
            'DRAWER_SALARY_NOT_CONFIRMED',
            'Not saved. The Advance for this entry was cancelled.',
          );
        }
        if (entry.isCorrected) throw entryChanged();
        // The page still shows an earlier Advance that was cancelled since.
        if (entry.advance.drawerConfirmedEntryId === entry.id) {
          throw alreadyConfirmed();
        }
      }
      const key = { cashMovementId: entry.id, answer };
      const earlier = await transaction.drawerSalaryAnswerRecord.findUnique({
        where: { cashMovementId_answer: key },
      });
      if (earlier !== null) return;
      if (entry.isCorrected) throw entryChanged();
      await transaction.drawerSalaryAnswerRecord.create({
        data: { ...key, answeredByUserId: userId },
      });
    });
  }

  /**
   * Runs `work` while nobody can correct, confirm or answer this entry. The lock
   * is the one that recording and correcting take on the business day.
   */
  private async withEntry<T>(
    entryId: string,
    work: (
      transaction: Prisma.TransactionClient,
      entry: Awaited<ReturnType<DrawerSalaryService['readEntry']>>,
    ) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (transaction) => {
      const locked = await transaction.$queryRaw<unknown[]>(
        Prisma.sql`SELECT "id" FROM "trading_days"
          WHERE "id" = (SELECT "trading_day_id" FROM "cash_movements" WHERE "id" = ${entryId}::uuid)
          FOR UPDATE`,
      );
      if (locked.length === 0) {
        throw new NotFoundException('This drawer entry was not found');
      }
      return work(transaction, await this.readEntry(transaction, entryId));
    });
  }

  private async readEntry(
    transaction: Prisma.TransactionClient,
    entryId: string,
  ) {
    const [first] = await transaction.$queryRaw<{ id: string }[]>(
      Prisma.sql`WITH RECURSIVE "versions" AS (
          SELECT "id", "amends_cash_movement_id" FROM "cash_movements"
          WHERE "id" = ${entryId}::uuid
          UNION ALL
          SELECT earlier."id", earlier."amends_cash_movement_id"
          FROM "versions"
          JOIN "cash_movements" earlier
            ON earlier."id" = "versions"."amends_cash_movement_id"
        )
        SELECT "id" FROM "versions" WHERE "amends_cash_movement_id" IS NULL`,
    );
    const [entry, advance] = await Promise.all([
      transaction.cashMovement.findUniqueOrThrow({
        where: { id: entryId },
        select: {
          id: true,
          amountCents: true,
          amendedBy: { select: { id: true } },
          tradingDay: { select: { businessDate: true } },
          salaryStaffMember: { select: { id: true, locationId: true } },
          drawerSalaryAnswers: {
            where: { answer: DrawerSalaryAnswer.NOT_SALARY },
          },
        },
      }),
      transaction.staffCompensationAdjustment.findUnique({
        where: { drawerEntryId: first!.id },
        select: { id: true, drawerConfirmedEntryId: true },
      }),
    ]);
    return {
      id: entry.id,
      firstEntryId: first!.id,
      amountCents: entry.amountCents,
      businessDate: entry.tradingDay.businessDate,
      staffMember: entry.salaryStaffMember,
      isCorrected: entry.amendedBy !== null,
      isNotSalary: entry.drawerSalaryAnswers.length > 0,
      advance,
    };
  }

  /**
   * The newest version of each entry that needs an answer: salary without an
   * Advance, and an Advance that no longer says what the drawer says because
   * staff changed the entry after Confirm. "age" 0 is the newest version.
   */
  private findWaiting(
    transaction: Prisma.TransactionClient,
  ): Promise<{ entryId: string; advanceId: string | null }[]> {
    return transaction.$queryRaw(
      Prisma.sql`WITH RECURSIVE "versions" AS (
          SELECT newest."id" AS "newest_id", 0 AS "age", newest."id",
            newest."amends_cash_movement_id", newest."amount_cents",
            newest."salary_staff_member_id", newest."expense_category_id"
          FROM "cash_movements" newest
          WHERE NOT EXISTS (
              SELECT 1 FROM "cash_movements" later
              WHERE later."amends_cash_movement_id" = newest."id"
            )
            AND (newest."salary_staff_member_id" IS NOT NULL
              OR newest."amends_cash_movement_id" IS NOT NULL)
          UNION ALL
          SELECT "versions"."newest_id", "versions"."age" + 1, earlier."id",
            earlier."amends_cash_movement_id", earlier."amount_cents",
            earlier."salary_staff_member_id", earlier."expense_category_id"
          FROM "versions"
          JOIN "cash_movements" earlier
            ON earlier."id" = "versions"."amends_cash_movement_id"
        )
        SELECT entry."id" AS "entryId", advance."id" AS "advanceId"
        FROM "versions"
        JOIN "cash_movements" entry ON entry."id" = "versions"."newest_id"
        LEFT JOIN "staff_compensation_adjustments" advance
          ON advance."drawer_entry_id" = "versions"."id"
        LEFT JOIN "drawer_salary_answers" answered
          ON answered."cash_movement_id" = entry."id"
          AND answered."answer" = (
            CASE WHEN advance."id" IS NULL THEN 'NOT_SALARY'
              ELSE 'KEEP_ADVANCE' END
          )::"DrawerSalaryAnswer"
        WHERE "versions"."amends_cash_movement_id" IS NULL
          AND answered."answer" IS NULL
          AND CASE
            WHEN advance."id" IS NULL
              THEN entry."salary_staff_member_id" IS NOT NULL
            ELSE (entry."salary_staff_member_id"
                  IS DISTINCT FROM advance."staff_member_id"
                OR entry."amount_cents" <> advance."amount_cents")
              AND EXISTS (
                SELECT 1 FROM "versions" confirmed
                JOIN "versions" later
                  ON later."newest_id" = confirmed."newest_id"
                  AND later."age" < confirmed."age"
                WHERE confirmed."newest_id" = entry."id"
                  AND confirmed."id" = advance."drawer_confirmed_entry_id"
                  AND (later."amount_cents", later."salary_staff_member_id",
                      later."expense_category_id")
                    IS DISTINCT FROM (confirmed."amount_cents",
                      confirmed."salary_staff_member_id",
                      confirmed."expense_category_id")
              )
          END`,
    );
  }

  private async findNearbyAdvances(
    transaction: Prisma.TransactionClient,
    entries: {
      salaryStaffMemberId: string | null;
      tradingDay: { businessDate: Date };
    }[],
  ): Promise<(staffMemberId: string, date: Date) => NearbyAdvance[]> {
    const dates = entries.map(({ tradingDay }) => tradingDay.businessDate);
    const advances = await transaction.staffCompensationAdjustment.findMany({
      where: {
        kind: 'ADVANCE',
        staffMemberId: {
          in: entries.flatMap(({ salaryStaffMemberId }) =>
            salaryStaffMemberId ? [salaryStaffMemberId] : [],
          ),
        },
        effectiveDate: {
          gte: addDays(dates[0]!, -NEARBY_DAYS),
          lte: addDays(dates.at(-1)!, NEARBY_DAYS),
        },
      },
      orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
    });
    return (staffMemberId, date) =>
      advances
        .filter(
          (advance) =>
            advance.staffMemberId === staffMemberId &&
            advance.effectiveDate >= addDays(date, -NEARBY_DAYS) &&
            advance.effectiveDate <= addDays(date, NEARBY_DAYS),
        )
        .map((advance) => ({
          id: advance.id,
          effectiveDate: toDateOnly(advance.effectiveDate),
          amountCents: cents(advance.amountCents),
          description: advance.description,
          fromDrawer: advance.drawerEntryId !== null,
        }));
  }
}

function refusal(reason: string, message: string): ConflictException {
  return new ConflictException({ reason, message });
}

const alreadyConfirmed = () =>
  refusal(
    'DRAWER_SALARY_ALREADY_CONFIRMED',
    'This money is already an Advance. Nothing was added.',
  );

const entryChanged = () =>
  refusal(
    'DRAWER_ENTRY_CHANGED',
    'Not saved. Staff corrected this entry. Check the new one.',
  );

function toDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function addDays(value: Date, days: number): Date {
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

/** `27 Dec`. Node writes "Sept" for September, the pages write "Sep". */
function shortDate(value: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
    .format(value)
    .replace('Sept', 'Sep');
}
