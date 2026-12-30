import { useState } from 'react';
import {
  CountMethod,
  itemSizeProblems,
  missingSizes,
  NO_ITEM_SIZES,
  PARTS_PER_BASE_UNIT,
  shotAmountParts,
  StockBaseUnit,
  type ItemSizeRulesInput,
  type SizedItem,
  type StockItemSizes,
} from '@coffee-shop/shared';
import { decimalNumber, wholeNumber } from '../ui/NumberField';
import { choiceOf, PACK_WORDS } from './item-words';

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
  /** "Another word…" is chosen in the list of pack names. */
  packNameIsOwn: boolean;
  packSize: string;
  storageByPack: boolean;
  openOneMeasured: boolean;
  limit: string;
  /** How storage was counted when the limit was entered. */
  limitFor: StorageCounting;
  /** What one coffee shot uses, as typed: 4.5 */
  shot: string;
  /** What the item was measured in at that time. 4.5 g is not 4.5 ml. */
  shotFor: ItemSizeDraft['baseUnit'];
}

export type ItemSizeErrors = Partial<Record<keyof StockItemSizes, string>>;

const NEW_ITEM: Readonly<SizedItem> = {
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.QUANTITY,
};

const text = (value: number | null) => (value === null ? '' : String(value));

/** NaN for a wrong amount, so that the check of the sizes refuses it. */
function shotParts(typed: string): number | null {
  const amount = decimalNumber(typed);
  return amount === null ? null : (shotAmountParts(amount) ?? Number.NaN);
}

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
    packNameIsOwn: choiceOf(PACK_WORDS, item.packName ?? '') === undefined,
    packSize: text(item.packSize),
    storageByPack: item.storageByPack,
    openOneMeasured: item.openOneMeasured,
    limit: text(item.buyWhenStorageBelow),
    limitFor: storageCounting(item.countMethod, item.storageByPack),
    shot: item.shotParts ? String(item.shotParts / PARTS_PER_BASE_UNIT) : '',
    shotFor: item.baseUnit ?? '',
  };
}

/** The sizes of one stock item while the owner edits them. */
export function useItemSizes() {
  const [saved, setSaved] = useState<Readonly<SizedItem>>(NEW_ITEM);
  const [draft, setDraft] = useState(() => draftOf(NEW_ITEM));
  /** The fields that the last try to save marked, until each one is right. */
  const [marked, setMarked] = useState<(keyof StockItemSizes)[]>([]);

  function load(item: SizedItem | null) {
    const loaded = { ...NEW_ITEM, ...item };
    setSaved(loaded);
    setDraft(draftOf(loaded));
    setMarked([]);
  }

  function set(changes: Partial<ItemSizeDraft>, item: ItemCounting) {
    const next = { ...draft, ...changes };
    const problems = problemsOf(item, next);
    setDraft(next);
    setMarked(marked.filter((field) => problems[field] !== undefined));
  }

  /** The shot amount for this unit. An amount for another unit says nothing. */
  function shotOf(from: ItemSizeDraft): string {
    if (from.shotFor === from.baseUnit) return from.shot;
    return from.baseUnit === saved.baseUnit ? draftOf(saved).shot : '';
  }

  /**
   * What the page asks for this way of counting. Anything it does not ask is
   * saved as empty or off.
   */
  function questions(
    { countMethod, reconciled }: ItemCounting,
    from: ItemSizeDraft = draft,
  ) {
    const isLevel = countMethod === CountMethod.LEVEL;
    const isCounted = !isLevel && !reconciled;
    const openOneMeasured = isCounted && from.openOneMeasured;
    const counting = storageCounting(
      countMethod,
      isCounted && from.storageByPack,
    );
    const isMeasured =
      from.baseUnit === StockBaseUnit.ML || from.baseUnit === StockBaseUnit.G;
    return {
      isLevel,
      isCounted,
      openOneMeasured,
      counting,
      // A counted piece holds 1, so the question would only confuse.
      asksFullSize:
        isLevel ||
        openOneMeasured ||
        isMeasured ||
        saved.fullSize !== null,
      asksShot: isMeasured && !reconciled,
      shot: shotOf(from),
      limit: from.limitFor === counting ? from.limit : '',
      limitCleared: from.limit !== '' && from.limitFor !== counting,
    };
  }

  function values(
    item: ItemCounting,
    from: ItemSizeDraft = draft,
  ): ItemSizeRulesInput {
    const asked = questions(item, from);
    return {
      countMethod: item.countMethod,
      reconciled: item.reconciled,
      baseUnit: from.baseUnit === '' ? null : from.baseUnit,
      fullSize: asked.asksFullSize ? wholeNumber(from.fullSize) : null,
      packName: from.packName.trim() || null,
      packSize: wholeNumber(from.packSize),
      storageByPack: asked.counting === 'PACKS',
      openOneMeasured: asked.openOneMeasured,
      buyWhenStorageBelow: wholeNumber(asked.limit),
      shotParts: asked.asksShot ? shotParts(asked.shot) : null,
    };
  }

  function problemsOf(
    item: ItemCounting,
    from: ItemSizeDraft = draft,
  ): ItemSizeErrors {
    const sizes = values(item, from);
    const problems: ItemSizeErrors = {};
    for (const { field, message } of itemSizeProblems(sizes)) {
      problems[field] ??= message;
    }
    if (from.packNameIsOwn && sizes.packName === null) {
      problems.packName = 'Enter a word, or choose No pack name.';
    }
    return problems;
  }

  /** The sizes to save, or null after showing what is wrong. */
  function validate(item: ItemCounting): StockItemSizes | null {
    const wrong = Object.keys(problemsOf(item)) as (keyof StockItemSizes)[];
    setMarked(wrong);
    if (wrong.length > 0) return null;
    const sizes: StockItemSizes & Partial<ItemSizeRulesInput> = values(item);
    delete sizes.countMethod;
    delete sizes.reconciled;
    // An older API refuses a field that it does not know. With a new unit the
    // API clears an amount that is not sent, so an equal one is sent again.
    const shotIsSame =
      sizes.shotParts === (saved.shotParts ?? null) &&
      (sizes.shotParts === null || sizes.baseUnit === saved.baseUnit);
    if (shotIsSame) delete sizes.shotParts;
    return sizes;
  }

  function errors(item: ItemCounting): ItemSizeErrors {
    const problems = problemsOf(item);
    return Object.fromEntries(marked.map((field) => [field, problems[field]]));
  }

  return {
    draft,
    errors,
    changed: JSON.stringify(draft) !== JSON.stringify(draftOf(saved)),
    load,
    set,
    validate,
    questions,
    values,
    missing: (item: ItemCounting) => missingSizes(values(item)),
  };
}

export type ItemSizesForm = ReturnType<typeof useItemSizes>;
