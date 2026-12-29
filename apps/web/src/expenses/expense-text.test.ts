import { describe, expect, it } from 'vitest';
import { AMOUNT_ERROR, amountProblem, expenseDetail } from './expense-text';

describe('expenseDetail', () => {
  it.each([
    ['Ice', null, '', 'Ice'],
    ['Salary', 'Maya', 'Advance', 'Salary / Maya / Advance'],
    [null, undefined, 'Milk from before', 'Milk from before'],
  ])('joins what there is: %s, %s, %s', (category, salaryStaffName, description, text) => {
    expect(expenseDetail({ category, salaryStaffName, description })).toBe(text);
  });
});

describe('amountProblem', () => {
  const TOO_MUCH = 'The amount can be at most ₱1,000,000.00.';

  it.each([
    [null, AMOUNT_ERROR],
    [0, AMOUNT_ERROR],
    [1, undefined],
    [100_000_000, undefined],
    [100_000_001, TOO_MUCH],
  ])('%s cents: %s', (amountCents, problem) => {
    expect(amountProblem(amountCents)).toBe(problem);
  });

  it('lets a correction keep a larger amount, and not raise it', () => {
    const correcting = { replacedCents: 200_000_000 };
    expect(amountProblem(200_000_000, correcting)).toBeUndefined();
    expect(amountProblem(200_000_001, correcting)).toBe(
      'Enter ₱1,000,000.00 or less, or keep the old amount.',
    );
    expect(amountProblem(100_000_001, { replacedCents: 5 })).toBe(TOO_MUCH);
  });
});
