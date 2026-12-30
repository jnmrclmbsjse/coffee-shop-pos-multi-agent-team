import { suggestExpenseCategory } from './expense-suggestions';

const NAMES = [
  'Ice',
  'Helper pay',
  'Yakult',
  'Water',
  'Transport',
  'Supplies',
  'Utilities',
  'Rent',
  'Salary',
  'Other',
];
const named = (...names: string[]) => names.map((name) => ({ id: name, name }));

function suggest(
  description: string,
  category: string | null = null,
  categories = named(...NAMES),
) {
  return suggestExpenseCategory({ category, description }, categories, [
    'Maya',
    'Ana Cruz',
  ]);
}

describe('suggestExpenseCategory', () => {
  it.each([
    ['2 bags of ICE', 'Ice'],
    ['yelo', 'Ice'],
    ['Mineral, 3 gal', 'Water'],
    ['tubig', 'Water'],
    ['Yakult (10 pcs)', 'Yakult'],
    ['helper - closing', 'Helper pay'],
    ['Pamasahe', 'Transport'],
    ['grab', 'Transport'],
    ['delivery fee', 'Transport'],
    ['Wi-Fi', 'Utilities'],
    ['load for the phone', 'Utilities'],
    ['meralco', 'Utilities'],
    ['upa', 'Rent'],
    ['Cash advance', 'Salary'],
    ['sweldo', 'Salary'],
    ['dishwashing soap + tissue', 'Supplies'],
  ])('finds the category of "%s"', (description, expected) => {
    expect(suggest(description)).toBe(expected);
  });

  it.each([
    'Water and transpo',
    'Grab, ice',
    'water bill',
    'Maya transpo advance',
  ])('leaves "%s" to the owner, because it fits two', (description) => {
    expect(suggest(description)).toBeNull();
  });

  it.each(['rice', 'spice', 'Icee', 'price list', 'Current', 'download', 'Bruno', ''])(
    'finds nothing in "%s": only whole words count',
    (description) => {
      expect(suggest(description)).toBeNull();
    },
  );

  it.each(['ice cream', 'Electric fan'])(
    'does not take "%s" for the word inside it',
    (description) => {
      expect(suggest(description)).toBeNull();
    },
  );

  it('lets the typed name of a category win over every other word', () => {
    expect(suggest('grab and soap', ' water ')).toBe('Water');
    expect(suggest('', 'Gas', named(...NAMES, 'Gas'))).toBe('Gas');
    expect(suggest('gas', null, named(...NAMES, 'Gas'))).toBe('Gas');
    // Water and transport again: the typed words are not a category.
    expect(suggest('Water', 'transpo')).toBeNull();
  });

  it('takes a description that is only the name of a staff member as salary', () => {
    expect(suggest('maya')).toBe('Salary');
    expect(suggest(' Ana  Cruz ')).toBe('Salary');
    expect(suggest('for Maya')).toBeNull();
    expect(suggest('Maya', 'transpo')).toBeNull();
  });

  it.each(['', '-', '???'])('finds nothing in "%s": it has no words', (text) => {
    expect(suggest(text, text, named(...NAMES, '***'))).toBeNull();
  });

  it('suggests nothing for a category that was renamed or hidden', () => {
    const without = named(...NAMES.filter((name) => name !== 'Ice'), 'Cold');
    expect(suggest('ice', null, without)).toBeNull();
    expect(suggest('ice', 'Ice', without)).toBeNull();
    // Still two meanings, so the one that is left is no safe choice.
    expect(suggest('ice, grab', null, without)).toBeNull();
  });
});
