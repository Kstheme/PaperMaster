import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { executionEvidence, graphPlayback } from '../server/graph-playback.js';

const nodes = ['Split', 'Encode', 'Rank'].map((id, stage) => ({ id, title: id, stage }));
const [split, encode, rank] = nodes;
const edges = [{ from: 'Split', to: 'Encode' }, { from: 'Encode', to: 'Rank' }, { from: 'Rank', to: 'Encode' }];
const again = 'Rank returns to Encode if the score changes.';
const pages = [{ page: 1, text: 'Encode runs before Rank. ' + again }];
const context = { material: { paper: { id: randomUUID() }, version: { id: randomUUID() } }, pages,
  repo: { url: 'https://github.com/example/method', commit: 'a'.repeat(40) },
  files: [{ name: 'method.py', content: 'def step(x):\n    Encode(x)\n    Rank(x)' }], includeQuote: true };
const paper = quote => ({ kind: 'paper', page: 1, quote });

test('execution labels need a located, directional statement or two ordered calls at a fixed commit', () => {
  const statement = paper('Encode runs before Rank.');
  assert.equal(executionEvidence(statement, encode, rank, context).versionId, context.material.version.id);
  assert.equal(executionEvidence(statement, rank, encode, context), undefined);
  assert.equal(executionEvidence(statement, split, rank, context), undefined);
  assert.equal(executionEvidence({ ...statement, page: 2 }, encode, rank, context), undefined);
  assert.equal(executionEvidence(statement, encode, rank, { ...context,
    pages: [{ page: 1, text: 'It is false that Encode runs before Rank.' }] }), undefined);
  const code = { kind: 'code', file: 'method.py', from: 2, to: 3, quote: 'Encode(x)\n    Rank(x)' };
  assert.equal(executionEvidence(code, encode, rank, context).commit, context.repo.commit);
  assert.equal(executionEvidence(code, rank, encode, context), undefined);
  assert.equal(executionEvidence(code, encode, rank, { ...context, repo: { ...context.repo, commit: 'main' } }), undefined);
});

test('teaching order visits every module once and iteration requires a sourced return on a cycle', () => {
  const value = { teachingOrder: ['Split', 'Encode', 'Rank'],
    loop: { from: 'Rank', to: 'Encode', condition: 'the score changes', evidence: paper(again) } };
  const parse = (value, connections = edges) => graphPlayback(value, nodes.toReversed(), connections, context);
  assert.equal(parse(value).loop.evidence.page, 1);
  for (const order of [null, ['Split', 'Encode'], ['Split', 'Encode', 'Missing'], ['Rank', 'Rank', 'Encode']]) {
    assert.deepEqual(parse({ teachingOrder: order }), { teachingOrder: value.teachingOrder });
  }
  assert.equal(parse(value, edges.slice(0, 2)).loop, undefined);
  assert.equal(parse(value, edges.slice(2)).loop, undefined);
  assert.equal(parse({ ...value, loop: { ...value.loop, condition: 'the score is fixed' } }).loop, undefined);
  assert.equal(parse({ ...value, loop: { ...value.loop, condition: 'Rank' } }).loop, undefined);
  assert.equal(parse({ ...value, teachingOrder: ['Rank', 'Encode', 'Split'] }).loop, undefined);
});

test('verified code loops require a straight-line body with both reachable calls', () => {
  const check = (content, file = 'method.py', quoted = content, condition = 'score > limit', from = 1) => {
    const evidence = { kind: 'code', file, from, to: from + quoted.split('\n').length - 1, quote: quoted.trim() };
    return graphPlayback({ loop: { from: 'Rank', to: 'Encode', condition, evidence } },
      nodes, edges, { ...context, files: [{ name: file, content }] }).loop;
  };
  const python = 'while score > limit:\n    Encode(x)\n    score = Rank(x)';
  const braces = 'while (score > limit) {\n  const encoded = Encode(x);\n  score = Rank(encoded);';
  assert.ok(check(python));
  assert.ok(check(braces + '\n}', 'method.ts', braces));
  assert.ok(check(braces + '\n}', 'method.ts'));
  assert.equal(check('while score > limit:\n    Encode(x)\nRank(x)'), undefined);
  for (const contents of ['    break\n    Rank(x)', '    return\n    Rank(x)', '    if x:\n        Rank(x)',
    '    continue\n    Rank(x)', '    Rank(x)\n    break', '    Rank(x); return', '    raise Error',
    '    return(x)\n    Rank(x)']) {
    assert.equal(check('while score > limit:\n    Encode(x)\n' + contents), undefined);
  }
  assert.equal(check(python + '\n    break', 'method.py', python), undefined);
  assert.equal(check(braces + '\n  return;\n}', 'method.ts', braces), undefined);
  assert.equal(check('while False:\n    Encode(x)\n    Rank(x)', 'method.py', undefined, 'False'), undefined);
  const nested = python.replace(/^/gm, '    ');
  assert.equal(check('def run():\n    return\n' + nested, 'method.py', nested, 'score > limit', 3), undefined);
});
