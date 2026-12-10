import { mkdir, readdir, readFile, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf } from './import.js';
import { writeAtomic } from './library.js';

const captionPattern = /(?:^|\n)[ \t]*(figure|fig\.|table|图|表)[ \t]*([1-9]\d{0,2})([ \t]*[:.：][ \t]*|[ \t]{2,})([^\n]{5,360})/gi;

function extendCaption(page, matchEnd, firstLine) {
  const parts = [firstLine.trim()];
  const rest = page.slice(matchEnd).split('\n');
  for (let i = 1; i <= Math.min(5, rest.length - 1); i += 1) {
    const prev = parts.at(-1);
    const wrapped = prev.length >= 42 || /[,:;:\-—→(（/]$/.test(prev);
    if (!wrapped) break;
    const next = rest[i].trim();
    if (!next) break;
    if (/^(?:figure|fig\.|table|图|表)\s*[1-9]\d{0,2}(?:\s*[:.：]|\s{2,})/i.test(next)) break;
    if (/^(?:\d+(?:\.\d+)*\s+[A-Z]|#{1,6}\s|Abstract|Introduction|Conclusion|References|Appendix)/i.test(next)) break;
    if (/^(?:\S+(?:\s+\S+){0,2}\s+\d+(?:\.\d+)?%?(?:\s+|$)){1,}$/.test(next)) break;
    if (parts.join(' ').length + next.length > 620) break;
    parts.push(next);
    if (/[.。!?]$/.test(next) && next.length < 48) break;
  }
  return parts.join(' ').slice(0, 650);
}

export function sourcesIn(pages) {
  const sources = [];
  const seen = new Set();
  for (const [index, page] of pages.entries()) {
    for (const match of page.matchAll(captionPattern)) {
      const type = /^(table|表)$/i.test(match[1]) ? 'table' : 'figure';
      const id = `${type}-${match[2]}-${index + 1}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const caption = extendCaption(page, match.index + match[0].length, match[4]);
      sources.push({ id, type, page: index + 1, number: Number(match[2]), caption,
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
    const scale = Math.min(3.5, 2800 / Math.max(dimensions.width, dimensions.height));
    const viewport = page.getViewport({ scale });
    const factory = pdf.canvasFactory;
    const surface = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport }).promise;
      signal.throwIfAborted();
      return surface.canvas.toBuffer('image/png');
    } finally { factory.destroy(surface); }
  } finally { await task.destroy().catch(() => {}); }
}

const CROP_VERSION = 'crop-v7-';
const PAGE_VERSION = 'page-v1-';
export const FIGURE_CACHE_MAX_BYTES = 200 * 1024 * 1024;

export const figureCacheDir = library => join(library.directory, 'cache', 'figures');

export function paperSourcesFor(texts) {
  const multi = texts.length > 1;
  return texts.flatMap((material, index) => sourcesIn(material.pages).map(source => ({
    ...source,
    rawId: source.id,
    id: multi ? `p${index + 1}-${source.id}` : source.id,
    paperId: material.paper.id,
    versionId: material.version.id,
    paperTitle: material.paper.title,
    paperIndex: index + 1,
  })));
}

export const sourceAsset = (library, paper, version, source) =>
  join(figureCacheDir(library), `${paper.id}-${version.id}.${CROP_VERSION}${source.rawId || source.id}.png`);

export const pageAsset = (library, paperId, versionId, page) =>
  join(figureCacheDir(library), `${paperId}-${versionId}.${PAGE_VERSION}${page}.png`);

export async function pruneFigureCache(cacheDir, maxBytes = FIGURE_CACHE_MAX_BYTES) {
  let names;
  try { names = await readdir(cacheDir); } catch { return; }
  const active = [];
  let total = 0;
  for (const name of names) {
    if (!name.endsWith('.png')) continue;
    const full = join(cacheDir, name);
    if (!name.includes('.' + CROP_VERSION) && !name.includes('.' + PAGE_VERSION)) {
      await rm(full, { force: true }).catch(() => {});
      continue;
    }
    const info = await stat(full).catch(() => null);
    if (!info?.isFile()) continue;
    total += info.size;
    active.push({ path: full, size: info.size, mtimeMs: info.mtimeMs });
  }
  if (total <= maxBytes) return;
  const target = Math.floor(maxBytes * 0.8);
  active.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const entry of active) {
    if (total <= target) break;
    await rm(entry.path, { force: true }).catch(() => {});
    total -= entry.size;
  }
}

async function cleanLegacyPaperCrops(library, paper) {
  const dir = join(library.files, paper.id);
  const names = await readdir(dir).catch(() => []);
  for (const name of names) {
    if (/\.crop-v\d+-.*\.png$/i.test(name)) {
      await rm(join(dir, name), { force: true }).catch(() => {});
    }
  }
}

function textLines(items, height) {
  const rows = new Map();
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [x, y] = item.transform.slice(4);
    const top = height - y;
    const baseline = Math.round(top * 2) / 2;
    if (!rows.has(baseline)) rows.set(baseline, []);
    rows.get(baseline).push({ x, width: Math.max(0, Number(item.width) || 0), text: item.str });
  }
  return [...rows].sort(([a], [b]) => a - b).map(([top, pieces]) => {
    pieces.sort((a, b) => a.x - b.x);
    return { top, pieces, text: pieces.map(item => item.text.trim()).join(' ') };
  });
}

function locateCaptionLine(lines, source) {
  const name = source.type === 'table' ? '(?:table|表)' : '(?:figure|fig\\.|图)';
  const label = new RegExp(`^${name}\\s*${source.number}(?:\\s*[:.：]|\\s+|$)`, 'i');
  const locate = line => line.pieces.findIndex((_, index) =>
    label.test(line.pieces.slice(index, index + 4).map(piece => piece.text.trim()).join(' ')));
  const captionLead = source.caption.toLowerCase().split(/\s+/).slice(0, 3).join(' ');
  const candidates = lines.filter(line => locate(line) >= 0);
  const caption = candidates.find(line => line.text.toLowerCase().replace(/\s+/g, ' ').includes(captionLead))
    ?? (candidates.length === 1 ? candidates[0] : undefined);
  return caption ? { caption, pieceIndex: locate(caption) } : null;
}

export function sourceCropBounds(lines, dimensions, source, pageSources = []) {
  const found = locateCaptionLine(lines, source);
  if (!found) return null;
  const { caption, pieceIndex } = found;
  const width = dimensions.width;
  const height = dimensions.height;
  const startX = caption.pieces[pieceIndex].x;
  const captionEndX = Math.max(...caption.pieces.slice(pieceIndex).map(piece => piece.x + (piece.width || piece.text.length * 4.5)));

  // Detect caption continuation lines directly below the caption start (skipping interleaved opposite-column lines).
  const captionIdx = lines.indexOf(caption);
  let lastCaptionTop = caption.top;
  let captionBottom = caption.top + 14;
  let maxCaptionEndX = captionEndX;
  for (let i = captionIdx + 1; i < Math.min(lines.length, captionIdx + 30); i += 1) {
    const line = lines[i];
    if (line.top - lastCaptionTop > 17) break;
    const linePieces = line.pieces.filter(piece => piece.x >= startX - 18);
    if (!linePieces.length) continue;
    const firstPieceX = linePieces[0].x;
    if (firstPieceX > startX + 32) break;
    const lineText = linePieces.map(piece => piece.text.trim()).join(' ');
    if (/^(?:figure|fig\.|table|图|表)\s*[1-9]\d{0,2}(?:\s*[:.：]|\s{2,})/i.test(lineText)) break;
    lastCaptionTop = line.top;
    captionBottom = line.top + 14;
    const endX = Math.max(...linePieces.map(piece => piece.x + (piece.width || piece.text.length * 4.5)));
    if (endX > maxCaptionEndX) maxCaptionEndX = endX;
  }

  // Determine column vs full-width span (including wrapped / right-side figures next to a left prose column).
  let left = 0;
  let right = width;
  const startsRight = startX > width * 0.47;
  const staysLeft = !startsRight && maxCaptionEndX < width * 0.53;
  const bandTop = Math.max(0, caption.top - (source.type === 'figure' ? 300 : 60));
  const bandBottom = Math.min(height, captionBottom + (source.type === 'table' ? 280 : 40));
  if (startsRight) {
    left = Math.max(0, startX - 14);
    if (left < width * 0.45) left = width * 0.47;
  } else if (startX > width * 0.22) {
    // Check if there is a prose column to the left of an indented/two-thirds-width figure or table.
    const leftProseLines = lines.filter(line => line.top >= bandTop && line.top <= bandBottom && (() => {
      const leftPieces = line.pieces.filter(piece => piece.x + (piece.width || piece.text.length * 4) <= startX - 4);
      const leftText = leftPieces.map(piece => piece.text.trim()).join(' ');
      return leftText.length >= 14;
    })());
    if (leftProseLines.length >= 2) {
      const maxLeftEdge = Math.max(...leftProseLines.flatMap(line =>
        line.pieces.filter(piece => piece.x + (piece.width || piece.text.length * 4) <= startX - 4)
          .map(piece => piece.x + (piece.width || piece.text.length * 4.5))));
      left = Math.max(0, Math.min(startX - 8, (maxLeftEdge + startX) / 2));
    }
  } else if (staysLeft) {
    // Only restrict to left column if right column actually has body text in the same vertical band.
    const hasOppositeProse = lines.some(line => line.top >= bandTop && line.top <= bandBottom &&
      line.pieces.some(piece => piece.x > width * 0.53) &&
      line.pieces.filter(piece => piece.x > width * 0.52).map(piece => piece.text.trim()).join(' ').length >= 25);
    if (hasOppositeProse) right = width * 0.53;
  }

  const otherCaptions = pageSources
    .filter(item => item.id !== source.id && (item.rawId || item.id) !== (source.rawId || source.id) && item.page === source.page)
    .map(item => locateCaptionLine(lines, item)?.caption)
    .filter(Boolean);
  const inColumn = line => {
    const pieces = line.pieces.filter(piece => {
      const endX = piece.x + (piece.width || piece.text.length * 4.5);
      return endX > left + 6 && piece.x < right + 8;
    });
    return { pieces, text: pieces.map(piece => piece.text.trim()).join(' ') };
  };
  const proseThreshold = Math.max(28, Math.round((right - left) * 0.105));
  const isProseLine = line => {
    const { text } = inColumn(line);
    if (text.length < proseThreshold) return false;
    // Dense body prose spans most of the column and has normal words rather than mostly numbers.
    const letters = (text.match(/[\p{L}]/gu) || []).length;
    return letters / Math.max(1, text.length) >= 0.45;
  };

  const prevOther = otherCaptions.filter(item => item.top < caption.top).sort((a, b) => b.top - a.top)[0];
  const nextOther = otherCaptions.filter(item => item.top > captionBottom).sort((a, b) => a.top - b.top)[0];

  let top;
  let bottom;
  if (source.type === 'figure') {
    const maxAbove = Math.max(0, caption.top - 520);
    const minTop = prevOther ? Math.max(maxAbove, prevOther.top + 18) : maxAbove;
    // Walk upward to stop right below the nearest body prose block above the figure.
    let detectedTop = null;
    const above = lines.filter(line => line.top >= minTop && line.top < caption.top - 18).reverse();
    for (let i = 0; i < above.length; i += 1) {
      const line = above[i];
      const belowGap = (i === 0 ? caption.top : above[i - 1].top) - line.top;
      if (isProseLine(line) && (belowGap >= 16 || (above[i + 1] && isProseLine(above[i + 1]) && line.top - above[i + 1].top <= 20))) {
        // Leave enough graphic space above the caption unless blocked by another caption.
        if (caption.top - line.top >= 85) {
          detectedTop = line.top + 8;
          break;
        }
      }
    }
    top = detectedTop !== null ? Math.max(minTop, detectedTop) : Math.max(minTop, caption.top - 360);
    bottom = nextOther ? Math.min(captionBottom + 4, nextOther.top - 4) : Math.min(height, captionBottom + 4);
    // If figure caption is very near top of page (top-captioned figure), crop below caption instead.
    if (caption.top < 110 && (!nextOther || nextOther.top - captionBottom > 120)) {
      top = Math.max(0, caption.top - 12);
      bottom = nextOther ? Math.min(height, nextOther.top - 6) : Math.min(height, captionBottom + 360);
    }
  } else {
    const hasContentBelow = lines.some(line => line.top > captionBottom - 2 && (!nextOther || line.top < nextOther.top));
    const bottomCaptioned = !hasContentBelow || (height - captionBottom < 95 && (!prevOther || caption.top - prevOther.top > 120));
    if (bottomCaptioned) {
      top = Math.max(prevOther ? prevOther.top + 8 : 0, caption.top - 360);
      bottom = Math.min(height, captionBottom + 14);
    } else {
      top = Math.max(prevOther ? prevOther.top + 18 : 0, caption.top - 14);
      const maxBottom = nextOther ? Math.min(height, nextOther.top - 6) : Math.min(height, captionBottom + 480);
      let detectedBottom = null;
      const below = lines.filter(line => line.top > captionBottom - 2 && line.top <= maxBottom);
      for (let i = 0; i < below.length; i += 1) {
        const line = below[i];
        const prevTop = i === 0 ? captionBottom : below[i - 1].top;
        const aboveGap = line.top - prevTop;
        if (line.top - captionBottom >= 75 && isProseLine(line) &&
            (aboveGap >= 18 || (below[i + 1] && isProseLine(below[i + 1]) && below[i + 1].top - line.top <= 18))) {
          detectedBottom = prevTop + 16;
          break;
        }
      }
      bottom = detectedBottom !== null ? Math.min(maxBottom, detectedBottom)
        : nextOther ? Math.min(height, nextOther.top - 6) : Math.min(height, captionBottom + 380);
    }
  }
  return { left, right, top: Math.max(0, top), bottom: Math.min(height, Math.max(top + 40, bottom)) };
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
      const pageSources = sourcesIn(pages).filter(item => item.page === source.page);
      const bounds = sourceCropBounds(lines, dimensions, source, pageSources);
      if (!bounds) return fallback;
      const { left, right, top, bottom } = bounds;
      const excerpt = lines.filter(line => line.top >= top && line.top <= bottom).map(line =>
        line.pieces.filter(piece => piece.x >= left && piece.x < right).map(piece => piece.text.trim()).join(' | ')).join('\n');
      const cacheDir = figureCacheDir(library);
      const path = sourceAsset(library, paper, version, source);
      if (await stat(path).then(info => info.isFile(), () => false)) {
        const now = new Date();
        void utimes(path, now, now).catch(() => {});
        return { excerpt, path };
      }
      try {
        await mkdir(cacheDir, { recursive: true, mode: 0o700 });
        const scale = Math.min(4, 2400 / Math.max(1, right - left));
        const viewport = page.getViewport({ scale });
        const factory = pdf.canvasFactory;
        const full = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const cropped = factory.create(Math.ceil((right - left) * scale), Math.ceil((bottom - top) * scale));
        try {
          await page.render({ canvas: full.canvas, canvasContext: full.context, viewport }).promise;
          signal.throwIfAborted();
          cropped.context.drawImage(full.canvas, -left * scale, -top * scale);
          await writeAtomic(path, cropped.canvas.toBuffer('image/png'));
          void cleanLegacyPaperCrops(library, paper);
          void pruneFigureCache(cacheDir);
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
