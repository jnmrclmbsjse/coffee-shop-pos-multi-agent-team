import {
  CountMethod,
  MAX_PACK_NAME_LENGTH,
  StockBaseUnit,
  type MissingSize,
} from '@coffee-shop/shared';
import { useId } from 'react';
import { Field } from '../ui/Field';
import type { ItemSizeDraft, ItemSizesForm } from './use-item-sizes';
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
  countMethod,
}: {
  sizes: ItemSizesForm;
  countMethod: CountMethod;
}) {
  const { draft, errors, set } = sizes;
  const radioName = useId();
  const isLevel = countMethod === CountMethod.LEVEL;
  const unit = UNIT_IN_LABEL[draft.baseUnit];
  const pack = draft.packName.trim() || 'pack';
  const missing = sizes.missing(countMethod);

  const numberField = (
    name: 'fullSize' | 'packSize' | 'buyWhenStorageBelow',
    label: string,
    help?: string,
  ) => (
    <Field label={label} help={help} error={errors[name]}>
      {(control) => (
        <input
          {...control}
          inputMode="numeric"
          autoComplete="off"
          value={draft[name]}
          onChange={(event) =>
            set({ [name]: event.target.value } as Partial<ItemSizeDraft>)
          }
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
        {sizes.asksFullSize(countMethod) &&
          numberField(
            'fullSize',
            `A full one holds${unit}`,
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
        {numberField('packSize', `One ${pack} holds${unit}`)}
      </div>

      {isLevel ? (
        <p className="item-sizes-note">
          Staff count unopened packs in storage, in quarter steps.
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
          'buyWhenStorageBelow',
          `Buy more when storage is below (${isLevel || draft.storageByPack ? 'packs' : 'pieces'})`,
          'Optional',
        )}
      </div>
    </div>
  );
}
