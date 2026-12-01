import { completeExcerpt, numberedExcerpt, readerEvidenceHref, validateEvidence } from './evidence.js';

export const playbackPrompt = `Provide teachingOrder as a permutation of all node IDs in the intended explanation order. Stages describe layout. Only add executionEvidence to an edge when the paper explicitly orders its endpoints (e.g. "Encode runs before Rank.") or consecutive calls in a fixed implementation show their order. Use node IDs, titles or verified code symbols matching the source terms. Cite the full original sentence or lines using the same evidence format as edge annotations. For an iterative method include its return edge and loop:{from,to,condition,evidence}. Copy the return condition verbatim from the cited passage. Teach one pass, with the loop entry before its endpoint. Never repeat an ID to simulate iteration.`;

function located(raw, context) {
  const [source] = validateEvidence([raw], context);
  if (source?.kind === 'code' && !/\.(?:py|[cm]?[jt]sx?|rs|go|cpp|cc|c|h|java)$/i.test(source.file)) return;
  return readerEvidenceHref(source) ? source : undefined;
}

const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const identifier = '[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*';
const operand = '(?:' + identifier + '|[+-]?\\d+(?:\\.\\d+)?)';
const simplePredicate = new RegExp('^(?:(?:!\\s*|not\\s+)?' + identifier + '|' + operand +
  '\\s*(?:===?|!==?|<=?|>=?)\\s*' + operand + ')$');

function nodePattern(node) {
  const terms = [node.id, node.title, node.code?.line && node.code.symbol].filter(Boolean);
  return '(?:' + terms.map(escapePattern).join('|') + ')';
}

function fullSentence(source, context) {
  const page = context.pages.find(item => item.page === source.page).text;
  const normalize = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return page.split(/(?<=[.!?。！？])\s*|\n\s*\n/).some(s => normalize(s) === normalize(source.quote));
}

function guardedCalls(source, condition, entry, endpoint, context) {
  if (!simplePredicate.test(condition) || !/\b(?!(?:false|true|none|null|not)\b)[a-z_]/i.test(condition)) return false;
  const predicate = escapePattern(condition);
  const file = context.files.find(file => file.name === source.file);
  const lines = completeExcerpt(file);
  const excerpt = Array.from({ length: source.to - source.from + 1 }, (_, i) => lines[source.from + i]);
  if (excerpt.some(line => line === undefined)) return false;
  const [header, ...body] = excerpt;
  const python = /\.py$/i.test(source.file);
  const parenthesized = '\\s*\\(\\s*' + predicate + '\\s*\\)';
  const guardExpression = python || /\.(?:go|rs)$/i.test(source.file) ? '(?:\\s+' + predicate + '|' + parenthesized + ')' : parenthesized;
  const guard = new RegExp('^(\\s*)while' + guardExpression + (python ? '\\s*:\\s*$' : '\\s*\\{\\s*$')).exec(header);
  if (!guard || source.quote !== excerpt.join('\n').trim()) return false;
  // A terminating statement earlier in the same block also makes the guard unreachable.
  for (let n = source.from - 1; lines[n] !== undefined; n--) {
    const line = lines[n];
    if (!line.trim()) continue;
    const indent = line.search(/\S/);
    if (indent < guard[1].length || (!python && indent === guard[1].length && /[{}]/.test(line))) break;
    if (indent === guard[1].length && /^\s*(?:return|break|continue|raise|throw|goto)\b/.test(line)) return false;
  }
  const statements = body.filter(line => line.trim());
  let after = source.to + 1;
  while (lines[after] !== undefined && !lines[after].trim()) after++;
  const next = lines[after];
  if (python) {
    const partialExcerpt = file.lines || file.content.length >= 8000 || file.content.includes('[原文件第 ');
    if (next === undefined && partialExcerpt) return false;
    if (next && next.search(/\S/) > guard[1].length) return false;
  } else {
    const closing = guard[1] + '}';
    if (statements.at(-1)?.trimEnd() === closing) statements.pop();
    else if (next?.trimEnd() !== closing) return false;
  }
  // Only straight-line calls are evidence. Require the whole body so an
  // uncited statement cannot stop execution or skip the return to the guard.
  const indent = statements[0]?.match(/^\s*/)[0];
  if (python && (!indent?.startsWith(guard[1]) || indent.length <= guard[1].length)) return false;
  const assignment = python ? '(?:\\w+\\s*=\\s*)?' : '(?:(?:(?:const|let|var)\\s+)?\\w+\\s*=\\s*)?';
  const call = name => new RegExp('^' + assignment + name + '\\(\\s*(?:' + operand + '(?:\\s*,\\s*' + operand + ')*)?\\s*\\)\\s*;?$');
  const directCall = call(identifier);
  if (statements.some(line => line.match(/^\s*/)[0] !== indent || !directCall.test(line.trim()) ||
      /\b(?:break|continue|return|throw|raise|goto|if|else|yield|await)\b/.test(line))) return false;
  const invokes = name => line => call(name).test(line.trim());
  const first = statements.findIndex(invokes(entry));
  return first >= 0 && statements.slice(first + 1).some(invokes(endpoint));
}

