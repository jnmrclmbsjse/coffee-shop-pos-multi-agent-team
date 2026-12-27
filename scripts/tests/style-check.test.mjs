import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStyles } from '../style-check.mjs';

const list = {
  allowed: {
    'text size': ['14px', '15px', '16px'],
    padding: ['0', 'var(--space-3)', 'var(--space-4)'],
    'button height': ['44px', '48px'],
    breakpoint: ['max-width 900px'],
  },
  legacy: { 'text size': { '12px': 1 }, padding: { '9px': 3, '11px': 1 } },
};
const old = `
  .a { font-size: 12px; padding: 9px 11px; }
  .b { padding: 9px 0; }
  .c { padding: 0 9px; }
`;
const problemsIn = (css) =>
  checkStyles([{ file: 'page.css', css }], list).problems;

const cases = [
  ['UnchangedOldStyles', old, null],
  ['StandardValues', `${old} .d { font-size: 15px; padding: 0 var(--space-3); }`, null],
  ['NewTextSize_NamesTheNearest', `${old} .d { font-size: 15.5px; }`, /15\.5px.*Nearest: 15px/],
  ['NewButtonHeight', `${old} .x-button { min-height: 40px; }`, /button height "40px"/],
  ['HeightOfAnotherPart', `${old} .chart { height: 173px; }`, null],
  ['NewBreakpoint', `${old} @media (max-width: 899px) { .d { color: red; } }`, /breakpoint "max-width 899px"/],
  ['OldValueUsedMore', `${old} .d { font-size: 12px; }`, /used 2 times, and 1 is the limit/],
  ['OldValueUsedLess_AsksForALowerNumber', old.replace('.c { padding: 0 9px; }', ''), /down from 3 to 2.*--lower/],
  ['OldValueSwappedForANewOne', old.replace('0 9px', '0 10px'), /padding "10px" is not standard/],
  ['TintInOklab', `${old} .d { color: color-mix(in oklab, red, white); }`, null],
  ['TintInOklch', `${old} .d { color: color-mix(in oklch, red, white); }`, /Use oklab/],
  ['HoverWithoutGuard', `${old} .d:hover { color: red; }`, /needs @media \(hover: hover\)/],
  ['HoverWithGuard', `${old} @media (hover: hover) { .d:hover { color: red; } }`, null],
  ['NotAHoverRule', `${old} .d:not(:hover) { color: red; }`, null],
  ['HoverGuardTurnedAround', `${old} @media not (hover: hover) { .d:hover { color: red; } }`, /needs @media/],
  ['HoverGuardWithAnOr', `${old} @media (hover: hover), (max-width: 900px) { .d:hover { color: red; } }`, /needs @media/],
  ['HoverGuardInsideNot', `${old} @media screen and (not (hover: hover)) { .d:hover { color: red; } }`, /needs @media/],
  ['SharedPartResized', `${old} .page .ui-button { --ui-button-text: 17px; }`, /Only ui\.css sets --ui-/],
  ['TextSizeInFontShorthand', `${old} .d { font: 700 17px/1 serif; }`, /text size "17px"/],
  ['InheritedFont', `${old} .d { font: inherit; }`, null],
  ['BreakpointAsARange', `${old} @media (width <= 899px) { .d { color: red; } }`, /breakpoint/],
  ['BreakpointOnAContainer', `${old} @container (max-width: 899px) { .d { color: red; } }`, /breakpoint/],
  ['StandardValueMarkedImportant', `${old} .d { font-size: 14px !important; padding: 0px; }`, null],
  ['BraceInsideAString', `${old} .d::before { content: '}'; }`, null],
  ['ValueInsideAComment', `${old} /* .d { font-size: 99px; } */`, null],
];

for (const [name, css, refused] of cases) {
  test(`StyleCheck_${name}_${refused ? 'Refuses' : 'Allows'}`, () => {
    const problems = problemsIn(css);
    if (!refused) assert.deepEqual(problems, []);
    else {
      assert.equal(problems.filter((problem) => refused.test(problem)).length, 1, problems.join('\n'));
    }
  });
}

test('StyleCheck_BrokenStylesheet_FailsLoudly', () => {
  assert.throws(() => problemsIn('.a { color: red;'), /Unclosed block/);
  assert.throws(() => problemsIn('.a { .b { color: red; } }'), /Nested rule/);
});
