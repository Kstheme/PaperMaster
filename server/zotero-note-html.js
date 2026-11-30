import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeParse from 'rehype-parse';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';

const schema = {
  ...defaultSchema,
  // Images may reference remote or private resources. Export their alt text instead.
  tagNames: defaultSchema.tagNames.filter(tag => tag !== 'img'),
};
const exportSchema = { ...schema, protocols: { ...schema.protocols, href: [...schema.protocols.href, 'zotero'] } };

function evidencePage(href, paper, version) {
  if (typeof href !== 'string') return null;
  let url;
  try { url = new URL(href, 'http://papermaster.invalid'); }
  catch { return null; }
  let page;
  if (href.startsWith('/?') && url.pathname === '/' && !url.hash &&
    url.searchParams.size === 3 && url.searchParams.get('paper') === paper.id && url.searchParams.get('pdf') === version.id) {
    page = url.searchParams.get('page');
  } else if (version.url && /v\d+$/.test(version.url) &&
    href.startsWith(version.url.replace('/abs/', '/pdf/') + '#page=') &&
    !paper.versions.some(other => other.url === version.url && other.hash !== version.hash)) {
    page = url.hash.slice('#page='.length);
  }
  const number = Number(page);
  return /^[1-9]\d*$/.test(page ?? '') && number <= version.pages ? number : null;
}

function prepareLinks({ paper, version, attachmentKey, pages }) {
  return tree => {
    function visit(node) {
      if (node.tagName === 'a') {
        const href = node.properties.href;
        const page = attachmentKey && evidencePage(href, paper, version);
        if (page) {
          pages.add(page);
          node.properties.href = `zotero://open-pdf/library/items/${attachmentKey}?page=${page}`;
        } else if (typeof href !== 'string' || !/^(https?:\/\/|mailto:|#)/i.test(href)) {
          delete node.properties.href;
        }
      }
      if (node.tagName === 'img') {
        node.tagName = 'span';
        node.children = [{ type: 'text', value: node.properties.alt || '' }];
        node.properties = {};
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}

export function zoteroNoteHtml(markdown, paper, version, attachmentKey) {
  const pages = new Set();
  const html = String(unified().use(remarkParse).use(remarkGfm).use(remarkRehype)
    .use(prepareLinks, { paper, version, attachmentKey, pages })
    .use(rehypeSanitize, exportSchema).use(rehypeStringify).processSync(markdown));
  return { html, pages: [...pages].sort((a, b) => a - b) };
}

const existingNote = unified().use(rehypeParse, { fragment: true }).use(rehypeSanitize, schema).use(rehypeStringify);
export const zoteroNotePreview = html => String(existingNote.processSync(html));
