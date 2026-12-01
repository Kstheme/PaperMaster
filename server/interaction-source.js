import { readFile, stat } from 'node:fs/promises';
import { openPdf } from './import.js';
import { writeAtomic } from './library.js';

const captionPattern = /(?:^|\n)[ \t]*(figure|fig\.|table|图|表)[ \t]*([1-9]\d{0,2})([ \t]*[:.：][ \t]*|[ \t]{2,})([^\n]{5,360})/gi;

export function sourcesIn(pages) {
  const sources = [];
  const seen = new Set();
  for (const [index, page] of pages.entries()) {
    for (const match of page.matchAll(captionPattern)) {
      const type = /^(table|表)$/i.test(match[1]) ? 'table' : 'figure';
      const id = `${type}-${match[2]}-${index + 1}`;
      if (seen.has(id)) continue;
      seen.add(id);
      sources.push({ id, type, page: index + 1, number: Number(match[2]), caption: match[4].trim(),
        layoutCaption: !match[3].trim() });
    }
  }
  const layoutLabels = new Set(sources.filter(item => item.layoutCaption).map(item => item.type + item.number));
  return sources.filter(item => item.layoutCaption || !layoutLabels.has(item.type + item.number))
    .slice(0, 60).map(({ layoutCaption, ...source }) => source);
}

export function citedTable(sources, proposal) {
  const label = /(?:\btable|表)\s*([1-9]\d{0,2})\b/i;
  const supplied = Number(proposal.tableNumber);
  const number = Number.isInteger(supplied) && supplied > 0 ? supplied
    : Number(label.exec(proposal.tableNumber ?? '')?.[1] ?? label.exec(proposal.question ?? '')?.[1]);
  const tables = sources.filter(item => item.type === 'table' && item.number === number);
  return tables.find(item => item.page === proposal.evidence?.page) ?? (tables.length === 1 ? tables[0] : undefined);
}

export async function renderPdfPage(bytes, number, signal) {
  const task = await openPdf(bytes);
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(number);
    signal.throwIfAborted();
    const dimensions = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1400 / Math.max(dimensions.width, dimensions.height) });
    const factory = pdf.canvasFactory;
    const surface = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport }).promise;
      signal.throwIfAborted();
      return surface.canvas.toBuffer('image/png');
    } finally { factory.destroy(surface); }
  } finally { await task.destroy().catch(() => {}); }
}

export const sourceAsset = (library, paper, version, source) =>
  library.path(paper.id, version.id + '.crop-v3-' + source.id + '.png');

function textLines(items, height) {
  const rows = new Map();
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [x, y] = item.transform.slice(4);
    const top = height - y;
    const baseline = Math.round(top * 2) / 2;
    if (!rows.has(baseline)) rows.set(baseline, []);
    rows.get(baseline).push({ x, text: item.str });
  }
  return [...rows].sort(([a], [b]) => a - b).map(([top, pieces]) => {
    pieces.sort((a, b) => a.x - b.x);
    return { top, pieces, text: pieces.map(item => item.text.trim()).join(' ') };
  });
}

export async function prepareSource(library, material, source, signal) {
  const { paper, version, pages } = material;
  const fallback = { excerpt: pages[source.page - 1] || '', path: null };
  try {
    signal.throwIfAborted();
    const bytes = await readFile(library.path(paper.id, version.id + '.pdf'));
    const task = await openPdf(bytes);
    try {
      const pdf = await task.promise;
      const page = await pdf.getPage(source.page);
      const dimensions = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const lines = textLines(items, dimensions.height);
      const name = source.type === 'table' ? '(?:table|表)' : '(?:figure|fig\\.|图)';
      const label = new RegExp(`^${name}\\s*${source.number}(?:\\s*[:.：]|\\s+|$)`, 'i');
      const locate = line => line.pieces.findIndex((_, index) =>
        label.test(line.pieces.slice(index, index + 4).map(piece => piece.text.trim()).join(' ')));
      const captionLead = source.caption.toLowerCase().split(/\s+/).slice(0, 3).join(' ');
      const candidates = lines.filter(line => locate(line) >= 0);
      const caption = candidates.find(line => line.text.toLowerCase().replace(/\s+/g, ' ').includes(captionLead))
        ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (!caption) return fallback;

      // Keep the caption and nearby layout. A column-sized crop avoids mixing adjacent table rows.
      const left = caption.pieces[locate(caption)].x > dimensions.width * .48 ? dimensions.width * .47 : 0;
      const right = dimensions.width;
      const before = source.type === 'figure' ? 360 : 220;
      const followingTables = source.type === 'table'
        ? sourcesIn(pages).filter(item => item.type === 'table' && item.page === source.page && item.id !== source.id)
        : [];
      const followingCaption = lines.find(line => line.top > caption.top &&
        followingTables.some(item => line.text.toLowerCase().includes(item.caption.toLowerCase().split(/\s+/).slice(0, 3).join(' '))));
      const top = Math.max(0, caption.top - (followingCaption ? 13 : before));
      const bottom = followingCaption ? followingCaption.top - 3
        : Math.min(dimensions.height, caption.top + (source.type === 'table' ? 380 : 50));
      const excerpt = lines.filter(line => line.top >= top && line.top <= bottom).map(line =>
        line.pieces.filter(piece => piece.x >= left && piece.x < right).map(piece => piece.text.trim()).join(' | ')).join('\n');
      const path = sourceAsset(library, paper, version, source);
      if (await stat(path).then(info => info.isFile(), () => false)) return { excerpt, path };
      try {
        const scale = Math.min(2, 1260 / (right - left));
        const viewport = page.getViewport({ scale });
        const factory = pdf.canvasFactory;
        const full = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const cropped = factory.create(Math.ceil((right - left) * scale), Math.ceil((bottom - top) * scale));
        try {
          await page.render({ canvas: full.canvas, canvasContext: full.context, viewport }).promise;
          signal.throwIfAborted();
          cropped.context.drawImage(full.canvas, -left * scale, -top * scale);
          await writeAtomic(path, cropped.canvas.toBuffer('image/png'));
          return { excerpt, path };
        } finally {
          factory.destroy(cropped);
          factory.destroy(full);
        }
      } catch {
        signal.throwIfAborted();
        return { excerpt, path: null };
      }
    } finally { await task.destroy().catch(() => {}); }
  } catch {
    signal.throwIfAborted();
    return fallback;
  }
}
