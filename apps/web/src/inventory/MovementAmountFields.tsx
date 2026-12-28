import type { CountSheetItem } from '@coffee-shop/shared';
import {
  amountWords,
  enteredWords,
  packOf,
  parseAmount,
  unitWord,
} from './delivery-words';
import { packWord } from './stock-words';
import './movement-amount.css';

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The amount in the POS form: one by one, or in packs when the item has them.
 * Nothing moves when an item is chosen or an amount is typed.
 */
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
  const packs = packWord(pack?.packName, 2).toLowerCase();
  const isByPack = pack !== null && byPack;
  const entered = isByPack ? parseAmount(value) : null;
  const units = item && capital(unitWord(item.unit));
  const hasItemName =
    pack !== null &&
    units === capital(packWord(item?.packName, 2).toLowerCase());
  const isSameThing = hasItemName && pack.isOneItem;
  let packsChoice = capital(packs);
  let singleChoice = !units || units === 'Packs' ? 'Single units' : units;
  if (item && !pack) packsChoice = 'Packs (no size yet)';
  if (hasItemName && !isSameThing) {
    const unit = pack.sizeUnit === item?.unit ? undefined : pack.sizeUnit;
    packsChoice = `Packs of ${amountWords(pack.size, unit)}`;
    singleChoice = `Single ${unitWord(item!.unit)}`;
  }
  let label = 'Total amount';
  if (isByPack) label = `How many ${packs}`;
  else if (item) label = `Total amount (${unitWord(item.unit)})`;
  let total = '';
  if (isByPack) {
    total =
      entered === null
        ? `1 ${packWord(pack.packName, 1).toLowerCase()} is ${amountWords(pack.size, pack.sizeUnit)}.`
        : enteredWords(entered, pack.size, pack, item);
  }
  const choice = (inPacks: boolean, text: string) => (
    <label>
      <input
        type="radio"
        name="movement-enter-by"
        checked={isByPack === inPacks}
        disabled={disabled || (inPacks && pack === null)}
        onChange={() => onByPack(inPacks)}
      />
      {text}
    </label>
  );

  return (
    <>
      <fieldset className="movement-enter-by">
        <legend>Enter by</legend>
        {choice(true, packsChoice)}
        {!isSameThing && choice(false, singleChoice)}
      </fieldset>
      <div className="staff-inventory-field movement-amount">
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
          aria-describedby="movement-quantity-total"
          onChange={(event) => onChange(event.target.value)}
        />
        <p id="movement-quantity-total" aria-live="polite">
          {total}
        </p>
      </div>
    </>
  );
}
