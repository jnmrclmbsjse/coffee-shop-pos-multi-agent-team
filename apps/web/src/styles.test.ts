import { describe, expect, it } from 'vitest';
import css from './styles.css?raw';
import reportingCss from './reporting/reporting.css?raw';
import pageCss from './ui/page.css?raw';

/**
 * jsdom does not compute colours or layout, so these read the stylesheet
 * itself. The browser half is in e2e/take-order.spec.ts and
 * e2e/ui-consistency.spec.ts.
 */
type Rule = { selector: string; body: string; line: number; parents: string[] };

function parse(source: string): Rule[] {
  // Blank comments but keep their newlines, so line numbers stay true.
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, ' '),
  );
  const rules: Rule[] = [];
  const open: { prelude: string; start: number }[] = [];
  let from = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '{') {
      open.push({ prelude: text.slice(from, index), start: index + 1 });
      from = index + 1;
    } else if (text[index] === '}') {
      const block = open.pop()!;
      const selector = block.prelude.trim().replace(/\s+/g, ' ');
      if (!selector.startsWith('@')) {
        rules.push({
          selector,
          body: text.slice(block.start, index),
          line: text.slice(0, block.start).split('\n').length,
          parents: open.map((parent) => parent.prelude.trim()),
        });
      }
      from = index + 1;
    } else if (text[index] === ';' && open.length === 0) {
      from = index + 1;
    }
  }
  return rules;
}

const rules = parse(css);
const describeRule = (rule: Rule) => `${rule.line}: ${rule.selector}`;

function body(selector: string): string {
  return rules
    .filter((rule) => rule.selector === selector)
    .map((rule) => rule.body)
    .join('\n');
}

describe('styles.css', () => {
  it('Stylesheet_WhenParsed_YieldsEveryRule', () => {
    // Guards the guards: an empty import would make every check below pass.
    expect(rules.length).toBeGreaterThan(1000);
  });

  it('Tint_WhenMixed_NeverUsesOklch', () => {
    // Mixing in oklch swings the hue on the way to white: green renders pink.
    expect(css.match(/color-mix\(\s*in oklch/g) ?? []).toEqual([]);
  });

  it('HoverRule_OnTouchScreen_DoesNotApply', () => {
    // Safari on iPad keeps :hover on the last thing tapped.
    const unguarded = rules
      .filter((rule) => rule.selector.includes(':hover'))
      .filter(
        (rule) =>
          !rule.parents.some((parent) => parent.includes('(hover: hover)')),
      );
    expect(unguarded.map(describeRule)).toEqual([]);
  });

  it('WhiteText_OnBrandFill_UsesTheReadableGreen', () => {
    // --accent behind white is 3.99:1; --accent-hover is 5.16:1. This sees only
    // colour and fill set in one rule; the e2e contrast tests cover the cascade.
    const unreadable = rules.filter(
      (rule) =>
        /(^|[\s;])color:\s*var\(--surface\)/.test(rule.body) &&
        /background(-color)?:\s*var\(--accent\)/.test(rule.body),
    );
    expect(unreadable.map(describeRule)).toEqual([]);
  });

  it('TextArea_ByDefault_UsesThePageFont', () => {
    const inheriting = rules.filter((rule) => /font:\s*inherit/.test(rule.body));
    expect(
      inheriting.some((rule) =>
        rule.selector.split(',').some((part) => part.trim() === 'textarea'),
      ),
    ).toBe(true);
  });

  it('ReportAmount_BesideItsLabel_HasNoBrowserIndent', () => {
    expect(reportingCss).toMatch(/\.report-metric dd \{[^}]*margin: 0;/);
  });

  it('DepositChoice_InsideAField_KeepsRadioSize', () => {
    expect(body('.catalog-field .journal-radio-group input')).toMatch(
      /width:\s*20px;[\s\S]*min-height:\s*20px;/,
    );
  });

  it('Panel_OnGreyPage_HasWhiteBackground', () => {
    expect(pageCss).toMatch(/\.ui-panel \{[^}]*background: var\(--surface\)/);
  });
});
