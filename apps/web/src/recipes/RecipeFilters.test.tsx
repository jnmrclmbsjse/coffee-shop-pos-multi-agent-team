import type { RecipeTask } from '@coffee-shop/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listRecipeTasks } from './api';
import {
  type RecipeFilter,
  RecipeFilters,
  useRecipeTasks,
} from './RecipeFilters';

vi.mock('./api');

const task = (productId: string, noList: boolean, amountMissing: boolean) =>
  ({
    productId,
    productName: productId,
    usesNoIngredients: false,
    noList,
    amountMissing,
    canCopy: !noList,
  }) satisfies RecipeTask;

function ProductList({ products }: { products: string[] }) {
  const tasks = useRecipeTasks();
  const [filter, setFilter] = useState<RecipeFilter>('');
  return (
    <>
      <RecipeFilters
        tasks={tasks}
        productIds={products}
        value={filter}
        onChange={setFilter}
      />
      <ul>
        {products
          .filter((id) => tasks.matches(id, filter))
          .map((id) => (
            <li key={id}>{id}</li>
          ))}
      </ul>
    </>
  );
}
const listed = () =>
  screen.getAllByRole('listitem').map((product) => product.textContent);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listRecipeTasks).mockResolvedValue([
    task('Latte', false, false),
    task('Mocha', false, true),
    task('Matcha', true, false),
    task('Cocoa', true, true),
  ]);
});

describe('RecipeFilters', () => {
  it('counts and shows the products of the list that need work', async () => {
    const user = userEvent.setup();
    render(<ProductList products={['Latte', 'Mocha', 'Matcha', 'Old drink']} />);

    await user.click(
      await screen.findByRole('button', { name: 'No ingredient list 1' }),
    );
    expect(listed()).toEqual(['Matcha']);

    await user.click(screen.getByRole('button', { name: 'Amount missing 1' }));
    expect(listed()).toEqual(['Mocha']);
    expect(
      screen.getByRole('button', { name: 'Amount missing 1' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Amount missing 1' }));
    expect(listed()).toHaveLength(4);
  });

  it('says that it could not check, and tries again', async () => {
    vi.mocked(listRecipeTasks).mockRejectedValueOnce(new TypeError('Failed'));
    const user = userEvent.setup();
    render(<ProductList products={['Matcha']} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Recipes could not be checked.',
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByRole('button', { name: 'No ingredient list 1' }),
    ).toBeEnabled();
  });
});
