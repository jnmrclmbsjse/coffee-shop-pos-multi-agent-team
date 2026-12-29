import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VoidRecord } from './VoidRecord';

const voidedAt = '2026-12-28T04:10:00.000Z';

describe('who voided or removed an order', () => {
  it.each([
    [voidedAt, 'Ana', true, 'Removed by Ana on 28 Dec 2026 at 12:10 PM'],
    [voidedAt, 'Ana', false, 'Voided by Ana on 28 Dec 2026 at 12:10 PM'],
    [
      voidedAt,
      null,
      true,
      'Removed on 28 Dec 2026 at 12:10 PM. No cashier was selected.',
    ],
    [null, null, false, ''],
  ])('VoidRecord_%s_%s_%s_ReadsPlainly', (at, name, removedUnpaid, text) => {
    const { container } = render(
      <VoidRecord order={{ voidedAt: at, voidedByName: name, removedUnpaid }} />,
    );
    expect(container.textContent).toBe(text);
  });
});
