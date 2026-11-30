import { AppError } from './errors.js';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function modelObject(text) {
  try {
    const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Return a readable model error. */ }
  throw new AppError('模型没有返回有效的结构化结果，请重试。', 502, 'invalid_model_output');
}

export function relevantPages(pages, query, limit = 12) {
  const words = [...new Set((query.toLowerCase().match(/[a-z0-9_-]{3,}|[\p{Script=Han}]{2,4}/gu) ?? []))].slice(0, 80);
  return pages.map((text, index) => ({ page: index + 1, text: text.slice(0, 4500), score:
    words.reduce((total, word) => total + Number(text.toLowerCase().includes(word)), 0) }))
    .filter(item => item.text.trim())
    .sort((a, b) => b.score - a.score || a.page - b.page).slice(0, limit)
    .sort((a, b) => a.page - b.page).map(({ page, text }) => ({ page, text }));
}

export function paperIdentity({ paper, version }) {
  return { paperId: paper.id, versionId: version.id, title: paper.title,
    version: version.arxivVersion || version.name, url: version.url };
}

export function paperLocation(paper, page, label) {
  const locator = { kind: 'paper', ...paper, page, label };
  const pinned = paper.url && /v\d+$/.test(paper.url);
  const url = pinned ? (page ? paper.url.replace(/\/abs\//, '/pdf/') + '#page=' + page : paper.url) : undefined;
  return { ...locator, url };
}

export const repoSourceUrl = (repo, file, from, to = from) => repo.url + '/blob/' + repo.commit + '/' +
  file.split('/').map(encodeURIComponent).join('/') + (from ? `#L${from}${to !== from ? `-L${to}` : ''}` : '');

// Existing snapshots mix plain prefixes with labelled excerpt windows. Preserve each real line number.
export function numberedExcerpt(file) {
  if (file.lines) return file.lines;
  const lines = {};
  let index = 1;
  for (const line of file.content.split(/\r?\n/)) {
    const marker = line.match(/^\[原文件第 (\d+) 行起\]$/);
    if (marker) { index = Number(marker[1]); continue; }
    lines[index++] = line;
  }
  return lines;
}

// Imported snapshots cap text at 8000 characters and separate numbered windows
// with a blank line. Neither a clipped final line nor a separator is source.
export function completeExcerpt(file) {
  if (file.lines) return file.lines;
  let content = file.content;
  if (content.length === 8000) {
    const end = content.lastIndexOf('\n');
    if (end < 0) return {};
    content = content.slice(0, end).replace(/\r$/, '');
  } else {
    content = content.replace(/\r?\n$/, '');
  }
  return numberedExcerpt({ content: content.replace(/\n\n(?=\[原文件第 \d+ 行起\])/g, '\n') });
}

export function codeLocation(repo, file, from, to = from) {
  return { kind: 'code', repo: repo.url, commit: repo.commit, file, from, to, url: repoSourceUrl(repo, file, from, to) };
}

export function matchesSnapshot(item, repo) {
  if (item?.kind !== 'code') return Boolean(item);
  return Boolean(repo && item.commit === repo.commit && item.repo === repo.url && readerEvidenceHref(item));
}

const compact = text => text.trim().replace(/\s+/g, ' ').toLowerCase();

export function validateEvidence(raw, { material, pages, repo, files = [], saved = {}, includeQuote = false }) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 8).flatMap(item => {
    if (item?.kind === 'saved' && typeof item.id === 'string' && Object.hasOwn(saved, item.id)) return [saved[item.id]];
    if (typeof item?.quote !== 'string' || compact(item.quote).length < 6) return [];
    if (item.kind === 'paper') {
      const source = pages.find(page => page.page === item.page);
      if (!source || !compact(source.text).includes(compact(item.quote))) return [];
      const label = typeof item.label === 'string' && compact(source.text).includes(compact(item.label)) ? item.label.slice(0, 120) : undefined;
      const location = paperLocation(paperIdentity(material), item.page, label);
      return [includeQuote ? { ...location, quote: item.quote.trim() } : location];
    }
    if (item.kind === 'code' && repo) {
      const file = files.find(file => file.name === item.file);
      const from = item.from;
      const to = item.to ?? from;
      if (!file || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to - from > 30) return [];
      const lines = numberedExcerpt(file);
      const quote = Array.from({ length: to - from + 1 }, (_, index) => lines[from + index]);
      if (quote.some(line => line === undefined) || !compact(quote.join('\n')).includes(compact(item.quote))) return [];
      const location = codeLocation(repo, file.name, from, to);
      return [includeQuote ? { ...location, quote: item.quote.trim() } : location];
    }
    return [];
  });
}

// Reader verification requires an exact page or source range. Saved URL hints may be stale.
export function readerEvidenceHref(item) {
  if (item?.kind === 'paper' && uuid.test(item.paperId) && uuid.test(item.versionId) && Number.isSafeInteger(item.page) && item.page > 0)
    return '/?paper=' + item.paperId + '&pdf=' + item.versionId + '&page=' + item.page;
  if (item?.kind === 'code' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i.test(item.repo) && /^[a-f\d]{40}$/i.test(item.commit)
      && typeof item.file === 'string' && item.file.split('/').every(part => part && part !== '.' && part !== '..')
      && Number.isSafeInteger(item.from) && item.from > 0 && Number.isSafeInteger(item.to ?? item.from) && (item.to ?? item.from) >= item.from)
    return repoSourceUrl({ url: item.repo, commit: item.commit }, item.file, item.from, item.to);
  return null;
}

export function graphCodeEvidence(node, repo) {
  const items = node.evidence || [];
  if (items.some(item => item.kind === 'code') || !node.code?.file || !repo || !node.code.line) return items;
  return [...items, codeLocation(repo, node.code.file, node.code.line)];
}

export function readerEvidenceMarkdown(item, language = 'zh') {
  const href = readerEvidenceHref(item);
  if (!href) return '';
  const externalPdf = item.kind === 'paper' &&
    item.url === 'https://arxiv.org/pdf/' + item.version + '#page=' + item.page && /v\d+$/.test(item.version);
  return `[${markdownText(evidenceLabel(item, language))}](<${externalPdf ? item.url : href}>)`;
}

export function evidenceLabel(item, language = 'zh') {
  if (item.kind === 'code') return `${item.file} L${item.from}${item.to > item.from ? '–' + item.to : ''} · ${item.commit}`;
  return `${item.title} · ${item.version}${item.page ? (language === 'en' ? ' · page ' + item.page : ' · 第 ' + item.page + ' 页') : ''}${item.label ? ' · ' + item.label : ''}`;
}

export function evidenceHref(item) {
  return item.url || '/?paper=' + encodeURIComponent(item.paperId) + '&pdf=' + encodeURIComponent(item.versionId) + (item.page ? '&page=' + item.page : '');
}

export function markdownText(text) {
  return String(text ?? '').replace(/[\\`*_{}\[\]<>#+|]/g, '\\$&');
}

export function evidenceMarkdown(item) {
  return `[${markdownText(evidenceLabel(item))}](<${evidenceHref(item)}>)`;
}
