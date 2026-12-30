import type { ShotChangeSales } from '@coffee-shop/shared';
import { DataTable, EmptyState } from '../ui/DataTable';
import { Panel } from '../ui/Panel';
import { formatQuantity, formatSignedCount } from './format';

const COUNTS = [
  ['oneLess', '1 less'],
  ['oneMore', '1 extra'],
  ['twoMore', '2 extra'],
] as const;

const TOTAL = 'total';

type Row = Pick<ShotChangeSales, 'oneLess' | 'oneMore' | 'twoMore' | 'shots'> & {
  key: string;
  name: string;
};

/** Drinks that staff sold with fewer or extra coffee shots (ADR 0039). */
export function ShotChangesTable({ rows }: { rows: ShotChangeSales[] }) {
  const sum = (key: 'oneLess' | 'oneMore' | 'twoMore' | 'shots') =>
    rows.reduce((total, row) => total + row[key], 0);
  const lines: Row[] = rows.map((row) => ({
    ...row,
    key: row.productVariantId,
    name: `${row.productName}, ${row.size}`,
  }));
  // A row and not a footer, so that a phone shows it as a card too.
  if (lines.length > 0) {
    lines.push({
      key: TOTAL,
      name: 'Total',
      oneLess: sum('oneLess'),
      oneMore: sum('oneMore'),
      twoMore: sum('twoMore'),
      shots: sum('shots'),
    });
  }

  return (
    <Panel
      title="Coffee shots"
      help="How many were sold with fewer or extra shots, in the dates above. A minus under “Extra shots in total” means fewer shots than in the recipes. A cancelled sale is taken off on the day it was cancelled."
    >
      <DataTable<Row, never>
        label="Coffee shots"
        stacked
        rows={lines}
        rowKey={({ key }) => key}
        rowProps={({ key }) => ({
          className: key === TOTAL ? 'is-total' : undefined,
        })}
        empty={
          <EmptyState title="Nothing was sold with fewer or extra shots in these dates." />
        }
        columns={[
          {
            key: 'product',
            heading: 'Product',
            rowHeader: true,
            cell: ({ name }) => name,
          },
          ...COUNTS.map(([key, heading]) => ({
            key,
            heading,
            numeric: true,
            cell: (row: Row) => formatQuantity(row[key]),
          })),
          {
            key: 'shots',
            heading: 'Extra shots in total',
            numeric: true,
            cell: (row) => formatSignedCount(row.shots),
          },
        ]}
      />
    </Panel>
  );
}
