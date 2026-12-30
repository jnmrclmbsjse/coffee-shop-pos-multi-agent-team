/**
 * Common English and Filipino words, under the name of the starting category
 * they belong to. They are kept as plain text, between spaces.
 */
const WORDS: readonly (readonly [category: string, words: readonly string[]])[] =
  [
    ['Ice', ['ice', 'yelo']],
    ['Helper pay', ['helper', 'helpers', 'kasambahay', 'katulong']],
    ['Yakult', ['yakult']],
    ['Water', ['water', 'tubig', 'mineral', 'distilled']],
    [
      'Transport',
      [
        'angkas',
        'courier',
        'delivery',
        'diesel',
        'fare',
        'gasolina',
        'gasoline',
        'grab',
        'jeep',
        'jeepney',
        'joyride',
        'lalamove',
        'pamasahe',
        'parking',
        'taxi',
        'toll',
        'transpo',
        'transport',
        'transportation',
        'tricycle',
        'trike',
      ],
    ],
    [
      'Supplies',
      [
        'alcohol',
        'ballpen',
        'basahan',
        'bleach',
        'broom',
        'cups',
        'detergent',
        'dishwashing',
        'garbage bag',
        'garbage bags',
        'gloves',
        'lids',
        'mop',
        'napkin',
        'napkins',
        'paper',
        'plastic',
        'receipt roll',
        'receipt rolls',
        'sabon',
        'soap',
        'sponge',
        'straw',
        'straws',
        'supplies',
        'supply',
        'tape',
        'tissue',
        'tissues',
        'trash bag',
        'trash bags',
        'walis',
      ],
    ],
    [
      'Utilities',
      [
        'bill',
        'bills',
        'electric',
        'electricity',
        'internet',
        'kuryente',
        'load',
        'meralco',
        'utilities',
        'utility',
        'wi fi',
        'wifi',
      ],
    ],
    ['Rent', ['rent', 'rental', 'renta', 'upa']],
    [
      'Salary',
      ['advance', 'bale', 'sahod', 'salary', 'suweldo', 'sweldo', 'wage', 'wages'],
    ],
    // Fits no category, so nothing is suggested for it.
    ['', ['ice cream', 'electric fan']],
  ];

const SALARY = 'Salary';

/** Letters and digits in lower case, with one space around each word. */
function asWords(text: string | null): string {
  const words = (text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  return words ? ` ${words.join(' ')} ` : '';
}

/**
 * The category that these words most likely belong to, or null when there is
 * none or more than one. Only the owner decides, so a doubt gives nothing.
 *
 * `categories` are the ones that can be chosen. A starting category that was
 * renamed or hidden is not among them, and its words then suggest nothing.
 */
export function suggestExpenseCategory(
  words: { category: string | null; description: string },
  categories: readonly { id: string; name: string }[],
  staffNames: readonly string[],
): string | null {
  const typed = asWords(words.category);
  const description = asWords(words.description);
  // Else it would fit a category whose name has only signs.
  if (typed === '' && description === '') return null;
  const named = (name: string) =>
    categories.find((category) => asWords(category.name) === asWords(name))?.id ??
    null;

  const exact = named(typed || description);
  if (exact !== null) return exact;

  const fits = WORDS.filter(([, list]) =>
    list.some(
      (word) =>
        typed.includes(` ${word} `) || description.includes(` ${word} `),
    ),
  ).map(([category]) => category);
  if (
    description !== '' &&
    !fits.includes(SALARY) &&
    staffNames.some((name) => asWords(name) === description)
  ) {
    fits.push(SALARY);
  }
  return fits.length === 1 && fits[0] ? named(fits[0]) : null;
}
