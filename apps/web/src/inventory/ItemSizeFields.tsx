import {
  isMeasure,
  MAX_ITEM_SIZE,
  MAX_PACK_NAME_LENGTH,
  SHOT_AMOUNT_MESSAGE,
  shotAmountParts,
  StockBaseUnit,
  type MissingSize,
} from '@coffee-shop/shared';
import { useId } from 'react';
import { Field } from '../ui/Field';
import { decimalNumber, NumberField, wholeNumber } from '../ui/NumberField';
import { WordField } from '../ui/WordField';
import { unitWord } from './delivery-words';
import { choiceOf, isSameWord, PACK_WORDS } from './item-words';
import { sizeExample } from './size-example';
import { packWord } from './stock-words';
import type { ItemCounting, ItemSizeDraft, ItemSizesForm } from './use-item-sizes';
import './item-sizes.css';

const UNITS: [StockBaseUnit, string][] = [
  [StockBaseUnit.ML, 'ml'],
  [StockBaseUnit.G, 'g'],
  [StockBaseUnit.PIECE, 'Pieces'],
];

const UNIT_WORD: Record<StockBaseUnit | '', string> = {
  ML: 'ml',
  G: 'g',
  PIECE: 'pieces',
  '': '',
};

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function sizeProblem(value: string): string | null {
  const size = wholeNumber(value);
  return size === null || (size >= 1 && size <= MAX_ITEM_SIZE)
    ? null
    : 'Enter a whole number from 1 to 1,000,000.';
}

const shotProblem = (value: string) =>
  shotAmountParts(decimalNumber(value) ?? Number.NaN) === null
    ? SHOT_AMOUNT_MESSAGE
    : null;

