import type { WordChoice } from '../ui/WordField';
import { packWord } from './stock-words';

const same = (word: string): WordChoice => ({ value: word, label: word });

/** What staff count. `pcs` is how pieces are saved. */
export const UNIT_WORDS: WordChoice[] = [
  { value: 'pcs', label: 'pieces' },
  ...[
    'bag',
    'bottle',
    'box',
    'bundle',
    'can',
    'carton',
    'container',
    'cooler',
    'jar',
    'pack',
    'sachet',
    'tub',
  ].map(same),
];

export const PACK_WORDS: WordChoice[] = [
  { value: '', label: 'No pack name' },
  ...[
    'bag',
    'bottle',
    'box',
    'bundle',
    'can',
    'carton',
    'case',
    'jar',
    'pack',
    'roll',
    'sachet',
    'sleeve',
    'tub',
  ].map(same),
];

/** `Cartons` and `carton` are one word, and `pc` and `pieces` too. */
function plainWord(word: string): string {
  const typed = word.trim().toLowerCase();
  if (/^(pcs?|pieces?)\.?$/.test(typed)) return 'pcs';
  return typed && packWord(typed, 1);
}

export const isSameWord = (one: string, other: string) =>
  plainWord(one) === plainWord(other);

/** The choice that says the same as a saved word. Undefined for another word. */
export const choiceOf = (words: WordChoice[], word: string) =>
  words.find(({ value }) => isSameWord(value, word))?.value;
