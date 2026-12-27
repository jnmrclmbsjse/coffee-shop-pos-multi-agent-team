import { useState } from 'react';
import {
  CountMethod,
  itemSizeProblems,
  missingSizes,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type StockItemSizes,
} from '@coffee-shop/shared';

export interface ItemSizeDraft {
  baseUnit: StockBaseUnit | '';
  fullSize: string;
  packName: string;
  packSize: string;
  storageByPack: boolean;
  openOneMeasured: boolean;
  buyWhenStorageBelow: string;
}

export type ItemSizeErrors = Partial<Record<keyof StockItemSizes, string>>;

const text = (value: number | null) => (value === null ? '' : String(value));

function draftOf(sizes: StockItemSizes): ItemSizeDraft {
  return {
    baseUnit: sizes.baseUnit ?? '',
    fullSize: text(sizes.fullSize),
    packName: sizes.packName ?? '',
    packSize: text(sizes.packSize),
    storageByPack: sizes.storageByPack,
    openOneMeasured: sizes.openOneMeasured,
    buyWhenStorageBelow: text(sizes.buyWhenStorageBelow),
  };
}

/** Null when empty. NaN when it is not a whole number, so the check refuses it. */
function wholeNumber(value: string): number | null {
  const typed = value.trim();
  if (typed === '') return null;
  return /^(\d+|\d{1,3}(,\d{3})+)$/.test(typed)
    ? Number(typed.replaceAll(',', ''))
    : Number.NaN;
}

/** The sizes of one stock item while the owner edits them. */
export function useItemSizes() {
  const [saved, setSaved] = useState<Readonly<StockItemSizes>>(NO_ITEM_SIZES);
  const [draft, setDraft] = useState(() => draftOf(NO_ITEM_SIZES));
  const [errors, setErrors] = useState<ItemSizeErrors>({});

  function load(item: StockItemSizes | null) {
    const sizes = { ...NO_ITEM_SIZES, ...item };
    setSaved(sizes);
    setDraft(draftOf(sizes));
    setErrors({});
  }

  function set(changes: Partial<ItemSizeDraft>) {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors({});
  }

  /** A counted piece holds 1, so the question would only confuse. */
  function asksFullSize(countMethod: CountMethod): boolean {
    return (
      countMethod === CountMethod.LEVEL ||
      draft.openOneMeasured ||
      draft.baseUnit === StockBaseUnit.ML ||
      draft.baseUnit === StockBaseUnit.G ||
      saved.fullSize !== null
    );
  }

  /** Only what is on the screen for this way of counting. */
  function values(countMethod: CountMethod): StockItemSizes {
    const isLevel = countMethod === CountMethod.LEVEL;
    return {
      baseUnit: draft.baseUnit === '' ? null : draft.baseUnit,
      fullSize: asksFullSize(countMethod) ? wholeNumber(draft.fullSize) : null,
      packName: draft.packName.trim() || null,
      packSize: wholeNumber(draft.packSize),
      storageByPack: !isLevel && draft.storageByPack,
      openOneMeasured: !isLevel && draft.openOneMeasured,
      buyWhenStorageBelow: wholeNumber(draft.buyWhenStorageBelow),
    };
  }

  /** The sizes to save, or null after showing what is wrong. */
  function validate(countMethod: CountMethod): StockItemSizes | null {
    const sizes = values(countMethod);
    const next: ItemSizeErrors = {};
    for (const { field, message } of itemSizeProblems(sizes)) {
      next[field] ??= message;
    }
    setErrors(next);
    return Object.keys(next).length > 0 ? null : sizes;
  }

  return {
    draft,
    errors,
    changed: JSON.stringify(draft) !== JSON.stringify(draftOf(saved)),
    load,
    set,
    validate,
    asksFullSize,
    missing: (countMethod: CountMethod) =>
      missingSizes({ countMethod, ...values(countMethod) }),
  };
}

export type ItemSizesForm = ReturnType<typeof useItemSizes>;
