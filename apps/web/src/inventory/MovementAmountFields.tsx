import type { ReactNode } from 'react';
import type { CountSheetItem } from '@coffee-shop/shared';
import { Field } from '../ui/Field';
import {
  amountWords,
  enteredWords,
  packOf,
  parseAmount,
  unitWord,
} from './delivery-words';
import { packWord } from './stock-words';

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
  hidesTotal,
  onByPack,
  onChange,
  children,
}: {
  item: CountSheetItem | undefined;
  byPack: boolean;
  value: string;
  disabled: boolean;
  /** While the item is not chosen for sure. */
  hidesTotal: boolean;
  onByPack: (byPack: boolean) => void;
  onChange: (value: string) => void;
  /** The other choice, beside this one when there is room. */
  children: ReactNode;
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
  if (isByPack && !hidesTotal) {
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
      <div className="delivery-choices is-wide">
        {children}
        <fieldset className="delivery-choice">
          <legend>Enter by</legend>
          <div>
            {choice(true, packsChoice)}
            {!isSameThing && choice(false, singleChoice)}
          </div>
        </fieldset>
      </div>
      <div className="delivery-amount is-wide">
        <Field id="movement-quantity" label={label} required>
          {(control) => (
            <input
              {...control}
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
          )}
        </Field>
        <p
          id="movement-quantity-total"
          className="delivery-total"
          aria-live="polite"
        >
          {total}
        </p>
      </div>
    </>
  );
}
