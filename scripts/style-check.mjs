#!/usr/bin/env node
/**
 * Stops one-off styles. Reads every stylesheet in apps/web/src and compares it
 * with scripts/style-check.json:
 *
 *   allowed  the standard values. Free to use.
 *   legacy   old values, with the number of places that use each one. A number
 *            may only go down.
 *
 * A fixed colour is allowed only in ui/tokens.css, which gives every token a
 * light and a dark value.
 *
 *   node scripts/style-check.mjs            check
 *   node scripts/style-check.mjs --lower    record lower numbers after a clean-up
 */
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const listPath = path.join(root, 'scripts/style-check.json');

/** Every rule, with the at-rules around it. Comments and strings are blanked. */
export function parseRules(source) {
  const text = source.replace(
    /\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g,
    (found) => found.replace(/[^\n]/g, ' '),
  );
  const rules = [];
  const medias = [];
  const open = [];
  let from = 0;
  const lineAt = (index) => text.slice(0, index).split('\n').length;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '{') {
      const prelude = text.slice(from, index).trim().replace(/\s+/g, ' ');
      open.push({ prelude, start: index + 1 });
      if (/^@(media|container)/.test(prelude)) {
        medias.push({ condition: prelude, line: lineAt(index) });
      }
      from = index + 1;
    } else if (text[index] === '}') {
      const block = open.pop();
      if (!block) throw new Error(`Unmatched } on line ${lineAt(index)}`);
      if (!block.prelude.startsWith('@')) {
        if (open.some((parent) => !parent.prelude.startsWith('@'))) {
          throw new Error(
            `Nested rule "${block.prelude}" on line ${lineAt(index)}. Write it as its own rule.`,
          );
        }
        rules.push({
          selector: block.prelude,
          body: text.slice(block.start, index),
          line: lineAt(block.start),
          parents: open.map((parent) => parent.prelude),
        });
      }
      from = index + 1;
    } else if (text[index] === ';' && open.length === 0) {
      from = index + 1;
    }
  }
  if (open.length) throw new Error(`Unclosed block: ${open[0].prelude}`);
  return { rules, medias };
}

/** `[kind, value, line]` for each value the check cares about. */
export function collectValues(source) {
  const { rules, medias } = parseRules(source);
  const found = [];
  for (const { selector, body, line } of rules) {
    for (const [declaration, property, raw] of body.matchAll(
      /(?<![\w-])(font-size|font|padding(?:-[a-z]+)*|(?:min-)?(?:height|block-size))\s*:\s*([^;]+)/gi,
    )) {
      const value = raw
        .replace(/!important/i, '')
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/(?<![\d.])0(?:px|rem|em)\b/g, '0');
      const at = line + body.slice(0, body.indexOf(declaration)).split('\n').length - 1;
      const name = property.toLowerCase();
      if (name === 'font') {
        const size = /(?:^|\s)((?:[\d.]+(?:px|r?em|pt|%)|(?:var|clamp|calc)\())/.exec(value);
        if (size) found.push(['text size', splitValue(value.slice(size.index).trim())[0].replace(/\/[^/)]*$/, ''), at]);
      } else if (name === 'font-size') {
        found.push(['text size', value, at]);
      } else if (name.startsWith('padding')) {
        for (const part of splitValue(value)) found.push(['padding', part, at]);
      } else if (/button|btn/i.test(selector)) {
        found.push(['button height', value, at]);
      }
    }
  }
  for (const { condition, line } of medias) {
    for (const [, side, value] of condition.matchAll(
      /\((min-width|max-width):\s*([^)]+)\)/g,
    )) {
      found.push(['breakpoint', `${side} ${value.trim()}`, line]);
    }
    if (/[<>]|\((?:min-|max-)?(?:inline-size|device-width)|\(width\s*:/.test(condition)) {
      found.push(['breakpoint', condition.replace(/^@\w+ /, ''), line]);
    }
  }
  return found;
}

const TOKEN_LIST = 'apps/web/src/ui/tokens.css';
const COLOUR_NAMES =
  'aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|dark[a-z]+|deeppink|deepskyblue|dimgr[ae]y|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gr[ae]y|green|greenyellow|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|light[a-z]+|lime|limegreen|linen|magenta|maroon|medium[a-z]+|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|pale[a-z]+|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategr[ae]y|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen';
