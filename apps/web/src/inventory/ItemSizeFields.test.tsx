import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  CountMethod,
  NO_ITEM_SIZES,
  SHOT_AMOUNT_MESSAGE,
  StockBaseUnit,
  storageIsLow,
  type StockItemSizes,
} from '@coffee-shop/shared';
import { ItemSizeFields } from './ItemSizeFields';
import { useItemSizes } from './use-item-sizes';

/** What is sent for an item without sizes. An unchanged shot amount is not sent. */
const WITHOUT_SIZES = { ...NO_ITEM_SIZES, shotParts: undefined };

const bottle: StockItemSizes = {
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: 'can',
  packSize: 355,
  storageByPack: false,
  openOneMeasured: false,
  buyWhenStorageBelow: 2,
};

function Editor({
  saved,
  startsAs,
  reconciled,
  unit = 'carton',
  onSave,
}: {
  saved: StockItemSizes | null;
  startsAs: CountMethod;
  reconciled: boolean;
  unit?: string;
  onSave: (sizes: StockItemSizes | null) => void;
}) {
  const [countMethod, setCountMethod] = useState(startsAs);
  const sizes = useItemSizes();
  const item = { countMethod, reconciled, unit };
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSave(sizes.validate(item));
      }}
    >
      <button type="button" onClick={() => sizes.load(saved && { ...saved, countMethod: startsAs })}>Load</button>
      <button type="button" onClick={() => setCountMethod(CountMethod.LEVEL)}>
        Count by level
      </button>
      <button type="button" onClick={() => setCountMethod(startsAs)}>
        Count as before
      </button>
      <ItemSizeFields sizes={sizes} item={item} />
      <p>{sizes.changed ? 'Changed' : 'Not changed'}</p>
      <button type="submit">Save</button>
    </form>
  );
}

