import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  CountMethod,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type StockItemSizes,
} from '@coffee-shop/shared';
import { ItemSizeFields } from './ItemSizeFields';
import { useItemSizes } from './use-item-sizes';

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
  onSave,
}: {
  saved: StockItemSizes | null;
  startsAs: CountMethod;
  reconciled: boolean;
  onSave: (sizes: StockItemSizes | null) => void;
}) {
  const [countMethod, setCountMethod] = useState(startsAs);
  const sizes = useItemSizes();
  const item = { countMethod, reconciled };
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
) {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(
    <Editor
      saved={saved}
      startsAs={countMethod}
      reconciled={reconciled}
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
    await user.type(field('A full one holds (ml)'), '1,360');
    await user.type(field('Pack name'), ' can ');
    await user.type(field('One can holds (ml)'), '355');
    await user.type(field('Buy more when storage is below (packs)'), '2');
    await save();

    expect(onSave).toHaveBeenCalledWith({
      ...bottle,
      fullSize: 1360,
    });
  });

  it('shows the saved sizes and does not call them changed', async () => {
    const { user } = await show(bottle);

    expect(field('Measured in')).toHaveValue('ML');
    expect(field('A full one holds (ml)')).toHaveValue('360');
    expect(field('One can holds (ml)')).toHaveValue('355');
    expect(screen.getByText('Not changed')).toBeVisible();

    await user.type(field('Pack name'), 's');
    expect(screen.getByText('Changed')).toBeVisible();
  });

  it('saves an item without sizes as it was', async () => {
    const { onSave, save } = await show(NO_ITEM_SIZES, CountMethod.QUANTITY);

    await save();

    expect(onSave).toHaveBeenCalledWith(NO_ITEM_SIZES);
  });

  it('says what is missing before storage counts toward the target', async () => {
    const { user } = await show(null);
    const hint = () => screen.queryByText(/does not count toward the target/);

    expect(hint()).toHaveTextContent(
      'Storage does not count toward the target yet. Choose what it is measured in. Enter how much a full one holds and how much one pack holds.',
    );
    await user.selectOptions(field('Measured in'), 'g');
    await user.type(field('A full one holds (g)'), '1000');
    await user.type(field('Pack name'), 'bag');
    expect(hint()).toHaveTextContent('yet. Enter how much one bag holds.');
    await user.type(field('One bag holds (g)'), '1000');
    expect(hint()).not.toBeInTheDocument();
  });

  it('shows each problem at its own field and saves nothing', async () => {
    const { user, onSave, save } = await show(null);

    await user.type(field('A full one holds'), '1.5');
    await user.type(field('Pack name'), 'can');
    await save();

    expect(onSave).toHaveBeenCalledWith(null);
    expect(field('Measured in')).toHaveAccessibleDescription(
      'Choose what this item is measured in.',
    );
    expect(field('A full one holds')).toHaveAccessibleDescription(
      /Enter a whole number from 1 to 1,000,000\./,
    );
    expect(field('One can holds')).toHaveAccessibleDescription(
      'Enter how much one pack holds.',
    );

    await user.type(field('One can holds'), '355');
    expect(field('One can holds')).not.toBeInvalid();
  });

  it('asks a counted item about packs and the open one only when it fits', async () => {
    const { user, onSave, save } = await show(null, CountMethod.QUANTITY);

    expect(screen.queryByLabelText(/A full one holds/)).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Pieces/ })).toBeChecked();
    expect(
      field('Buy more when storage is below (pieces)'),
    ).toBeInTheDocument();

    await user.selectOptions(field('Measured in'), 'ml');
    await user.type(field('A full one holds (ml)'), '1000');
    await user.click(
      screen.getByRole('checkbox', { name: /Ask how full the open one is/ }),
    );
    await user.type(field('Pack name'), 'box');
    await user.type(field('One box holds (ml)'), '12000');
    await user.click(screen.getByRole('radio', { name: /^Packs/ }));
    await user.type(field('Buy more when storage is below (packs)'), '1');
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
    await user.type(field('A full one holds (ml)'), '1000');
    await user.selectOptions(field('Measured in'), 'Pieces');
    await save();

    expect(onSave).toHaveBeenCalledWith({
      ...NO_ITEM_SIZES,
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

    expect(field('Buy more when storage is below (pieces)')).toHaveValue('2');
    await user.click(screen.getByRole('radio', { name: /^Packs/ }));

    const limit = field('Buy more when storage is below (packs)');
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
      'Cups and lids are compared with sales in pieces. Choose Pieces.',
    );

    await user.selectOptions(field('Measured in'), 'Pieces');
    await save();
    expect(onSave).toHaveBeenLastCalledWith({
      ...NO_ITEM_SIZES,
      baseUnit: StockBaseUnit.PIECE,
      fullSize: 1,
    });
  });
});