const FIXED_COLOUR = new RegExp(
  `#[0-9a-f]{3,8}(?![\\w-])|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\(|(?<![\\w-])(?:${COLOUR_NAMES})(?![\\w-])`,
  'i',
);
const COLOUR_PROPERTY =
  /^(?:--[\w-]+|(?:[a-z-]*-)?color|background(?:-image)?|border(?:-[a-z-]+)?|outline|-webkit-text-stroke|(?:box|text)-shadow|fill|stroke|filter|text-decoration|column-rule)$/;

/** Colours written outside the token list, and text in a page colour. */
function colourProblems(file, source, tokens) {
  const problems = [];
  // Only comments are blanked here: a drawing in url("…") can hold a colour.
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (found) =>
    found.replace(/[^\n]/g, ' '),
  );
  for (const match of text.matchAll(
    /(?<=[{;]\s*)([\w-]+)\s*:\s*((?:"[^"]*"|'[^']*'|[^;{}"'])+)/g,
  )) {
    const property = match[1].toLowerCase();
    const value = match[2].trim();
    const at = `${file}:${text.slice(0, match.index).split('\n').length}`;
    if (
      COLOUR_PROPERTY.test(property) &&
      FIXED_COLOUR.test(value.replaceAll('%23', '#'))
    ) {
      problems.push(
        `${at}: "${property}: ${value.slice(0, 60)}" is a fixed colour. Use a token from ui/tokens.css.`,
      );
    }
    if (COLOUR_PROPERTY.test(property)) {
      for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
        if (tokens.has(name)) continue;
        problems.push(
          `${at}: ${name} is in no stylesheet, so "${property}" does nothing. Use a token from ui/tokens.css.`,
        );
      }
    }
    if (
      property === 'color' &&
      /^var\(\s*--(?:surface|surface-subtle|bg)\s*\)/.test(value)
    ) {
      problems.push(
        `${at}: text in ${value} turns dark in dark mode. Use --on-accent or --on-inverse.`,
      );
    }
  }
  return problems;
}

/** Each custom property that a stylesheet sets. */
function definedTokens(sources) {
  return new Set(
    sources.flatMap(({ css }) =>
      parseRules(css).rules.flatMap(({ body }) => body.match(/--[\w-]+(?=\s*:)/g) ?? []),
    ),
  );
}

/** Every colour token needs a light and a dark value. */
function tokenListProblems(file, source) {
  const [light, dark] = source
    .split("[data-theme='dark']")
    .map((part) => new Set(part.match(/--[\w-]+(?=\s*:)/g)));
  if (!dark) return [`${file}: there is no dark list.`];
  return [
    ...[...light].filter((name) => !dark.has(name)).map((name) => `${file}: ${name} has no dark value.`),
    ...[...dark].filter((name) => !light.has(name)).map((name) => `${file}: ${name} has no light value.`),
  ];
}