async function show(
  saved: StockItemSizes | null,
  countMethod: CountMethod = CountMethod.LEVEL,
  reconciled = false,
  unit?: string,
) {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(
    <Editor
      saved={saved}
      startsAs={countMethod}
      reconciled={reconciled}
      unit={unit}
      onSave={onSave}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Load' }));
  return {
    user,
    onSave,
    save: () => user.click(screen.getByRole('button', { name: 'Save' })),
  };
}

const field = (name: string | RegExp) => screen.getByLabelText(name);

describe('ItemSizeFields', () => {
  it('saves what the owner typed for a how-full item', async () => {
    const { user, onSave, save } = await show(null);

    await user.selectOptions(field('Measured in'), 'ml');
    await user.type(field('The open one, when full, holds (ml)'), '1,360');
    await user.selectOptions(field('Pack name'), 'can');
    await user.type(field('One sealed can holds (ml)'), '355');
    await user.type(field('Buy more when storage is below (cans)'), '2');
    await save();

    expect(onSave).toHaveBeenCalledWith({
      ...bottle,
      fullSize: 1360,
    });
  });

  it('says that both sizes are often the same', async () => {
    await show(bottle);

    expect(field('One sealed can holds (ml)')).toHaveAccessibleDescription(
      'The number on its label. Often the same as the open one.',
    );
  });

  it('shows the saved sizes and does not call them changed', async () => {
    const { user } = await show(bottle);

    expect(field('Measured in')).toHaveValue('ML');
    expect(field('The open one, when full, holds (ml)')).toHaveValue('360');
    expect(field('One sealed can holds (ml)')).toHaveValue('355');
    expect(screen.getByText('Not changed')).toBeVisible();

    await user.selectOptions(field('Pack name'), 'jar');
    expect(screen.getByText('Changed')).toBeVisible();
  });

  it('saves what one coffee shot uses, in tenths', async () => {
    const beans = { ...bottle, baseUnit: StockBaseUnit.G };
    const { user, onSave, save } = await show(beans);
    const shot = field('One coffee shot uses (g)');
    expect(shot).toHaveValue('');
    expect(shot).toHaveAttribute('inputmode', 'decimal');

    await user.type(shot, '4.5');
    await save();

    expect(onSave).toHaveBeenLastCalledWith({ ...beans, shotParts: 1080 });
  });

  it('shows a saved shot amount, and saves none when it is taken out', async () => {
    const beans = { ...bottle, baseUnit: StockBaseUnit.G, shotParts: 1080 };
    const { user, onSave, save } = await show(beans);
    expect(field('One coffee shot uses (g)')).toHaveValue('4.5');
    expect(screen.getByText('Not changed')).toBeVisible();

    await user.clear(field('One coffee shot uses (g)'));
    await save();

    expect(onSave).toHaveBeenLastCalledWith({ ...beans, shotParts: null });
  });

  it.each(['4.55', '0', '101', 'four'])(
    'refuses %s as a shot amount',
    async (typed) => {
      const { user, onSave, save } = await show({
        ...bottle,
        baseUnit: StockBaseUnit.G,
      });
      await user.click(field('One coffee shot uses (g)'));
      await user.paste(typed);
      await save();

      expect(onSave).toHaveBeenLastCalledWith(null);
      expect(field('One coffee shot uses (g)')).toBeInvalid();
      expect(screen.getByText(SHOT_AMOUNT_MESSAGE)).toBeVisible();
    },
  );

  it('asks for a shot amount only where a drink can use it', async () => {
    const { user, onSave, save } = await show({
      ...bottle,
      baseUnit: StockBaseUnit.G,
      shotParts: 1080,
    });
    await user.selectOptions(field('Measured in'), 'Pieces');

    expect(screen.queryByLabelText(/One coffee shot uses/)).not.toBeInTheDocument();
    await save();
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ shotParts: null }),
    );
  });

  it('does not keep 4.5 g as 4.5 ml', async () => {
    const { user, onSave, save } = await show({
      ...bottle,
      baseUnit: StockBaseUnit.G,
      shotParts: 1080,
    });
    await user.selectOptions(field('Measured in'), 'ml');
    expect(field('One coffee shot uses (ml)')).toHaveValue('');
    await save();
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ baseUnit: StockBaseUnit.ML, shotParts: null }),
    );

    await user.selectOptions(field('Measured in'), 'g');
    expect(field('One coffee shot uses (g)')).toHaveValue('4.5');

    // The same number in the other unit is a new amount.
    await user.selectOptions(field('Measured in'), 'ml');
    await user.type(field('One coffee shot uses (ml)'), '4.5');
    await save();
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ baseUnit: StockBaseUnit.ML, shotParts: 1080 }),
    );

    await user.type(field('One coffee shot uses (ml)'), '1');
    await user.selectOptions(field('Measured in'), 'g');
    expect(field('One coffee shot uses (g)')).toHaveValue('4.5');
  });

  it('does not send a shot amount that did not change', async () => {
    const { user, onSave, save } = await show({
      ...bottle,
      baseUnit: StockBaseUnit.G,
      shotParts: 1080,
    });
    await user.selectOptions(field('Pack name'), 'bag');
    await save();
    expect(onSave.mock.lastCall![0]).not.toHaveProperty('shotParts');
  });

  it('does not ask cups and lids for a shot amount', async () => {
    await show(bottle, CountMethod.QUANTITY, true);

    expect(screen.queryByLabelText(/One coffee shot uses/)).not.toBeInTheDocument();
  });

  it('saves an item without sizes as it was', async () => {
    const { onSave, save } = await show(NO_ITEM_SIZES, CountMethod.QUANTITY);

    await save();

    expect(onSave).toHaveBeenCalledWith(WITHOUT_SIZES);
  });

  it('says what is missing before storage counts toward the target', async () => {
    const { user } = await show(null);
    const hint = () => screen.queryByText(/does not count toward the target/);

    expect(hint()).toHaveTextContent(
      'Storage does not count toward the target yet. Choose what it is measured in. Enter how much the open one holds when full and how much one sealed pack holds.',
    );
    await user.selectOptions(field('Measured in'), 'g');
    await user.type(field('The open one, when full, holds (g)'), '1000');
    await user.selectOptions(field('Pack name'), 'bag');
    expect(hint()).toHaveTextContent('yet. Enter how much one sealed bag holds.');
    await user.type(field('One sealed bag holds (g)'), '1000');
    expect(hint()).not.toBeInTheDocument();
    // The note keeps its place, so the fields do not move.
    expect(
      screen.getByText(
        'Example: half at the counter and 2 sealed bags = 500 g + 2,000 g = 2,500 g.',
      ),
    ).toBeInTheDocument();
  });

  it('shows each problem at its own field and saves nothing', async () => {
    const { user, onSave, save } = await show(null);

    await user.type(field('The open one, when full, holds'), '1.5');
    await user.selectOptions(field('Pack name'), 'can');
    await save();

    expect(onSave).toHaveBeenCalledWith(null);
    expect(field('Measured in')).toHaveAccessibleDescription(
      /Choose what this item is measured in\.$/,
    );
    expect(field('The open one, when full, holds')).toHaveAccessibleDescription(
      /Enter a whole number from 1 to 1,000,000\./,
    );
    expect(field('One sealed can holds')).toHaveAccessibleDescription(
      'The number on its label. Often the same as the open one. Enter how much one pack holds.',
    );

    await user.type(field('One sealed can holds'), '355');
    expect(field('One sealed can holds')).not.toBeInvalid();
  });

  it('asks a counted item about packs and the open one only when it fits', async () => {
    const { user, onSave, save } = await show(null, CountMethod.QUANTITY);

    expect(screen.queryByLabelText(/^One full carton holds/)).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Cartons/ })).toBeChecked();
    expect(
      field('Buy more when storage is below (cartons)'),
    ).toBeInTheDocument();

    await user.selectOptions(field('Measured in'), 'ml');
    await user.type(field('One full carton holds (ml)'), '1000');
    await user.click(
      screen.getByRole('checkbox', { name: /Ask how full the open one is/ }),
    );
    await user.selectOptions(field('Pack name'), 'box');
    await user.type(field('One sealed box holds (ml)'), '12000');
    await user.click(screen.getByRole('radio', { name: /^Boxes/ }));
    await user.type(field('Buy more when storage is below (boxes)'), '1');
    await save();

    expect(onSave).toHaveBeenCalledWith({
      baseUnit: StockBaseUnit.ML,
      fullSize: 1000,
      packName: 'box',
      packSize: 12000,
      storageByPack: true,
      openOneMeasured: true,
      buyWhenStorageBelow: 1,
    });
  });

  it('leaves out a size that is not on the screen any more', async () => {
    const { user, onSave, save } = await show(null, CountMethod.QUANTITY);

    await user.selectOptions(field('Measured in'), 'ml');
    await user.type(field('One full carton holds (ml)'), '1000');
    await user.selectOptions(field('Measured in'), 'Pieces');
    await save();

    expect(onSave).toHaveBeenCalledWith({
      ...WITHOUT_SIZES,
      baseUnit: StockBaseUnit.PIECE,
    });
  });

  it('turns off the counted-item choices when the item becomes how full', async () => {
    const { user, onSave, save } = await show(
      { ...bottle, storageByPack: true, openOneMeasured: true },
      CountMethod.QUANTITY,
    );

    await user.click(screen.getByRole('button', { name: 'Count by level' }));

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await save();
    expect(onSave).toHaveBeenCalledWith({
      ...bottle,
      buyWhenStorageBelow: null,
    });
  });

  it('clears the limit when storage is counted in another way, and says so', async () => {
    const { user, onSave, save } = await show(bottle, CountMethod.QUANTITY);
    const cleared = /Storage is counted in another way now, so the old limit/;

    expect(field('Buy more when storage is below (cartons)')).toHaveValue('2');
    await user.click(screen.getByRole('radio', { name: /^Cans/ }));

    const limit = field('Buy more when storage is below (cans)');
    expect(limit).toHaveValue('');
    expect(limit).toHaveAccessibleDescription(cleared);
    await save();
    expect(onSave).toHaveBeenLastCalledWith({
      ...bottle,
      storageByPack: true,
      buyWhenStorageBelow: null,
    });

    await user.type(limit, '3');
    expect(limit).not.toHaveAccessibleDescription(cleared);
    await save();
    expect(onSave).toHaveBeenLastCalledWith({
      ...bottle,
      storageByPack: true,
      buyWhenStorageBelow: 3,
    });
  });

  it('gives the limit back when the count method goes back', async () => {
    const { user } = await show(bottle, CountMethod.QUANTITY);
    const limit = () => field(/^Buy more when storage is below/);

    await user.click(screen.getByRole('button', { name: 'Count by level' }));
    expect(limit()).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Count as before' }));
    expect(limit()).toHaveValue('2');
    expect(screen.getByText('Not changed')).toBeVisible();
  });

  it('offers only pieces for cups and lids that are compared with sales', async () => {
    const { user, onSave, save } = await show(
      { ...NO_ITEM_SIZES, baseUnit: StockBaseUnit.ML, fullSize: 1 },
      CountMethod.QUANTITY,
      true,
    );

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      screen.getByText(/Staff count these in pieces, at the counter and in storage/),
    ).toBeVisible();

    await save();
    expect(onSave).toHaveBeenLastCalledWith(null);
    expect(field('Measured in')).toHaveAccessibleDescription(
      /Cups and lids are compared with sales in pieces\. Choose Pieces\.$/,
    );

    await user.selectOptions(field('Measured in'), 'Pieces');
    await save();
    expect(onSave).toHaveBeenLastCalledWith({
      ...WITHOUT_SIZES,
      baseUnit: StockBaseUnit.PIECE,
      fullSize: 1,
    });
  });

  it.each(['1.5', '0', '1,000,001'])(
    'shows no example while a size is wrong: %s',
    async (wrong) => {
      const { user } = await show(bottle);
      const size = field('One sealed can holds (ml)');
      const status = () => document.querySelector('.item-sizes-status');
      expect(status()).toHaveTextContent(
        'Example: half at the counter and 2 sealed cans = 180 ml + 710 ml = 890 ml.',
      );

      await user.clear(size);
      await user.type(size, wrong);
      await user.tab();
      expect(status()).toHaveTextContent(
        /^The example shows when the numbers are right\.$/,
      );
      expect(size).toHaveAccessibleDescription(
        /Enter a whole number from 1 to 1,000,000\.$/,
      );

      // The message stays with its own box.
      await user.selectOptions(field('Pack name'), 'bottle');
      const renamed = field('One sealed bottle holds (ml)');
      expect(renamed).toBeInvalid();
      await user.clear(renamed);
      await user.type(renamed, '355');
      expect(renamed).not.toBeInvalid();
      expect(status()).toHaveTextContent('2 sealed bottles = 180 ml + 710 ml');
    },
  );

  it('gives a new counted item an example in its own unit', async () => {
    await show(null, CountMethod.QUANTITY);
    expect(field(/^One sealed pack holds/)).toHaveAccessibleDescription(
      'All cartons together. Example: 100',
    );
  });

  it.each([
    [CountMethod.LEVEL, false, /Staff see this word when they count storage\./],
    [CountMethod.QUANTITY, true, /Staff see this word when they count storage\./],
    [CountMethod.QUANTITY, false, /Used for deliveries and the Buy list\./],
  ])(
    'says where the pack name is used: %s, storage by pack %s',
    async (countMethod, storageByPack, help) => {
      await show({ ...bottle, storageByPack }, countMethod);
      expect(field('Pack name')).toHaveAccessibleDescription(help);
    },
  );

  it.each([
    ['carton', 'carton', 'cartons'],
    ['pack', null, 'packs'],
  ])(
    'keeps the two ways to count storage apart: unit %s, pack name %s',
    async (unit, packName, words) => {
      await show(
        { ...NO_ITEM_SIZES, packName, packSize: packName ? 12 : null },
        CountMethod.QUANTITY,
        false,
        unit,
      );
      expect(
        screen.getByRole('radio', { name: new RegExp(`^Single ${words}`) }),
      ).toBeChecked();
      expect(
        screen.getByRole('radio', { name: new RegExp(`^Whole sealed ${words}`) }),
      ).toBeVisible();
      expect(
        screen.getByText(new RegExp(`have the same name: ${words}\\.`)),
      ).toBeVisible();
    },
  );

  it('does not ask a how-full item for two words', async () => {
    await show(bottle, CountMethod.LEVEL, false, 'can');
    expect(screen.queryByText(/have the same name/)).not.toBeInTheDocument();
  });

  it('says nothing untrue about a unit that is a measure', async () => {
    await show(bottle, CountMethod.QUANTITY, false, 'kg');
    expect(field('A full one holds (ml)')).toBeVisible();
    expect(field(/^One sealed can holds/)).toHaveAccessibleDescription(
      'All of them together. Example: 12 of 1,000 ml are 12,000.',
    );
  });

  it('asks how many pieces a full one has', async () => {
    await show({ ...bottle, baseUnit: StockBaseUnit.PIECE });
    expect(field(/^The open one/)).toHaveAccessibleDescription(
      'How many pieces are in a full one. Example: 50',
    );
  });

  it('keeps the message of an empty box while another one is filled', async () => {
    const { user, save } = await show(null);
    await user.selectOptions(field('Pack name'), 'Another word…');
    await user.type(field(/^The open one/), '750');
    await save();
    expect(field('Measured in')).toBeInvalid();
    expect(field('Your word for the pack')).toBeInvalid();

    await user.selectOptions(field('Measured in'), 'ml');
    expect(field('Measured in')).not.toBeInvalid();
    expect(field('Your word for the pack')).toBeInvalid();
    await user.type(field('Your word for the pack'), 'canister');
    expect(field('Your word for the pack')).not.toBeInvalid();
  });

  it('asks for the measure before an example of packs', async () => {
    const { user } = await show(
      { ...bottle, baseUnit: null, fullSize: null },
      CountMethod.QUANTITY,
    );
    await user.click(screen.getByRole('radio', { name: /^Cans/ }));
    expect(
      screen.getByText(
        'Storage does not count toward the target yet. Choose what it is measured in.',
      ),
    ).toBeVisible();
  });

  it('agrees with the Buy list about "less than"', async () => {
    await show(bottle);
    expect(
      field('Buy more when storage is below (cans)'),
    ).toHaveAccessibleDescription(
      'You may leave this empty. With 2, this item is on the Buy list when storage has less than 2. Sealed ones at the counter count as storage.',
    );
    const isLow = (storageQuarters: number) =>
      storageIsLow(
        { ...bottle, countMethod: CountMethod.LEVEL },
        { storageQuarters, storageByPack: false },
      );
    expect([4, 7, 8].map(isLow)).toEqual([true, true, false]);
  });

  it('keeps a pack name of the owner, letter by letter', async () => {
    const { user, onSave, save } = await show(bottle);
    await user.selectOptions(field('Pack name'), 'Another word…');
    const own = field('Your word for the pack');
    expect(own).toHaveFocus();
    expect(own).toHaveValue('');

    await save();
    expect(onSave).toHaveBeenLastCalledWith(null);
    expect(own).toHaveAccessibleDescription(
      'Enter a word, or choose No pack name.',
    );
    expect(field('Pack name')).not.toBeInvalid();

    await user.type(own, 'canister');
    expect(field('One sealed canister holds (ml)')).toBeVisible();
    await save();
    expect(onSave).toHaveBeenLastCalledWith({ ...bottle, packName: 'canister' });

    await user.selectOptions(field('Pack name'), 'No pack name');
    expect(own).not.toBeInTheDocument();
    await save();
    expect(onSave).toHaveBeenLastCalledWith(null);
    expect(field('Pack name')).toBeInvalid();
  });

  it('opens a saved word that is not in the list, without the focus', async () => {
    const { onSave, save } = await show({ ...bottle, packName: 'canister' });
    expect(field('Pack name')).toHaveDisplayValue('Another word…');
    expect(field('Your word for the pack')).toHaveValue('canister');
    expect(field('Your word for the pack')).not.toHaveFocus();
    expect(screen.getByText('Not changed')).toBeVisible();
    await save();
    expect(onSave).toHaveBeenLastCalledWith({ ...bottle, packName: 'canister' });
  });

  it('shows "Cans" as can, and saves it as it was', async () => {
    const { onSave, save } = await show({ ...bottle, packName: 'Cans' });
    expect(field('Pack name')).toHaveValue('can');
    expect(screen.getByText('Not changed')).toBeVisible();
    await save();
    expect(onSave).toHaveBeenLastCalledWith({ ...bottle, packName: 'Cans' });
  });
});
