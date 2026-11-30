import { validateEvidence } from './evidence.js';
import { readingFigureParts } from './reading-markdown.js';

export function questionDemoInstructions(chapter) {
  return `Return a single chapter object with markdown first, then summary, takeaways and demonstrations:[{kind,question,preparation,page,quote}]. Use the reader's language. Decide which relationships in this chapter a reader could actually test by changing an input. A planar construction is supported when its free points and dependent objects can be built from points, lines, segments, circles, midpoints, parallels, perpendiculars or unique intersections. Select a directly supported subconstruction when the full mechanism requires unsupported operations.
Use kind "formula" for an adjustable calculation or geometry example, "graph" to explore method steps or branches, or "table" to compare reported results.
For a table include its printed table number as tableNumber. Choose a control only when operating it answers a concrete question better than prose.
Put the most relevant question first. Each additional entry must answer a different, independent question.
For each, name the actual quantities and calculation being prepared, and quote the supporting relation verbatim from its numbered PDF page.
Place [[FIGURE:formula${chapter}1]] alone after the relevant paragraph for the first entry, replace formula with graph or table for those kinds. Use the 1-based entry index as the suffix.
For a text-only chapter use demonstrations:[] and omit markers. Do not return controls or simulations in this response.`;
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
    if (!key || !markers.has(key) || typeof question !== 'string' || !question.trim() || question.length > 500 ||
        typeof preparation !== 'string' || !preparation.trim() || preparation.length > 500 || questions.has(question.trim())) continue;
    questions.add(question.trim());
    const [evidence] = validateEvidence([{ kind: 'paper', page: proposal.page, quote: proposal.quote }],
      { material, pages, includeQuote: true });
    selected[key] = { chapter: section.key, question: question.trim(), preparation: preparation.trim(),
      ...(key.startsWith('table') && { tableNumber: proposal.tableNumber }),
      evidence, primary: Boolean(evidence && !hasPrimary), status: evidence ? 'queued' : 'unavailable',
      ...(!evidence && { missingEvidence: pages.some(page => page.page === proposal.page) ? 'quote' : 'page' }) };
    if (evidence) hasPrimary = true;
  }
  return selected;
}
