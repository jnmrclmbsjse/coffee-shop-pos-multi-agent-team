import { useState } from 'react';
import {
  CountMethod,
  itemSizeProblems,
  missingSizes,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type ItemSizeRulesInput,
  type SizedItem,
  type StockItemSizes,
} from '@coffee-shop/shared';

/** What the rest of the editor says about the item at this moment. */
export type ItemCounting = Pick<
  ItemSizeRulesInput,
  'countMethod' | 'reconciled'
> & { unit: string };

type StorageCounting = 'OPEN_AND_PACKS' | 'PACKS' | 'PIECES';

export interface ItemSizeDraft {
  baseUnit: StockBaseUnit | '';
  fullSize: string;
  packName: string;
  packSize: string;
  storageByPack: boolean;
  openOneMeasured: boolean;
  limit: string;
  /** How storage was counted when the limit was entered. */
  limitFor: StorageCounting;
}

export type ItemSizeErrors = Partial<Record<keyof StockItemSizes, string>>;

const NEW_ITEM: Readonly<SizedItem> = {
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.QUANTITY,
};

const text = (value: number | null) => (value === null ? '' : String(value));

function storageCounting(
  countMethod: CountMethod,
  storageByPack: boolean,
): StorageCounting {
  if (countMethod === CountMethod.LEVEL) return 'OPEN_AND_PACKS';
  return storageByPack ? 'PACKS' : 'PIECES';
}

function draftOf(item: SizedItem): ItemSizeDraft {
  return {
    baseUnit: item.baseUnit ?? '',
    fullSize: text(item.fullSize),
    packName: item.packName ?? '',
    packSize: text(item.packSize),
    storageByPack: item.storageByPack,
    openOneMeasured: item.openOneMeasured,
    limit: text(item.buyWhenStorageBelow),
    limitFor: storageCounting(item.countMethod, item.storageByPack),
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
  const [saved, setSaved] = useState<Readonly<SizedItem>>(NEW_ITEM);
  const [draft, setDraft] = useState(() => draftOf(NEW_ITEM));
  const [errors, setErrors] = useState<ItemSizeErrors>({});

  function load(item: SizedItem | null) {
    const loaded = { ...NEW_ITEM, ...item };
    setSaved(loaded);
    setDraft(draftOf(loaded));
    setErrors({});
  }

  function set(changes: Partial<ItemSizeDraft>) {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors({});
  }

  /**
   * What the page asks for this way of counting. Anything it does not ask is
   * saved as empty or off.
   */
  function questions({ countMethod, reconciled }: ItemCounting) {
    const isLevel = countMethod === CountMethod.LEVEL;
    const isCounted = !isLevel && !reconciled;
    const openOneMeasured = isCounted && draft.openOneMeasured;
    const counting = storageCounting(
      countMethod,
      isCounted && draft.storageByPack,
    );
    return {
      isLevel,
      isCounted,
      openOneMeasured,
      counting,
      // A counted piece holds 1, so the question would only confuse.
      asksFullSize:
        isLevel ||
        openOneMeasured ||
        draft.baseUnit === StockBaseUnit.ML ||
        draft.baseUnit === StockBaseUnit.G ||
        saved.fullSize !== null,
      limit: draft.limitFor === counting ? draft.limit : '',
      limitCleared: draft.limit !== '' && draft.limitFor !== counting,
    };
  }

  function values(item: ItemCounting): ItemSizeRulesInput {
    const asked = questions(item);
    return {
      countMethod: item.countMethod,
      reconciled: item.reconciled,
      baseUnit: draft.baseUnit === '' ? null : draft.baseUnit,
      fullSize: asked.asksFullSize ? wholeNumber(draft.fullSize) : null,
      packName: draft.packName.trim() || null,
      packSize: wholeNumber(draft.packSize),
      storageByPack: asked.counting === 'PACKS',
      openOneMeasured: asked.openOneMeasured,
      buyWhenStorageBelow: wholeNumber(asked.limit),
    };
  }

  /** The sizes to save, or null after showing what is wrong. */
  function validate(item: ItemCounting): StockItemSizes | null {
    const { countMethod, reconciled, ...sizes } = values(item);
    const next: ItemSizeErrors = {};
    for (const { field, message } of itemSizeProblems({
      countMethod,
      reconciled,
      ...sizes,
    })) {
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
    questions,
    missing: (item: ItemCounting) => missingSizes(values(item)),
  };
}

export type ItemSizesForm = ReturnType<typeof useItemSizes>;
