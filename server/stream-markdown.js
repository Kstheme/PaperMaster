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

function validNodes(node, markdown) {
  if (node.type === 'math' || (node.type === 'code' && node.lang === 'math')) {
    const source = sourceOf(node, markdown);
    const opening = /^(\$+|`+|~+)/.exec(source)?.[0];
    const closing = /\n[ \t>]*(\$+|`+|~+)[ \t]*$/.exec(source)?.[1];
    return Boolean(opening && closing?.startsWith(opening) && isRenderableMath(node.value, true));
  }
  if (node.type === 'inlineMath') return isRenderableMath(node.value, false);
  if (node.type === 'text') {
    // An unmatched delimiter may begin unfinished math or a literal currency amount.
    return !/(?:^|[^\\])(?:\\\\)*(?:\$(?!\d+(?:[,.]\d+)*(?=$|[\s.,;:!?)]))|\\[()[\]])/.test(sourceOf(node, markdown));
  }
  if (node.type === 'table') {
    const [header, ...rows] = node.children;
    if (!rows.length || rows.some(row => row.children.length !== header.children.length)) return false;
  }
  if (node.type === 'paragraph' && sourceOf(node, markdown).split('\n').some(looksLikeTableRow)) return false;
  return !node.children || node.children.every(child => validNodes(child, markdown));
}

function renderableBlock(lines) {
  const markdown = normalizeMarkdown(lines.join('\n'));
  return validNodes(parser.parse(markdown), markdown) ? markdown : '';
}

// Accept complete blocks from a growing Markdown field. Pass complete when
// the JSON string closes (or when validating a final, non-streamed response).
export function renderableStreamMarkdown(value, { complete = false, earlyProse = false } = {}) {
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
    const markdown = renderableBlock(block);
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
    const pending = [...block, tail].join('\n');
    // Plain prose can be shown mid-sentence. Keep a potentially structured
    // paragraph behind the same block boundary as other reading streams.
    if (pending.trim() && !/[|$`~\\]/.test(pending)) output.push(pending);
  }
  return output.join('\n\n');
}

export function observeRenderableMarkdown(onMarkdown, field = 'markdown', { earlyProse = false } = {}) {
  let boundary = -1;
  return observeJsonText(field, (text, options) => {
    const nextBoundary = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'));
    if (!earlyProse && !options.complete && boundary === nextBoundary) return;
    boundary = nextBoundary;
    onMarkdown(renderableStreamMarkdown(text, { ...options, earlyProse }));
  }, { notifyOnClose: true });
}
