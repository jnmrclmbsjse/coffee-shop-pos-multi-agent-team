import type { Page } from '@playwright/test';

/**
 * Every daily reconciliation row on screen with the fields from its details:
 * date, status, cash sales, online sales, gross, tips, cash float, cash
 * added, cash taken, cash expenses, outstanding change, expected cash, actual cash,
 * variance, variance reason. The details are closed again afterwards.
 */
export async function reconciliationRows(page: Page): Promise<string[][]> {
  const table = page.getByRole('table', { name: 'Daily reconciliation' });
  await table.waitFor();
  const closed = table.locator('button[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();

  const rows = await table.evaluate((element) => {
    const text = (node: Element | null | undefined) =>
      (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return [
      ...element.querySelectorAll('tbody > tr:not(.ui-table-details-row)'),
    ].map((row) => {
      const cells = [...row.querySelectorAll('td')].map(text);
      const facts = new Map(
        [...row.nextElementSibling!.querySelectorAll('dt')].map((term) => [
          text(term),
          text(term.nextElementSibling),
        ]),
      );
      const fact = (name: string) => facts.get(name) ?? `missing: ${name}`;
      return [
        ...cells.slice(0, 5),
        fact('Tips'),
        fact('Cash float'),
        fact('Cash added to drawer'),
        fact('Cash taken from drawer'),
        fact('Cash expenses'),
        fact('Outstanding change'),
        ...cells.slice(5, 8),
        fact('Variance reason'),
      ];
    });
  });

  const open = table.locator('button[aria-expanded="true"]');
  while (await open.count()) await open.first().click();
  return rows;
}
