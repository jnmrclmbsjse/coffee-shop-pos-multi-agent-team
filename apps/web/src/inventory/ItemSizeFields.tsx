import {
  MAX_PACK_NAME_LENGTH,
  StockBaseUnit,
  type MissingSize,
} from '@coffee-shop/shared';
import { useId } from 'react';
import { Field } from '../ui/Field';
import type { ItemCounting, ItemSizesForm } from './use-item-sizes';
import './item-sizes.css';

const UNITS: [StockBaseUnit, string][] = [
  [StockBaseUnit.ML, 'ml'],
  [StockBaseUnit.G, 'g'],
  [StockBaseUnit.PIECE, 'Pieces'],
];

const UNIT_IN_LABEL: Record<StockBaseUnit | '', string> = {
  ML: ' (ml)',
  G: ' (g)',
  PIECE: ' (pieces)',
  '': '',
};

function missingText(missing: MissingSize[], pack: string): string {
  const amounts = [
    missing.includes('FULL_SIZE') && 'how much a full one holds',
    missing.includes('PACK_SIZE') && `how much one ${pack} holds`,
  ].filter(Boolean);
  return [
    'Storage does not count toward the target yet.',
    missing.includes('BASE_UNIT') && 'Choose what it is measured in.',
    amounts.length > 0 && `Enter ${amounts.join(' and ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** What a full one and an unopened pack hold, and how storage is counted. */
export function ItemSizeFields({
  sizes,
  item,
}: {
  sizes: ItemSizesForm;
  item: ItemCounting;
}) {
  const { draft, errors, set } = sizes;
  const radioName = useId();
  const asked = sizes.questions(item);
  const { isLevel } = asked;
  const unit = UNIT_IN_LABEL[draft.baseUnit];
  const pack = draft.packName.trim() || 'pack';
  const missing = sizes.missing(item);

  const numberField = (
    error: string | undefined,
    label: string,
    value: string,
    onType: (typed: string) => void,
    help?: string,
  ) => (
    <Field label={label} help={help} error={error}>
      {(control) => (
        <input
          {...control}
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onChange={(event) => onType(event.target.value)}
        />
      )}
    </Field>
  );

  return (
    <div className="item-sizes">
      {missing.length > 0 && (
        <p className="item-sizes-missing">{missingText(missing, pack)}</p>
      )}
      <div className="item-sizes-grid">
        <Field label="Measured in" error={errors.baseUnit}>
          {(control) => (
            <select
              {...control}
              value={draft.baseUnit}
              onChange={(event) =>
                set({ baseUnit: event.target.value as StockBaseUnit | '' })
              }
            >
              <option value="">Not chosen</option>
              {UNITS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {asked.asksFullSize &&
          numberField(
            errors.fullSize,
            `A full one holds${unit}`,
            draft.fullSize,
            (fullSize) => set({ fullSize }),
            isLevel
              ? 'How much does a full bottle hold? Example: 360 ml'
              : 'How much does one hold when it is full? Example: 1,000 ml',
          )}
      </div>
      <div className="item-sizes-grid">
        <Field
          label="Pack name"
          help="An unopened pack. Examples: can, bag, box"
          error={errors.packName}
        >
          {(control) => (
            <input
              {...control}
              autoComplete="off"
              maxLength={MAX_PACK_NAME_LENGTH}
              value={draft.packName}
              onChange={(event) => set({ packName: event.target.value })}
            />
          )}
        </Field>
        {numberField(
          errors.packSize,
          `One ${pack} holds${unit}`,
          draft.packSize,
          (packSize) => set({ packSize }),
        )}
      </div>

      {!asked.isCounted ? (
        <p className="item-sizes-note">
          {isLevel
            ? 'Staff count unopened packs in storage, in quarter steps.'
            : 'Staff count these in pieces, at the counter and in storage. Sales are compared with that number.'}
        </p>
      ) : (
        <>
          <label className="item-sizes-choice">
            <input
              type="checkbox"
              checked={draft.openOneMeasured}
              onChange={(event) =>
                set({ openOneMeasured: event.target.checked })
              }
            />
            <span>
              <strong>Ask how full the open one is</strong>
              <small>
                For milk. Staff count the full cartons, then say how full the
                open one is.
              </small>
            </span>
          </label>
          <fieldset className="item-sizes-storage">
            <legend>Count storage by</legend>
            {(
              [
                [false, 'Pieces', 'The same as at the counter.'],
                [true, 'Packs', 'In quarter steps.'],
              ] as const
            ).map(([byPack, title, help]) => (
              <label className="item-sizes-choice" key={title}>
                <input
                  type="radio"
                  name={radioName}
                  checked={draft.storageByPack === byPack}
                  onChange={() => set({ storageByPack: byPack })}
                />
                <span>
                  <strong>{title}</strong>
                  <small>{help}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </>
      )}

      <div className="item-sizes-grid">
        {numberField(
          errors.buyWhenStorageBelow,
          `Buy more when storage is below (${asked.counting === 'PIECES' ? 'pieces' : 'packs'})`,
          asked.limit,
          (limit) => set({ limit, limitFor: asked.counting }),
          asked.limitCleared
            ? 'Storage is counted in another way now, so the old limit is removed. Enter a new one if you want.'
            : 'Optional',
        )}
      </div>
    </div>
  );
}
