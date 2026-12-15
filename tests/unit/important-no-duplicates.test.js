import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../../css/', import.meta.url);

const squash = (text) => text.replace(/\s+/g, ' ').trim();

// Walks braces so a rule inside @media/@supports keeps its at-rule context: the same
// selector in two media queries is not a duplicate.
function leafRules(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const rules = [];
  const stack = [];
  let preludeStart = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') {
      const frame = { prelude: squash(css.slice(preludeStart, i)), open: i, hasChild: false, line: css.slice(0, i).split('\n').length };
      if (stack.length) stack[stack.length - 1].hasChild = true;
      stack.push(frame);
      preludeStart = i + 1;
    } else if (css[i] === '}') {
      const frame = stack.pop();
      if (frame && !frame.hasChild) {
        rules.push({
          selector: frame.prelude,
          context: stack.map((parent) => parent.prelude).join(' > '),
          body: css.slice(frame.open + 1, i),
          line: frame.line,
        });
      }
      preludeStart = i + 1;
    } else if (css[i] === ';' && !stack.length) {
      preludeStart = i + 1;
    }
  }
  return rules;
}

function importantDuplicates(source, file) {
  const found = [];
  const seen = new Map();
  for (const rule of leafRules(source)) {
    for (const declaration of rule.body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0 || !/!important\s*$/i.test(declaration)) continue;
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = squash(declaration.slice(colon + 1).replace(/\s*!important\s*$/i, ''));
      const key = [rule.context, rule.selector, property, value].join('||');
      if (seen.has(key)) {
        found.push(`${file}:${seen.get(key)} repeats at ${file}:${rule.line}: ${rule.selector} { ${property}: ${value} }`);
      }
      seen.set(key, rule.line);
    }
  }
  return found;
}

test('no stylesheet repeats an identical !important declaration for the same selector', () => {
  const found = readdirSync(dir)
    .filter((name) => name.endsWith('.css'))
    .flatMap((name) => importantDuplicates(readFileSync(new URL(name, dir), 'utf8'), name));
  assert.deepEqual(found, [], found.join('\n'));
});

test('the detector catches a reintroduced copy but not a different value or media context', () => {
  const repeated = '.a { color: red !important; }\n.b { top: 0; }\n.a { color: red !important; }';
  assert.equal(importantDuplicates(repeated, 'x.css').length, 1);
  const otherContext = '.a { color: red !important; }\n@media (min-width: 10px) {\n.a { color: red !important; }\n}';
  assert.equal(importantDuplicates(otherContext, 'x.css').length, 0);
  const otherValue = '.a { color: red !important; }\n.a { color: blue !important; }';
  assert.equal(importantDuplicates(otherValue, 'x.css').length, 0);
});
