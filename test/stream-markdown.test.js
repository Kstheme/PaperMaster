import assert from 'node:assert/strict';
import test from 'node:test';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { readingProse } from '../server/stream-markdown.js';

function stream(prose, fragments) {
  const snapshots = [];
  const push = prose.observe(text => snapshots.push(text), 'answer');
  push('{"answer":"');
  for (const fragment of fragments) push(JSON.stringify(fragment).slice(1, -1));
  push('"}');
  return snapshots;
}

test('early prose keeps its visible prefix when currency or inline math arrives in fragments', () => {
  for (const [language, prefix, ending] of [['zh', '实验成本为 ', '。'], ['en', 'The cost is ', '.']]) {
    const prose = readingProse({ language, earlyProse: true });
    const lead = 'Intro.\n\n' + prefix;
    const fragments = [lead, '$', '50', ending];
    const snapshots = stream(prose, fragments);
    for (const draft of snapshots) assert.ok(draft.startsWith(lead), JSON.stringify(draft));
    assert.equal(snapshots[1], lead);
    assert.equal(snapshots.at(-1), fragments.join(''));
    assert.equal(snapshots.at(-1), prose.finish(fragments.join('')));
    const math = stream(prose, [lead, '$', 'x^2', '$', ending]);
    assert.equal(math[2], lead);
    assert.equal(math.at(-1), lead + '$x^2$' + ending);
  }
});

test('inline formula damage is localized in finalized and streamed paragraphs', () => {
  const zh = readingProse({ earlyProse: true, language: 'zh' });
  const fragments = ['前文。\n\n得分公式为 ', '$\\unknownMacro', '{x}$', '，分越高排名越高。', '\n\n下一段。'];
  const expected = '前文。\n\n得分公式为 〔公式未能显示〕，分越高排名越高。\n\n下一段。';
  const snapshots = stream(zh, fragments);
  assert.ok(snapshots.every(text => !text.includes('unknownMacro')));
  assert.equal(snapshots[1], fragments[0]);
  assert.equal(snapshots.at(-1), expected);
  assert.equal(zh.finish(fragments.join('')), expected);
  const en = readingProse({ language: 'en' });
  assert.equal(en.finish('Use \\(\\unknownMacro{x}\\) to rank.'),
    'Use (Formula unavailable) to rank.');
  const caption = en.finish('Use $\\unknownMacro{x}$(Fig.1) to rank.');
  const paragraph = unified().use(remarkParse).parse(caption).children[0];
  assert.deepEqual(paragraph.children.map(node => node.value), ['Use (Formula unavailable)(Fig.1) to rank.']);
  for (const opening of ['$', '\\(']) {
    const source = 'Keep this ' + opening + 'x_{broken **hidden** tail\n\nNext paragraph.';
    assert.equal(en.finish(source), 'Keep this (Formula unavailable)\n\nNext paragraph.');
  }
  assert.equal(en.finish('Result $2_{oops\n\nNext.'), 'Result (Formula unavailable)\n\nNext.');
});

test('currency, mathematical numbers, code spans and complete structural blocks retain their meanings', () => {
  const prose = readingProse({ earlyProse: true, language: 'en' });
  for (const source of ['Budget $1,250.50。', 'Compute $2 + 2 = 4$.',
    'Cost: `$50`; literal: \\$50.', '$$\ny=x+1\n$$',
    '| Cost | Rank |\n| --- | --- |\n| $50 | $x$ |', '```js\nconst p = "$50";\n```', '[[FIGURE:g1]]']) {
    assert.equal(prose.finish(source), source);
    assert.equal(stream(prose, [...source]).at(-1), source);
  }
  assert.equal(prose.finish('Costs $5 or $10.'), 'Costs \\$5 or $10.');
  assert.equal(prose.finish('Pay $5 and use $x$.'), 'Pay \\$5 and use $x$.');
  assert.equal(prose.finish('成本 $5或$10。'), '成本 \\$5或$10。');
  assert.equal(prose.finish('Scale $2 + x $3 times.'), 'Scale $2 + x $3 times.');
  assert.equal(prose.finish('Intro.\n\n$$\n\\unknownMacro\n$$\n\nEnd.'), 'Intro.\n\nEnd.');
  assert.equal(prose.finish('Intro.\n\n| Bad | Table |\n\nEnd.'), 'Intro.\n\nEnd.');
});

test('the reader sees prices as text across deltas and keeps the plain line before a malformed table', () => {
  const prose = readingProse({ earlyProse: true });
  const parser = unified().use(remarkParse).use(remarkMath);
  for (const source of ['成本分别为 $5、$10 和 $15。', 'Prices: $5, $10 or $15.']) {
    let previous = '';
    for (const draft of stream(prose, [...source])) {
      const nodes = parser.parse(draft).children.flatMap(node => node.children);
      assert.ok(nodes.every(node => node.type === 'text'), JSON.stringify(draft));
      const visible = nodes.map(node => node.value).join('');
      assert.ok(visible.startsWith(previous), JSON.stringify({ previous, visible }));
      previous = visible;
    }
    assert.equal(previous, source);
  }
  const proseLine = '先说结论。';
  const fragments = [proseLine, '\n', '| 没有表格分隔符 |', '\n\n后文。'];
  assert.ok(stream(prose, fragments).every(draft => draft.startsWith(proseLine)));
  assert.equal(prose.finish(fragments.join('')), proseLine + '\n\n后文。');
});