export function executionEvidence(raw, from, to, context) {
  const source = located(raw, context);
  if (!source) return;
  const a = nodePattern(from), b = nodePattern(to);
  if (source.kind === 'paper') {
    const sentence = new RegExp('^(?:' + a + '\\s+(?:(?:runs?|executes?|comes?|is (?:run|executed|applied))\\s+before|precedes|is followed by|then)\\s+' + b +
      '|(?:we |the algorithm )?(?:first )?(?:run|apply|execute) ' + a + ',? (?:and )?then (?:(?:run|apply|execute) )?' + b +
      '|' + a + '先于' + b + '(?:执行)?)[.!。]?$', 'i');
    if (sentence.test(source.quote.trim()) && fullSentence(source, context)) return source;
  } else if (source.to === source.from + 1) {
    const lines = numberedExcerpt(context.files.find(file => file.name === source.file));
    const invocation = name => new RegExp('^(\\s*)(?:\\w+\\s*=\\s*)?' + name + '\\([^()]*\\);?\\s*$');
    const first = lines[source.from], second = lines[source.to];
    const start = invocation(a).exec(first), end = invocation(b).exec(second);
    if (start && end && start[1] === end[1] && source.quote === (first + '\n' + second).trim()) return source;
  }
}

export function graphPlayback(value, nodes, edges, context) {
  const ids = new Set(nodes.map(node => node.id));
  const proposed = value.teachingOrder;
  const teachingOrder = Array.isArray(proposed) && proposed.length === ids.size &&
    new Set(proposed).size === ids.size && proposed.every(id => ids.has(id))
    ? proposed : [...nodes].sort((a, b) => a.stage - b.stage).map(node => node.id);
  const result = { teachingOrder };
  const loop = value.loop;
  if (!loop || !edges.some(edge => edge.from === loop.from && edge.to === loop.to)) return result;
  const start = teachingOrder.indexOf(loop.to), end = teachingOrder.indexOf(loop.from);
  const reached = new Set([loop.to]);
  for (const id of teachingOrder.slice(start, end + 1)) {
    if (reached.has(id)) for (const edge of edges.filter(edge => edge.from === id)) reached.add(edge.to);
  }
  const source = located(loop.evidence, context);
  const condition = typeof loop.condition === 'string' && loop.condition.trim();
  if (start >= end || !reached.has(loop.from) || !condition || condition.length > 450 || !source?.quote.includes(condition)) return result;
  const from = nodePattern(nodes.find(node => node.id === loop.from));
  const to = nodePattern(nodes.find(node => node.id === loop.to));
  const predicate = escapePattern(condition);
  const route = from + '\\s*(?:returns? to|loops? back to|repeats? from|返回|回到)\\s*' + to;
  const guard = '(?:if |when |while |如果|若|当)' + predicate;
  const returns = source.kind === 'paper'
    ? fullSentence(source, context) && new RegExp('^(?:' + route + '\\s+' + guard + '|' + guard + '(?:时)?[,，]\\s*' + route + ')[.。]?$', 'i').test(source.quote)
    : guardedCalls(source, condition, to, from, context);
  if (returns) {
    result.loop = { from: loop.from, to: loop.to, condition, evidence: source };
  }
  return result;
}
