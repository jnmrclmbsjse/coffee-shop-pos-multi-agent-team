import {
  toWordings,
  wordingId,
  type OldExpense,
} from './old-expense-wordings';

let made = 0;
const expense = (
  description: string,
  values: Partial<Omit<OldExpense, 'tradingDay'>> & { date?: string } = {},
): OldExpense => {
  const { date = '2095-01-05', ...rest } = values;
  return {
    id: `expense-${(made += 1)}`,
    category: null,
    description,
    amountCents: 1_000,
    expenseCategoryId: null,
    tradingDay: { businessDate: new Date(`${date}T00:00:00.000Z`) },
    ...rest,
  };
};
const categories = [
  { id: 'ice', name: 'Ice' },
  { id: 'water', name: 'Water' },
];
const wordings = (...expenses: OldExpense[]) =>
  toWordings(expenses, categories, []);

describe('toWordings', () => {
  it('puts the same words together, whatever their capitals and spaces', () => {
    const list = wordings(
      expense('Tube  ice', { date: '2095-01-09', amountCents: 150 }),
      expense('tube ice', { date: '2095-01-02', amountCents: 250 }),
      expense(' tube\nice ', { date: '2095-01-05', amountCents: 300 }),
      expense('tube ice', { category: 'Stock' }),
    );
    expect(list).toEqual([
      {
        id: wordingId({ category: ' ', description: 'TUBE ICE' }),
        category: null,
        description: 'tube ice',
        entryCount: 3,
        totalCents: 700,
        firstDate: '2095-01-02',
        lastDate: '2095-01-09',
        savedCategoryId: null,
        suggestedCategoryId: 'ice',
      },
      expect.objectContaining({ category: 'Stock', entryCount: 1 }),
    ]);
  });

  it('never mixes the typed category with the description', () => {
    expect(wordingId({ category: 'Ice', description: 'tube' })).not.toBe(
      wordingId({ category: 'tube', description: 'Ice' }),
    );
    expect(wordingId({ category: null, description: 'ice tube' })).not.toBe(
      wordingId({ category: 'ice', description: 'tube' }),
    );
  });

  it('starts with the wording that was used most, then the largest total', () => {
    expect(
      wordings(
        expense('small'),
        expense('large', { amountCents: 9_000 }),
        expense('often'),
        expense('often'),
      ).map(({ description }) => description),
    ).toEqual(['often', 'large', 'small']);
  });

  it('is sorted only when every expense has the same category', () => {
    const [sorted] = wordings(
      expense('Ice', { expenseCategoryId: 'water' }),
      expense('ice', { expenseCategoryId: 'water' }),
    );
    expect(sorted).toMatchObject({
      savedCategoryId: 'water',
      suggestedCategoryId: null,
    });
    const [mixed] = wordings(
      expense('Ice', { expenseCategoryId: 'water' }),
      expense('ice'),
    );
    expect(mixed).toMatchObject({ savedCategoryId: null, entryCount: 2 });
  });

  it('suggests what the others with the same words have, before the words', () => {
    const suggested = (...links: (string | null)[]) =>
      wordings(
        ...links.map((expenseCategoryId) => expense('ice', { expenseCategoryId })),
      )[0]!.suggestedCategoryId;
    expect(suggested('water', null, 'water')).toBe('water');
    // The others do not agree, or have one that is hidden now.
    expect(suggested('water', 'other', null)).toBe('ice');
    expect(suggested('hidden', null)).toBe('ice');
  });
});
