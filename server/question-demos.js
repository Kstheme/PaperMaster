import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { validateEvidence } from './evidence.js';
import { readingFigureParts } from './reading-markdown.js';

// Give the model stable passage addresses without asking it to reproduce PDF typography.
function sourceParagraphs(page) {
  return page.split(/\n[ \t]*\n/).flatMap(block => block.match(/[\s\S]{1,900}(?:\s|$)|[\s\S]{1,900}/gu) ?? []).map(block => block.trim()).filter(Boolean);
}

export function numberedDemoPage(page, number) {
  return '[PDF page ' + number + ']\n' + sourceParagraphs(page)
    .map((block, i) => '[p' + number + 'b' + (i + 1) + '] ' + block).join('\n\n');
}

function addressedEvidence(proposal, pages) {
  const match = /^p([1-9]\d*)b([1-9]\d*)$/.exec(proposal.sourceId);
  const page = match && pages[Number(match[1]) - 1];
  if (!page) return;
  const quote = sourceParagraphs(page.text)[Number(match[2]) - 1];
  if (quote) return { kind: 'paper', page: page.page, quote };
}

export function questionDemoInstructions(chapter) {
  return `Return a single chapter object with markdown first, then summary, takeaways and demonstrations:[{kind,question,preparation,sourceId,afterHeading}]. Use the reader's language. Decide which relationships in this chapter a reader could actually test by changing an input. A planar construction is supported when its free points and dependent objects can be built from points, lines, segments, circles, midpoints, parallels, perpendiculars or unique intersections. Select a directly supported subconstruction when the full mechanism requires unsupported operations.
Use kind "formula" for an adjustable calculation or planar construction (including a drawable mathematical graph), "graph" for a flow diagram of method steps or branches, or "table" to compare reported results.
For a table include its printed table number as tableNumber. Choose a control only when operating it answers a concrete question better than prose.
When following separate routes to a merge explains the method, include a graph question at the paragraph that teaches that mechanism. If implementation excerpts are provided, let the reader trace those routes to their definitions.
Put the most relevant question first. Each additional entry must answer a different, independent question.
For each, name the actual quantities and calculation being prepared, and select the exact [pNbM] source paragraph that states the relationship. Return its address as sourceId without brackets. Use a short, self-contained relationship with a movable input and a derived observable; avoid relations the available operations cannot implement. Copy the heading of the relevant chapter paragraph into afterHeading.
Place [[FIGURE:formula${chapter}1]] alone after the relevant paragraph for the first entry, replace formula with graph or table for those kinds. Use the 1-based entry index as the suffix.
For a text-only chapter use demonstrations:[] and omit markers. Do not return controls or simulations in this response.`;
}

function placeAtHeading(markdown, heading, key) {
  if (typeof heading !== 'string' || !heading.trim()) return;
  const title = heading.trim().replace(/^#{1,6}\s+/, '');
  const headings = unified().use(remarkParse).parse(markdown).children.filter(node => node.type === 'heading');
  const matches = headings.filter(node => markdown.slice(node.position.start.offset, node.position.end.offset)
    .replace(/^#{1,6}\s+/, '').trim() === title);
  if (matches.length !== 1) return;
  const next = headings[headings.indexOf(matches[0]) + 1];
  const end = next?.position.start.offset ?? markdown.length;
  return markdown.slice(0, end).trimEnd() + '\n\n[[FIGURE:' + key + ']]\n\n' + markdown.slice(end);
}

export function selectQuestionDemos(proposals, section, material, job) {
  if (!Array.isArray(proposals)) return {};
  const pages = material.pages.map((text, index) => ({ text, page: index + 1 }));
  const keys = proposals.map((proposal, index) => {
    const kind = proposal?.kind ?? 'formula';
    return ['graph', 'formula', 'table'].includes(kind) ? kind + section.key + (index + 1) : undefined;
  });
  const markers = new Set(readingFigureParts(section.markdown, keys, false).map(part => part.key));
  const questions = new Set(Object.values(job.interaction.components).map(record => record.question));
  const selected = {};
  let hasPrimary = false;
  for (const [index, proposal] of proposals.entries()) {
    const key = keys[index];
    const question = proposal?.question;
    const preparation = proposal?.preparation;
    if (!key || typeof question !== 'string' || !question.trim() || question.length > 500 ||
        typeof preparation !== 'string' || !preparation.trim() || preparation.length > 500 || questions.has(question.trim())) continue;
    if (!markers.has(key)) {
      const placed = placeAtHeading(section.markdown, proposal.afterHeading, key);
      if (!placed) continue;
      section.markdown = placed;
    }
    questions.add(question.trim());
    const [evidence] = validateEvidence([addressedEvidence(proposal, pages) ?? { kind: 'paper', page: proposal.page, quote: proposal.quote }],
      { material, pages, includeQuote: true });
    selected[key] = { chapter: section.key, question: question.trim(), preparation: preparation.trim(),
      ...(key.startsWith('table') && { tableNumber: proposal.tableNumber }),
      evidence, primary: Boolean(evidence && !hasPrimary), status: evidence ? 'queued' : 'unavailable',
      ...(!evidence && { missingEvidence: pages.some(page => page.page === proposal.page) ? 'quote' : 'page' }) };
    if (evidence) hasPrimary = true;
  }
  return selected;
}
