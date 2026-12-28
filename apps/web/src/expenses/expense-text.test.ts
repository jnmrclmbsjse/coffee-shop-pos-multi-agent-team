import { describe, expect, it } from 'vitest';
import { expenseDetail, isSavableAmount } from './expense-text';

describe('expenseDetail', () => {
  it.each([
    ['Ice', null, '', 'Ice'],
    ['Salary', 'Maya', 'Advance', 'Salary / Maya / Advance'],
    [null, undefined, 'Milk from before', 'Milk from before'],
  ])('joins what there is: %s, %s, %s', (category, salaryStaffName, description, text) => {
    expect(expenseDetail({ category, salaryStaffName, description })).toBe(text);
  });
});

describe('isSavableAmount', () => {
  it.each([
    [null, false],
    [0, false],
    [1, true],
    [2_147_483_647, true],
    [2_147_483_648, false],
  ])('%s cents: %s', (amountCents, savable) => {
    expect(isSavableAmount(amountCents)).toBe(savable);
  });
});