function missingNote(missing: MissingSize[], pack: string): string {
  const amounts = [
    missing.includes('FULL_SIZE') && 'how much the open one holds when full',
    missing.includes('PACK_SIZE') && `how much one sealed ${pack} holds`,
  ].filter(Boolean);
  return [
    'Storage does not count toward the target yet.',
    missing.includes('BASE_UNIT') && 'Choose what it is measured in.',
    amounts.length > 0 && `Enter ${amounts.join(' and ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** What a full one and a sealed pack hold, and how storage is counted. */
export function ItemSizeFields({
  sizes,
  item,
}: {
  sizes: ItemSizesForm;
  item: ItemCounting;
}) {
  const { draft } = sizes;
  const errors = sizes.errors(item);
  const set = (changes: Partial<ItemSizeDraft>) => sizes.set(changes, item);
  const radioName = useId();
  const asked = sizes.questions(item);
  const { isLevel } = asked;
  const baseUnit = UNIT_WORD[draft.baseUnit];
  const inUnit = baseUnit && ` (${baseUnit})`;
  const pack = packWord(draft.packName.trim(), 1).toLowerCase();
  const packs = packWord(draft.packName.trim(), 2).toLowerCase();
  const itemUnit = item.unit.trim() || 'pcs';
  const unit = unitWord(itemUnit, 1);
  const units = unitWord(itemUnit);
  // "One full kg holds" says nothing true, so a measure has no name here.
  const unitIsMeasure = isMeasure(itemUnit);
  const allOfThem = unitIsMeasure ? 'All of them' : `All ${units}`;
  const isOneWord = asked.isCounted && isSameWord(pack, itemUnit);

  const missing = sizes.missing(item);
  if (asked.counting === 'PACKS' && draft.baseUnit === '') {
    missing.unshift('BASE_UNIT');
  }
  const isWrong = [
    asked.asksFullSize ? draft.fullSize : '',
    draft.packSize,
  ].some((value) => sizeProblem(value) !== null);
  // Always there and below the fields, so nothing moves while the owner types.
  const status =
    missing.length > 0
      ? missingNote(missing, pack)
      : isWrong
        ? 'The example shows when the numbers are right.'
        : `Example: ${sizeExample(sizes.values(item), itemUnit)}`;

  const packHelp = isLevel
    ? 'The number on its label. Often the same as the open one.'
    : draft.baseUnit === StockBaseUnit.PIECE || !asked.asksFullSize
      ? `${allOfThem} together. Example: 100`
      : `${allOfThem} together. Example: 12${unitIsMeasure ? '' : ` ${units}`} of 1,000${baseUnit && ` ${baseUnit}`} are 12,000.`;
  const fullHelp = !isLevel
    ? 'The number on its label. Example: 1,000'
    : draft.baseUnit === StockBaseUnit.PIECE
      ? 'How many pieces are in a full one. Example: 50'
      : 'The label says it. If you pour it into your own container, measure what fits in that. Example: 750';

  return (
    <div className="item-sizes">
      <div className="item-sizes-grid">
        <Field
          label="Measured in"
          help="Used for recipes and totals. ml for liquids, g for powders and beans, pieces for cups and straws."
          error={errors.baseUnit}
        >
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
        {asked.asksFullSize && (
          <NumberField
            label={
              isLevel
                ? `The open one, when full, holds${inUnit}`
                : `${unitIsMeasure ? 'A full one' : `One full ${unit}`} holds${inUnit}`
            }
            help={fullHelp}
            error={errors.fullSize}
            unit={baseUnit}
            value={draft.fullSize}
            problem={sizeProblem}
            onChange={(fullSize) => set({ fullSize })}
          />
        )}
      </div>
      <div className="item-sizes-grid">
        <WordField
          label="Pack name"
          ownWordLabel="Your word for the pack"
          help={`What you call a sealed one. ${
            asked.counting === 'PIECES'
              ? 'Used for deliveries and the Buy list.'
              : 'Staff see this word when they count storage.'
          } Enter the size beside it too.`}
          note={
            isOneWord && (
              <p className="item-unit-note">
                A single one and a sealed one have the same name: {packs}. If a
                sealed one holds several, choose another word, for example case.
              </p>
            )
          }
          error={errors.packName}
          maxLength={MAX_PACK_NAME_LENGTH}
          words={PACK_WORDS}
          chosen={choiceOf(PACK_WORDS, draft.packName) ?? ''}
          value={draft.packName}
          isOwnWord={draft.packNameIsOwn}
          onChange={(packName, packNameIsOwn) =>
            set({ packName, packNameIsOwn })
          }
        />
        <NumberField
          label={`One sealed ${pack} holds${inUnit}`}
          help={packHelp}
          error={errors.packSize}
          unit={baseUnit}
          value={draft.packSize}
          problem={sizeProblem}
          onChange={(packSize) => set({ packSize })}
        />
      </div>

      {!asked.isCounted ? (
        <p className="item-sizes-note">
          {isLevel
            ? `Staff count sealed ${packs}, in storage and at the counter. For a part they type 0.25, 0.5 or 0.75.`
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
                [
                  false,
                  isOneWord ? `single ${units}` : units,
                  `Staff enter single ${units}. For 2 ${packs} of 12 they enter 24.`,
                ],
                [
                  true,
                  isOneWord ? `whole sealed ${packs}` : packs,
                  `Staff enter whole ${packs}. For 2 ${packs} they enter 2. If a ${pack} is not full, they can enter a part, such as 2.25 or 2.5.`,
                ],
              ] as const
            ).map(([byPack, title, help]) => (
              <label className="item-sizes-choice" key={String(byPack)}>
                <input
                  type="radio"
                  name={radioName}
                  checked={draft.storageByPack === byPack}
                  onChange={() => set({ storageByPack: byPack })}
                />
                <span>
                  <strong>{capital(title)}</strong>
                  <small>{help}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </>
      )}

      <div className="item-sizes-grid">
        <NumberField
          label={`Buy more when storage is below (${asked.counting === 'PIECES' ? units.toLowerCase() : packs})`}
          help={
            asked.limitCleared
              ? 'Storage is counted in another way now, so the old limit is removed. Enter a new one if you want.'
              : `You may leave this empty. With 2, this item is on the Buy list when storage has less than 2.${isLevel ? ' Sealed ones at the counter count as storage.' : ''}`
          }
          error={errors.buyWhenStorageBelow}
          unit={asked.counting === 'PIECES' ? units.toLowerCase() : packs}
          value={asked.limit}
          problem={sizeProblem}
          onChange={(limit) => set({ limit, limitFor: asked.counting })}
        />
        {asked.asksShot && (
          <NumberField
            label={`One coffee shot uses${inUnit}`}
            help="For coffee beans only. Leave it empty for other items. Example: 18 g makes 4 shots, so enter 4.5. Staff can then change the shots of drinks that have these beans in their recipe."
            error={errors.shotParts}
            unit={baseUnit}
            decimals
            value={asked.shot}
            problem={shotProblem}
            onChange={(shot) => set({ shot, shotFor: draft.baseUnit })}
          />
        )}
      </div>
      <p
        className={`item-sizes-status${missing.length > 0 ? ' is-missing' : ''}`}
        aria-live="polite"
      >
        {status}
      </p>
    </div>
  );
}
