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
const TOKEN_LIST = 'apps/web/src/ui/tokens.css';
const names = ['fg', 'surface', 'accent', 'accent-hover', 'danger', 'danger-fill', 'on-accent', 'green-ink'];
const values = names.map((name) => `--${name}: #111;`).join(' ');
const tokenList = {
  file: TOKEN_LIST,
  css: `:root { ${values} } :root[data-theme='dark'] { ${values} }`,
};
const problemsIn = (css, file = 'page.css') =>
  checkStyles([{ file, css }, tokenList], list).problems;

const cases = [
  ['UnchangedOldStyles', old, null],
  ['StandardValues', `${old} .d { font-size: 15px; padding: 0 var(--space-3); }`, null],
  ['NewTextSize_NamesTheNearest', `${old} .d { font-size: 15.5px; }`, /15\.5px.*Nearest: 15px/],
  ['NewButtonHeight', `${old} .x-button { min-height: 40px; }`, /button height "40px"/],
  ['HeightOfAnotherPart', `${old} .chart { height: 173px; }`, null],
  ['NewBreakpoint', `${old} @media (max-width: 899px) { .d { color: var(--fg); } }`, /breakpoint "max-width 899px"/],
  ['OldValueUsedMore', `${old} .d { font-size: 12px; }`, /used 2 times, and 1 is the limit/],
  ['OldValueUsedLess_AsksForALowerNumber', old.replace('.c { padding: 0 9px; }', ''), /down from 3 to 2.*--lower/],
  ['OldValueSwappedForANewOne', old.replace('0 9px', '0 10px'), /padding "10px" is not standard/],
  ['TintInOklab', `${old} .d { color: color-mix(in oklab, var(--fg), var(--accent)); }`, null],
  ['TintInOklch', `${old} .d { color: color-mix(in oklch, var(--fg), var(--accent)); }`, /Use oklab/],
  ['HoverWithoutGuard', `${old} .d:hover { color: var(--fg); }`, /needs @media \(hover: hover\)/],
  ['HoverWithGuard', `${old} @media (hover: hover) { .d:hover { color: var(--fg); } }`, null],
  ['NotAHoverRule', `${old} .d:not(:hover) { color: var(--fg); }`, null],
  ['HoverGuardTurnedAround', `${old} @media not (hover: hover) { .d:hover { color: var(--fg); } }`, /needs @media/],
  ['HoverGuardWithAnOr', `${old} @media (hover: hover), (max-width: 900px) { .d:hover { color: var(--fg); } }`, /needs @media/],
  ['HoverGuardInsideNot', `${old} @media screen and (not (hover: hover)) { .d:hover { color: var(--fg); } }`, /needs @media/],
  ['SharedPartResized', `${old} .page .ui-button { --ui-button-text: 17px; }`, /Only ui\.css sets --ui-/],
  ['TextSizeInFontShorthand', `${old} .d { font: 700 17px/1 serif; }`, /text size "17px"/],
  ['InheritedFont', `${old} .d { font: inherit; }`, null],
  ['BreakpointAsARange', `${old} @media (width <= 899px) { .d { color: var(--fg); } }`, /breakpoint/],
  ['BreakpointOnAContainer', `${old} @container (max-width: 899px) { .d { color: var(--fg); } }`, /breakpoint/],
  ['StandardValueMarkedImportant', `${old} .d { font-size: 14px !important; padding: 0px; }`, null],
  ['BraceInsideAString', `${old} .d::before { content: '}'; }`, null],
  ['ColourAsHex', `${old} .d { color: #fff; }`, /fixed colour.*tokens\.css/],
  ['ColourAsAFunction', `${old} .d { background: oklch(50% 0 0); }`, /fixed colour/],
  ['ColourInAShadow', `${old} .d { box-shadow: 0 1px 2px rgb(0 0 0 / 0.2); }`, /fixed colour/],
  ['ColourByName', `${old} .d { border: 1px solid white; }`, /fixed colour/],
  ['ColourNameInAMix', `${old} .d { background: color-mix(in oklab, var(--danger) 86%, black); }`, /fixed colour/],
  ['ColourInADrawing', `${old} .d { background-image: url("data:image/svg+xml;utf8,%3Cpath stroke='%23555555'/%3E"); }`, /fixed colour/],
  ['ColourInAPageToken', `${old} .d { --own-ink: #123456; }`, /fixed colour/],
  ['ColourInAHoverRule', `${old} @media (hover: hover) { .d:hover { color: #fff; } }`, /fixed colour/],
  ['TokenWithAColourName', `${old} .white-box { color: var(--green-ink); white-space: nowrap; }`, null],
  ['NoColourAtAll', `${old} .d { background: transparent; border: 0; color: currentColor; }`, null],
  ['PageColourAsText', `${old} .d { color: var(--surface); }`, /turns dark in dark mode/],
  ['PageColourAsBackground', `${old} .d { background: var(--surface); }`, null],
  ['ColourOfATextStroke', `${old} .d { -webkit-text-stroke: 1px #fff; }`, /fixed colour/],
  ['TokenThatNobodySets', `${old} .d { border: 1px solid var(--danger-edge); }`, /--danger-edge is in no stylesheet/],
  ['TokenThatNobodySets_WithAFallback', `${old} .d { color: var(--maybe, var(--fg)); }`, null],
  ['FallbackThatNobodySets', `${old} .d { color: var(--maybe, var(--danger-edge)); }`, /--danger-edge is in no stylesheet/],
  ['WhiteTextWrittenWithSpaces', `${old} .d { color: var( --on-accent ); background: var( --accent ); }`, /too light/],
  ['PageColourAsText_WrittenWithSpaces', `${old} .d { color: var( --surface ); }`, /turns dark in dark mode/],
  ['TokenThatThePageSets', `${old} .d { --own: var(--fg); color: var(--own); }`, null],
  ['WhiteTextOnTheLightGreen', `${old} .d { color: var(--on-accent); background: var(--accent); }`, /too light/],
  ['WhiteTextOnTheLightRed', `${old} .d { background-color: var(--danger); color: var(--on-accent); }`, /too light/],
  ['WhiteTextOnTheReadableColours', `${old} .d { color: var(--on-accent); background: var(--accent-hover); } .e { color: var(--on-accent); background: var(--danger-fill); }`, null],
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
  assert.throws(() => problemsIn('.a { color: var(--fg);'), /Unclosed block/);
  assert.throws(() => problemsIn('.a { .b { color: var(--fg); } }'), /Nested rule/);
});

const tokenProblems = (light, dark) =>
  checkStyles(
    [
      {
        file: TOKEN_LIST,
        css: `:root, [data-theme='light'] { ${light} } @media screen { :root[data-theme='dark'] { ${dark} } }`,
      },
    ],
    { ...list, legacy: {} },
  ).problems;

test('StyleCheck_TokenList_MayHoldColours', () => {
  assert.deepEqual(tokenProblems('--fg: #111;', '--fg: #eee;'), []);
});

test('StyleCheck_AnotherFileNamedTokens_MayNotHoldColours', () => {
  const problems = problemsIn(`${old} .d { color: #fff; }`, 'apps/web/src/orders/tokens.css');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /fixed colour/);
});

test('StyleCheck_TokenWithOneValue_Refuses', () => {
  assert.deepEqual(tokenProblems('--fg: #111; --ink: #222;', '--fg: #eee;'), [
    'apps/web/src/ui/tokens.css: --ink has no dark value.',
  ]);
  assert.deepEqual(tokenProblems('--fg: #111;', '--fg: #eee; --ink: #222;'), [
    'apps/web/src/ui/tokens.css: --ink has no light value.',
  ]);
});
