import { numberedExcerpt, readerEvidenceHref, validateEvidence } from './evidence.js';

export const playbackPrompt = `Provide teachingOrder as a permutation of all node IDs in the intended explanation order. Stages describe layout. Only add executionEvidence to an edge when the paper explicitly orders its endpoints (e.g. "Encode runs before Rank.") or consecutive calls in a fixed implementation show their order. Use node IDs, titles or verified code symbols matching the source terms. Cite the full original sentence or lines using the same evidence format as edge annotations. For an iterative method include its return edge and loop:{from,to,condition,evidence}. Copy the return condition verbatim from the cited passage. Teach one pass, with the loop entry before its endpoint. Never repeat an ID to simulate iteration.`;

function located(raw, context) {
  const [source] = validateEvidence([raw], context);
  if (source?.kind === 'code' && !/\.(?:py|[cm]?[jt]sx?|rs|go|cpp|cc|c|h|java)$/i.test(source.file)) return;
  return readerEvidenceHref(source) ? source : undefined;
}

const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function nodePattern(node) {
  const terms = [node.id, node.title, node.code?.line && node.code.symbol].filter(Boolean);
  return '(?:' + terms.map(escapePattern).join('|') + ')';
}

function fullSentence(source, context) {
  const page = context.pages.find(item => item.page === source.page).text;
  const normalize = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return page.split(/(?<=[.!?。！？])\s*|\n\s*\n/).some(s => normalize(s) === normalize(source.quote));
}

function guardedCalls(source, predicate, entry, endpoint, context) {
  const lines = numberedExcerpt(context.files.find(file => file.name === source.file));
  const excerpt = Array.from({ length: source.to - source.from + 1 }, (_, i) => lines[source.from + i]);
  const [header, ...body] = excerpt;
  const guard = new RegExp('^(\\s*)while\\s*\\(?\\s*' + predicate + '\\s*\\)?\\s*[:{]\\s*$').exec(header);
  if (!guard || source.quote !== excerpt.join('\n').trim()) return false;
  const statements = body.filter(line => line.trim());
  if (statements.some(line => !line.startsWith(guard[1]) || line.search(/\S/) <= guard[1].length)) return false;
  const call = name => new RegExp('^\\s*(?:\\w+\\s*=\\s*)?' + name + '\\(');
  const first = statements.findIndex(line => call(entry).test(line));
  return first >= 0 && statements.slice(first + 1).some(line => call(endpoint).test(line));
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
    : guardedCalls(source, predicate, to, from, context);
  if (returns) {
    result.loop = { from: loop.from, to: loop.to, condition, evidence: source };
  }
  return result;
}
