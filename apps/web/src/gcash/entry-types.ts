import {
  CashMovementKind,
  CashMovementPurpose,
  type CashMovement,
} from '@coffee-shop/shared';

/** What staff say happened. A swap goes either way, so it is not a kind. */
export type EntryType = 'EXPENSE' | 'GCASH_SWAP' | 'CASH_IN' | 'CASH_OUT';

export const ENTRY_TYPES: ReadonlyArray<{
  value: EntryType;
  label: string;
  text: string;
}> = [
  { value: 'EXPENSE', label: 'Expense', text: 'The drawer goes down.' },
  {
    value: 'GCASH_SWAP',
    label: 'GCash swap',
    text: 'Cash for GCash, or GCash for cash.',
  },
  { value: 'CASH_IN', label: 'Add cash to drawer', text: 'The drawer goes up.' },
  {
    value: 'CASH_OUT',
    label: 'Take cash from drawer',
    text: 'The drawer goes down.',
  },
];

type Movement = Pick<CashMovement, 'kind' | 'purpose'>;

export function isSwap({ purpose }: Pick<CashMovement, 'purpose'>): boolean {
  return purpose !== undefined && purpose !== CashMovementPurpose.ORDINARY;
}

export function entryTypeOf(movement: Movement): EntryType {
  return isSwap(movement) ? 'GCASH_SWAP' : movement.kind;
}

export function entryTypeName(type: EntryType): string {
  return ENTRY_TYPES.find(({ value }) => value === type)!.label;
}

export function movementName(movement: Movement): string {
  return entryTypeName(entryTypeOf(movement));
}

/** One line for a list: "Customer gave cash, we sent GCash / Regular". */
export function swapDetail({
  kind,
  description,
}: Pick<CashMovement, 'kind' | 'description'>): string {
  const direction =
    kind === CashMovementKind.CASH_IN
      ? 'Customer gave cash, we sent GCash'
      : 'Customer sent GCash, we gave cash';
  return description ? `${direction} / ${description}` : direction;
}
