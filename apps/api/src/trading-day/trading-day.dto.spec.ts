import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { ValidationPipe } from '@nestjs/common';
import { validate } from 'class-validator';
import {
  CashMovementKind,
} from '@coffee-shop/shared';
import {
  AmendCashMovementDto,
  CloseBusinessDayDto,
  CreateCashMovementDto,
  OpenBusinessDayDto,
  ReopenBusinessDayDto,
} from './trading-day.dto';

describe('trading day DTOs', () => {
  const validOpen = {
    businessDate: '2026-07-23',
    dayType: 'NORMAL',
    openingFloatCents: 50000,
    openedByStaffMemberId:
      '10000000-0000-4000-8000-000000000001',
  };
  const validClose = {
    clientGeneratedId:
      '20000000-0000-4000-8000-000000000001',
    actualCashCents: 51000,
    closedByStaffMemberId:
      '30000000-0000-4000-8000-000000000001',
  };
  const validMovement = {
    clientGeneratedId:
      '40000000-0000-4000-8000-000000000001',
    kind: CashMovementKind.EXPENSE,
    amountCents: 250,
    description: '  Cleaning supplies  ',
    category: '  Supplies  ',
    recordedByStaffMemberId:
      '50000000-0000-4000-8000-000000000001',
  };

  async function messages(
    dto: new () => object,
    value: Record<string, unknown>,
  ): Promise<string[]> {
    const errors = await validate(plainToInstance(dto, value));
    return errors.flatMap((error) =>
      Object.values(error.constraints ?? {}),
    );
  }

  it('accepts valid open input', async () => {
    await expect(messages(OpenBusinessDayDto, validOpen)).resolves.toEqual(
      [],
    );
  });

  it('accepts an open request without a date, which means today', async () => {
    await expect(
      messages(OpenBusinessDayDto, { ...validOpen, businessDate: undefined }),
    ).resolves.toEqual([]);
  });

  it.each([
    [{ ...validOpen, businessDate: '' }, 'businessDate'],
    [{ ...validOpen, businessDate: null }, 'businessDate'],
    [{ ...validOpen, businessDate: '07/23/2026' }, 'businessDate'],
    [{ ...validOpen, businessDate: '2026-02-30' }, 'businessDate'],
    [{ ...validOpen, dayType: undefined }, 'dayType'],
    [{ ...validOpen, dayType: 'HOLIDAY' }, 'dayType'],
    [
      { ...validOpen, openingFloatCents: undefined },
      'openingFloatCents',
    ],
    [{ ...validOpen, openingFloatCents: -1 }, 'openingFloatCents'],
    [{ ...validOpen, openingFloatCents: 1.5 }, 'openingFloatCents'],
    [
      { ...validOpen, openedByStaffMemberId: undefined },
      'openedByStaffMemberId',
    ],
    [
      { ...validOpen, openedByStaffMemberId: 'missing' },
      'openedByStaffMemberId',
    ],
  ])('rejects invalid open request %#', async (value, field) => {
    const result = await messages(OpenBusinessDayDto, value);
    expect(result.join(' ')).toContain(field);
  });

  it('accepts close input and normalizes an empty optional reason', async () => {
    const instance = plainToInstance(CloseBusinessDayDto, {
      ...validClose,
      varianceReason: '   ',
    });

    await expect(validate(instance)).resolves.toEqual([]);
    expect(instance.varianceReason).toBeNull();
  });

  it.each([
    [
      { ...validClose, clientGeneratedId: undefined },
      'clientGeneratedId',
    ],
    [
      { ...validClose, clientGeneratedId: 'not-a-uuid' },
      'clientGeneratedId',
    ],
    [
      { ...validClose, actualCashCents: undefined },
      'actualCashCents',
    ],
    [{ ...validClose, actualCashCents: -1 }, 'actualCashCents'],
    [{ ...validClose, actualCashCents: 1.5 }, 'actualCashCents'],
    [{ ...validClose, expectedCashCents: 1.5 }, 'expectedCashCents'],
    [{ ...validClose, expectedCashCents: '100' }, 'expectedCashCents'],
    [
      { ...validClose, closedByStaffMemberId: undefined },
      'closedByStaffMemberId',
    ],
    [
      { ...validClose, closedByStaffMemberId: 'missing' },
      'closedByStaffMemberId',
    ],
  ])('rejects invalid close request %#', async (value, field) => {
    const result = await messages(CloseBusinessDayDto, value);
    expect(result.join(' ')).toContain(field);
  });

  it('accepts and trims a valid expense movement', async () => {
    const instance = plainToInstance(
      CreateCashMovementDto,
      validMovement,
    );

    await expect(validate(instance)).resolves.toEqual([]);
    expect(instance.description).toBe('Cleaning supplies');
    expect(instance.category).toBe('Supplies');
  });

  it('applies the full cash-movement validation contract to amendments', async () => {
    const valid = plainToInstance(AmendCashMovementDto, validMovement);
    await expect(validate(valid)).resolves.toEqual([]);
    expect(valid.description).toBe('Cleaning supplies');

    const invalid = await messages(AmendCashMovementDto, {
      ...validMovement,
      amountCents: 0,
      description: '   ',
    });
    expect(invalid.join(' ')).toContain('amountCents');
    expect(invalid.join(' ')).toContain('description');
  });

  it('takes the day on the screen with a new entry, and not with a correction', async () => {
    const named = { ...validMovement, businessDate: '2026-12-27' };
    expect(await messages(CreateCashMovementDto, named)).toEqual([]);
    expect(
      await messages(CreateCashMovementDto, {
        ...validMovement,
        businessDate: '27 Dec',
      }),
    ).toEqual(['businessDate must be a valid date']);
    await expect(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }).transform(
        named,
        { type: 'body', metatype: AmendCashMovementDto },
      ),
    ).rejects.toMatchObject({
      response: { message: ['property businessDate should not exist'] },
    });
  });

  it.each([
    CashMovementKind.CASH_IN,
    CashMovementKind.CASH_OUT,
    CashMovementKind.EXPENSE,
  ])('accepts kind %s without a category', async (kind) => {
    const instance = plainToInstance(CreateCashMovementDto, {
      ...validMovement,
      kind,
      category: '   ',
    });

    await expect(validate(instance)).resolves.toEqual([]);
    expect(instance.category).toBeNull();
  });

  it.each([CashMovementKind.CASH_IN, CashMovementKind.CASH_OUT])(
    'rejects a category for %s',
    async (kind) => {
      const result = await messages(CreateCashMovementDto, {
        ...validMovement,
        kind,
      });

      expect(result).toContain('category is only allowed for EXPENSE');
    },
  );

  it.each([
    [{ ...validMovement, clientGeneratedId: undefined }, 'clientGeneratedId'],
    [{ ...validMovement, clientGeneratedId: 'not-a-uuid' }, 'clientGeneratedId'],
    [{ ...validMovement, kind: undefined }, 'kind'],
    [{ ...validMovement, kind: 'TRANSFER' }, 'kind'],
    [{ ...validMovement, amountCents: undefined }, 'amountCents'],
    [{ ...validMovement, amountCents: 0 }, 'amountCents'],
    [{ ...validMovement, amountCents: -1 }, 'amountCents'],
    [{ ...validMovement, amountCents: 1.5 }, 'amountCents'],
    [
      { ...validMovement, amountCents: 2_147_483_648 },
      'The amount can be at most ₱1,000,000.00.',
    ],
    [{ ...validMovement, description: undefined }, 'description'],
    [{ ...validMovement, description: '   ' }, 'description'],
    [
      { ...validMovement, recordedByStaffMemberId: 'not-a-uuid' },
      'recordedByStaffMemberId',
    ],
  ])('rejects invalid cash movement request %#', async (value, field) => {
    const result = await messages(CreateCashMovementDto, value);
    expect(result.join(' ')).toContain(field);
  });

  it.each([
    ['nothing', ''],
    ['spaces', '   '],
    ['no text at all', undefined],
    ['only zero-width spaces', '\u200b\u200b'],
    ['only an invisible filler', '\u3164'],
    ['only an empty Braille cell', '\u2800'],
  ])('refuses a reason to reopen with %s', async (_case, reason) => {
    expect(await reasonMessages(reason)).toEqual([
      'Write why you are reopening this day.',
    ]);
  });

  it.each([
    ['a NUL', 'Missed\u0000 expense'],
    ['a line break', 'Missed\nexpense'],
    ['a line separator', 'Missed\u2028expense'],
    ['a direction change', 'Missed \u202eexpense'],
    ['a direction isolate', 'Missed \u2066expense'],
    ['half of a character pair', 'Missed \ud83d expense'],
  ])('refuses a reason to reopen that contains %s', async (_case, reason) => {
    expect(await reasonMessages(reason)).toEqual([
      'The reason has a line break or a hidden character. Type it again on one line.',
    ]);
  });

  it.each(['Missed expense', 'Kulang ang resibo ng gatas, ₱500', '忘れた', '👍🏽'])(
    'accepts %s as a reason to reopen',
    async (reason) => {
      expect(await reasonMessages(`  ${reason}  `)).toEqual([]);
    },
  );

  it('refuses a reason to reopen of more than 255 characters', async () => {
    expect(await reasonMessages('x'.repeat(255))).toEqual([]);
    expect(await reasonMessages('x'.repeat(256))).toEqual([
      'The reason is too long. Use 255 characters or fewer.',
    ]);
  });

  async function reasonMessages(reason: unknown): Promise<string[]> {
    const errors = await validate(
      plainToInstance(ReopenBusinessDayDto, {
        clientGeneratedId: validClose.clientGeneratedId,
        reason,
      }),
    );
    return errors.flatMap((error) => Object.values(error.constraints ?? {}));
  }
});