/** Split on spaces that are not inside brackets. */
function splitValue(value) {
  return value.match(/(?:[^\s(]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];
}

function nearest(value, allowed) {
  const size = Number.parseFloat(value.replace(/^[a-z-]+ /, ''));
  const options = allowed
    .map((option) => [option, Number.parseFloat(option.replace(/^[a-z-]+ /, ''))])
    .filter(([, number]) => Number.isFinite(number));
  if (!Number.isFinite(size) || options.length === 0) return allowed.join(', ');
  options.sort((a, b) => Math.abs(a[1] - size) - Math.abs(b[1] - size));
  return options[0][0];
}

function countLegacy(sources, allowed) {
  const counts = {};
  const places = {};
  for (const { file, css } of sources) {
    for (const [kind, value, line] of collectValues(css)) {
      if (allowed[kind].includes(value)) continue;
      counts[kind] ??= {};
      counts[kind][value] = (counts[kind][value] ?? 0) + 1;
      (places[`${kind}|${value}`] ??= []).push(`${file}:${line}`);
    }
  }
  return { counts, places };
}

/** @returns {{ problems: string[], lowered: object }} */
export function checkStyles(sources, { allowed, legacy }) {
  const problems = [];
  const { counts, places } = countLegacy(sources, allowed);

  for (const [kind, values] of Object.entries(counts)) {
    for (const [value, count] of Object.entries(values)) {
      const recorded = legacy[kind]?.[value] ?? 0;
      if (count <= recorded) continue;
      const where = places[`${kind}|${value}`];
      problems.push(
        recorded === 0
          ? `${where.join(', ')}: ${kind} "${value}" is not standard. Nearest: ${nearest(value, allowed[kind])}.`
          : `${kind} "${value}" is used ${count} times, and ${recorded} is the limit. Nearest: ${nearest(value, allowed[kind])}. Used at ${where.join(', ')}.`,
      );
    }
  }
  for (const [kind, values] of Object.entries(legacy)) {
    for (const [value, recorded] of Object.entries(values)) {
      const count = counts[kind]?.[value] ?? 0;
      if (count < recorded) {
        problems.push(
          `${kind} "${value}" is down from ${recorded} to ${count}. Run: node scripts/style-check.mjs --lower`,
        );
      }
    }
  }
  const tokens = definedTokens(sources);
  for (const { file, css } of sources) {
    const { rules } = parseRules(css);
    problems.push(
      ...(file === TOKEN_LIST
        ? tokenListProblems(file, css)
        : colourProblems(file, css, tokens)),
    );
    for (const { selector, body, line, parents } of rules) {
      if (
        selector.replace(/:not\([^)]*\)/g, '').includes(':hover') &&
        !parents.some(
          (parent) =>
            /^@media\b/.test(parent) &&
            !/\bnot\b/.test(parent) &&
            // A comma means "or", so every part needs the guard.
            parent.split(',').every((part) => /\(hover:\s*hover\)/.test(part)),
        )
      ) {
        problems.push(
          `${file}:${line}: "${selector}" needs @media (hover: hover). An iPad keeps the hover look after a tap.`,
        );
      }
      if (/--ui-[\w-]+\s*:/.test(body) && path.basename(file) !== 'ui.css') {
        problems.push(
          `${file}:${line}: "${selector}" changes the size of a shared part. Only ui.css sets --ui-* values.`,
        );
      }
      // One rule at a time. The e2e contrast tests cover the cascade.
      if (
        /(?<![\w-])color:\s*var\(\s*--on-accent\s*\)/.test(body) &&
        /background(?:-color)?:\s*var\(\s*--(?:accent|danger)\s*\)/.test(body)
      ) {
        problems.push(
          `${file}:${line}: "${selector}" has white text on a colour that is too light. Use --accent-hover or --danger-fill.`,
        );
      }
      if (/color-mix\(\s*in oklch/.test(body)) {
        problems.push(
          `${file}:${line}: "${selector}" mixes a colour in oklch, which turns green pink. Use oklab.`,
        );
      }
    }
  }
  return { problems, lowered: counts };
}

function readSources() {
  const base = path.join(root, 'apps/web/src');
  return readdirSync(base, { recursive: true })
    .filter((file) => file.endsWith('.css'))
    .sort()
    .map((file) => ({
      file: path.join('apps/web/src', file),
      css: readFileSync(path.join(base, file), 'utf8'),
    }));
}

function main() {
  const list = JSON.parse(readFileSync(listPath, 'utf8'));
  const sources = readSources();
  if (sources.length === 0) {
    throw new Error('No stylesheets found in apps/web/src. Fix the path in scripts/style-check.mjs.');
  }
  if (process.argv.includes('--lower')) {
    const { lowered } = checkStyles(sources, list);
    const legacy = {};
    for (const [kind, values] of Object.entries(list.legacy)) {
      legacy[kind] = {};
      for (const [value, recorded] of Object.entries(values)) {
        const count = Math.min(recorded, lowered[kind]?.[value] ?? 0);
        if (count > 0) legacy[kind][value] = count;
      }
    }
    list.legacy = legacy;
    writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`);
  }
  const { problems } = checkStyles(sources, list);
  if (problems.length) {
    console.error(problems.map((problem) => `FAIL: ${problem}`).join('\n'));
    console.error('The rules are in docs/design/ui-invariants.md.');
    process.exit(1);
  }
  console.log(`style-check: ${sources.length} stylesheets passed`);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
