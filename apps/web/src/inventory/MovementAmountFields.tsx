import type { CountSheetItem } from '@coffee-shop/shared';
import {
  amountUnit,
  amountWords,
  packOf,
  packWords,
  parseAmount,
  unitWord,
} from './delivery-words';
import { packSizeWords, packWord } from './stock-words';
import './movement-amount.css';

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The amount in the POS form: one by one, or in packs when the item has them. */
export function MovementAmountFields({
  item,
  byPack,
  value,
  disabled,
  onByPack,
  onChange,
}: {
  item: CountSheetItem | undefined;
  byPack: boolean;
  value: string;
  disabled: boolean;
  onByPack: (byPack: boolean) => void;
  onChange: (value: string) => void;
}) {
  const pack = packOf(item);
  const packs = pack && packWord(pack.packName, 2).toLowerCase();
  const isByPack = pack !== null && byPack;
  const entered = isByPack ? parseAmount(value) : null;
  let label = 'Total amount';
  if (isByPack) label = `How many ${packs}`;
  else if (item) label = `Total amount (${unitWord(item.unit)})`;
  const choice = (inPacks: boolean, text: string) => (
    <label>
      <input
        type="radio"
        name="movement-enter-by"
        checked={isByPack === inPacks}
        disabled={disabled}
        onChange={() => onByPack(inPacks)}
      />
      {text}
    </label>
  );

  return (
    <div className="staff-inventory-field movement-amount">
      {pack && (
        <fieldset>
          <legend>Enter by</legend>
          {choice(false, 'Total amount')}
          {choice(true, capital(packs!))}
        </fieldset>
      )}
      <label htmlFor="movement-quantity">
        {label}
        <span className="staff-inventory-required" aria-hidden="true">
          {' '}*
        </span>
      </label>
      <input
        id="movement-quantity"
        type="number"
        inputMode="numeric"
        min="0"
        step="1"
        required
        placeholder={isByPack ? undefined : 'Whole units'}
        value={value}
        disabled={disabled}
        aria-describedby={isByPack ? 'movement-quantity-total' : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {isByPack && (
        <p id="movement-quantity-total" aria-live="polite">
          {entered === null
            ? `1 ${packWord(pack.packName, 1).toLowerCase()} is ${packSizeWords(pack.baseUnit, pack.packSize)}.`
            : `${packWords(entered, pack.packSize, pack)} = ${amountWords(entered * pack.packSize, amountUnit(pack.baseUnit, item?.unit))}`}
        </p>
      )}
    </div>
  );
}
