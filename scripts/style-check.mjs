#!/usr/bin/env node
/**
 * Stops one-off styles. Reads every stylesheet in apps/web/src and compares it
 * with scripts/style-check.json:
 *
 *   allowed  the standard values. Free to use.
 *   legacy   old values, with the number of places that use each one. A number
 *            may only go down.
 *
 *   node scripts/style-check.mjs            check
 *   node scripts/style-check.mjs --lower    record lower numbers after a clean-up
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const listPath = path.join(root, 'scripts/style-check.json');

/** Every rule, with the at-rules around it. Comments become spaces. */
export function parseRules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, ' '),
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
      if (prelude.startsWith('@media')) {
        medias.push({ condition: prelude, line: lineAt(index) });
      }
      from = index + 1;
    } else if (text[index] === '}') {
      const block = open.pop();
      if (!block) throw new Error(`Unmatched } on line ${lineAt(index)}`);
      if (!block.prelude.startsWith('@')) {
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
      /(?<![\w-])(font-size|padding(?:-[a-z]+)*|min-height|height)\s*:\s*([^;]+)/g,
    )) {
      const value = raw.trim().replace(/\s+/g, ' ');
      const at = line + body.slice(0, body.indexOf(declaration)).split('\n').length - 1;
      if (property === 'font-size') {
        found.push(['text size', value, at]);
      } else if (property.startsWith('padding')) {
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
  }
  return found;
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
  for (const { file, css } of sources) {
    const { rules } = parseRules(css);
    for (const { selector, body, line, parents } of rules) {
      if (
        selector.includes(':hover') &&
        !parents.some((parent) => parent.includes('(hover: hover)'))
      ) {
        problems.push(
          `${file}:${line}: "${selector}" needs @media (hover: hover). An iPad keeps the hover look after a tap.`,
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

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
