import katex from 'katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { normalizeMarkdown, readingMathOptions } from './reading-markdown.js';
import { observeJsonText } from './json-text-draft.js';

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
const codeFence = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const displayOpen = /^ {0,3}(\$\$|\\\[)[ \t]*$/;
const cardMarker = /^ {0,3}\[\[(?:FIGURE:[a-zA-Z0-9]+|PAPERMASTER_DEMO)\]\][ \t]*$/;
const pipe = /(?<!\\)\|/;

export function isRenderableMath(value, displayMode) {
  if (!value.trim() || value.length > 4000) return false;
  try {
    katex.renderToString(value, { ...readingMathOptions, displayMode, throwOnError: true });
    return true;
  } catch {
    return false;
  }
}

function sourceOf(node, markdown) {
  return markdown.slice(node.position.start.offset, node.position.end.offset);
}

function looksLikeTableRow(line) {
  const row = line.trim();
  return /^\||(?<!\\)\|$/.test(row) ||
    (pipe.test(row) && row.split(pipe).every(cell => /^\s*:?-+:?\s*$/.test(cell)));
}

function validStructure(node, markdown) {
  if (node.type === 'math' || (node.type === 'code' && node.lang === 'math')) {
    const source = sourceOf(node, markdown);
    const opening = /^(\$+|`+|~+)/.exec(source)?.[0];
    const closing = /\n[ \t>]*(\$+|`+|~+)[ \t]*$/.exec(source)?.[1];
    return Boolean(opening && closing?.startsWith(opening) && isRenderableMath(node.value, true));
  }
  if (node.type === 'table') {
    const [header, ...rows] = node.children;
    if (!rows.length || rows.some(row => row.children.length !== header.children.length)) return false;
  }
  if (node.type === 'paragraph' && sourceOf(node, markdown).split('\n').some(looksLikeTableRow)) return false;
  return !node.children || node.children.every(child => validStructure(child, markdown));
}

const price = /^\$\d+(?:[,.]\d+)*(?=$|[\s\p{Script=Han}.,;:!?)，。；：！？）、…“”‘’–—-])/u;

function replaceSpans(source, spans) {
  let cursor = 0;
  let result = '';
  for (const { start, end, text } of spans) {
    result += source.slice(cursor, start) + text;
    cursor = end;
  }
  return result + source.slice(cursor);
}

// remark-math pairs dollar signs even in paragraphs such as "$5 or $10".
// Escape the price opener only when the parser paired it with the next price
// or formula. Ordinary single prices and genuine numeric formulas stay intact.
function parsedBlock(markdown, partial) {
  for (;;) {
    const tree = parser.parse(markdown);
    const openings = [];
    function check(node) {
      if (node.type === 'inlineMath') {
        const source = sourceOf(node, markdown);
        const after = markdown.slice(node.position.end.offset);
        const amount = price.exec(source);
        const between = amount && source.slice(amount[0].length, -1);
        const prose = between && !/[+*/^_={}\\]/.test(between) &&
          (/\p{L}{2}|\p{Script=Han}/u.test(between) || /^[\s\p{P}]+$/u.test(between));
        const nextToken = /^\d/.test(after) || /^[\p{L}\\][^\n$]*\$/u.test(after);
        // While a delta is still arriving, the next dollar may have no body
        // or closing delimiter yet. Keep the already-visible monetary phrase.
        const forming = partial && (!after || /^[\p{L}\\]/u.test(after)) && /\S/.test(between ?? '');
        if (prose && (nextToken || forming)) {
          const start = node.position.start.offset;
          openings.push({ start, end: start, text: '\\' });
        }
      }
      node.children?.forEach(check);
    }
    check(tree);
    if (!openings.length) return { tree, markdown };
    markdown = replaceSpans(markdown, openings);
  }
}

function unmatchedDelimiter(text, partial) {
  // Consume escaped pairs so that e.g. a Markdown literal dollar never opens math.
  for (const match of text.matchAll(/\\[\s\S]?|\$+/g)) {
    const token = match[0];
    if (token.startsWith('\\') && !['\\(', '\\)', '\\[', '\\]'].includes(token)) {
      if (partial && token === '\\') return match.index;
      continue;
    }
    if (token === '$') {
      const rest = text.slice(match.index);
      const amount = price.exec(rest);
      if (amount) {
        const after = rest.slice(amount[0].length);
        const mathContinuation = /^\s*[+=*/^_{}\\]/.test(after);
        // An unfinished number or decimal separator can still grow into math.
        if (!mathContinuation && (!partial || /^(?:[\p{Script=Han}。；：！？）、，…!?;:)]|[.,](?=\s)|\s+\p{L}{2})/u.test(after))) continue;
      }
    }
    return match.index;
  }
  return -1;
}

function renderableBlock(source, language, partial = false) {
  const normalized = normalizeMarkdown(source);
  if (!normalized) return '';
  const { markdown, tree } = parsedBlock(normalized + (partial ? source.match(/\s*$/)[0] : ''), partial);
  if (!validStructure(tree, markdown)) {
    // A malformed pipe row can be parsed into the same paragraph as ordinary
    // prose. Drop only those rows, preserving independent blocks on either side.
    const surviving = tree.children.flatMap(node => {
      const text = sourceOf(node, markdown);
      if (validStructure(node, markdown)) return [text];
      const lines = text.split('\n');
      if (node.type !== 'paragraph' || !lines.some(looksLikeTableRow)) return [];
      return lines.map(line => looksLikeTableRow(line) ? '' : line).join('\n').split(/\n\s*\n/);
    });
    return surviving.map(text => renderableBlock(text, language, partial)).filter(Boolean).join('\n\n');
  }
  const missing = language === 'en' ? '(Formula unavailable)' : '〔公式未能显示〕';
  const edits = [];
  function inspect(node, end) {
    const start = node.position.start.offset;
    if (start < (edits.at(-1)?.end ?? 0)) return;
    if (node.type === 'inlineMath' && !isRenderableMath(node.value, false)) {
      edits.push({ start, end: node.position.end.offset, text: missing });
    } else if (node.type === 'text') {
      const open = unmatchedDelimiter(sourceOf(node, markdown), partial);
      if (open >= 0) edits.push({ start: start + open, end, text: partial ? '' : missing });
    } else if (node.children) {
      // An unmatched opener has no reliable end within this paragraph or cell.
      // Resume at the next known Markdown block instead of exposing TeX.
      if (['paragraph', 'heading', 'tableCell'].includes(node.type)) end = node.position.end.offset;
      for (const child of node.children) inspect(child, end);
    }
  }
  inspect(tree, markdown.length);
  return replaceSpans(markdown, edits);
}

function earlyParagraph(pending, language) {
  // Hold table syntax, code fences and reader markers until this block closes.
  const boundary = pending.search(/[|`~]|\[(?:\[|$)/);
  const prefix = boundary < 0 ? pending : pending.slice(0, boundary);
  if (!prefix.trim()) return '';
  return /[$\\]/.test(prefix) ? renderableBlock(prefix, language, true) : prefix;
}

// Accept complete blocks from a growing Markdown field. Pass complete when
// the JSON string closes (or when validating a final, non-streamed response).
function renderableStreamMarkdown(value, { complete, earlyProse, language }) {
  let source = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const wrapper = /^\s*(`{3,}|~{3,})[ \t]*(?:markdown|md)[ \t]*\n/i.exec(source);
  if (wrapper) {
    source = source.slice(wrapper[0].length);
    source = source.replace(new RegExp('^ {0,3}' + wrapper[1] + '[ \\t]*$', 'm'), '');
  }
  const lines = source.split('\n');
  const tail = complete ? '' : lines.pop(); // The next delta can still change this line.
  const output = [];
  let block = [];
  function flush() {
    if (!block.length) return;
    const markdown = renderableBlock(block.join('\n'), language);
    if (markdown) output.push(markdown);
    block = [];
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const code = codeFence.exec(line);
    const display = displayOpen.exec(line);
    if (code || display) {
      flush();
      const closing = code ? new RegExp('^ {0,3}' + code[1][0] + '{' + code[1].length + ',}[ \\t]*$')
        : display[1] === '$$' ? /^ {0,3}\$\$[ \t]*$/ : /^ {0,3}\\\][ \t]*$/;
      let end = i + 1;
      while (end < lines.length && !closing.test(lines[end])) end++;
      if (end < lines.length) {
        block = lines.slice(i, end + 1);
        flush();
        i = end;
        continue;
      }
      if (!complete || code) return output.join('\n\n');
      // A malformed display must not swallow a later paragraph at EOF.
      const blank = lines.findIndex((next, j) => j > i && !next.trim());
      if (blank < 0) break;
      i = blank;
    } else if (!line.trim()) {
      flush();
    } else if (cardMarker.test(line)) {
      flush();
      output.push(line.trim());
    } else {
      block.push(line);
    }
  }
  if (complete) flush();
  else if (earlyProse) {
    const markdown = earlyParagraph([...block, tail].join('\n'), language);
    if (markdown) output.push(markdown);
  }
  return output.join('\n\n');
}

export function readingProse({ language = 'zh', earlyProse = false } = {}) {
  const render = (value, complete) => renderableStreamMarkdown(value, { complete, earlyProse, language });
  function observe(onMarkdown, field = 'markdown') {
    let boundary = -1;
    return observeJsonText(field, (text, { complete }) => {
      const nextBoundary = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'));
      if (!earlyProse && !complete && boundary === nextBoundary) return;
      boundary = nextBoundary;
      onMarkdown(render(text, complete));
    }, { notifyOnClose: true });
  }
  return { observe, finish: value => render(value, true) };
}
