import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';
import { PDF_LIMIT } from './import.js';

const apiRoot = 'http://127.0.0.1:23119/api';
const personalItems = '/users/0/items';
const itemKeyPattern = /^[A-Z0-9]{8}$/;
const pageSize = 30;

const unavailable = () => new AppError('此 Zotero PDF 在本机不可用。请先在 Zotero 中打开或重新定位文件，再重试。', 422, 'zotero_file_unavailable');
const changed = () => new AppError('Zotero 文献、附件或个人库已变更。请重新搜索并选择。', 409, 'zotero_selection_changed');
const badResponse = () => new AppError('无法读取 Zotero 桌面接口的响应。', 502, 'zotero_response');
const writeUnavailable = () => new AppError('笔记回传需要支持本地写入的 Zotero 10 或更新版本。', 422, 'zotero_write_unavailable');
const writeChanged = () => new AppError('Zotero 在写入前已变更。请确认最新预览。', 409, 'zotero_write_changed');

function itemKey(value) {
  if (typeof value !== 'string' || !itemKeyPattern.test(value)) throw new AppError('无效的 Zotero 条目键。');
  return value;
}

function libraryId(entry) {
  return entry.library?.id ?? 0;
}

function regularItem(entry) {
  return entry?.library?.type === 'user' && typeof entry.key === 'string' && itemKeyPattern.test(entry.key) && entry.data?.itemType
    && !entry.data.deleted && !['attachment', 'note', 'annotation'].includes(entry.data.itemType);
}

function pdfAttachment(entry, parentKey) {
  return entry?.library?.type === 'user' && typeof entry.key === 'string' && itemKeyPattern.test(entry.key) && entry.data?.itemType === 'attachment'
    && !entry.data.deleted && entry.data.parentItem === parentKey && entry.data.contentType === 'application/pdf';
}

function fileAttachment(entry) {
  return ['imported_file', 'imported_url', 'linked_file'].includes(entry.data.linkMode);
}

async function readLocalPdf(location) {
  try {
    const url = new URL(location);
    if (url.protocol !== 'file:' || url.hostname || url.search || url.hash || url.pathname.startsWith('//')) throw unavailable();
    const path = fileURLToPath(url);
    const file = await stat(path);
    if (!file.isFile()) throw unavailable();
    if (file.size > PDF_LIMIT) throw new AppError('PDF 超出 64 MB。', 413, 'zotero_file_too_large');
    const chunks = [];
    let size = 0;
    for await (const chunk of createReadStream(path, { end: PDF_LIMIT })) {
      size += chunk.length;
      if (size > PDF_LIMIT) throw new AppError('PDF 超出 64 MB。', 413, 'zotero_file_too_large');
      chunks.push(chunk);
    }
    const current = await stat(path);
    if (size !== file.size || current.size !== file.size || current.ino !== file.ino ||
      current.mtimeMs !== file.mtimeMs || current.ctimeMs !== file.ctimeMs) throw unavailable();
    const bytes = Buffer.concat(chunks, size);
    if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw unavailable();
    return { bytes, sourceName: basename(path).slice(0, 255) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unavailable();
  }
}

export function zoteroLibrary(transport = fetch) {
  const rememberedKeys = new Map();
  // https://www.zotero.org/support/dev/web_api/v3/local_api#authorizing_writes
  async function request(path, expectedServer, { method = 'GET', payload, headers, timeout = 8000 } = {}) {
    const options = {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeout),
      headers: {
        'Zotero-API-Version': '3', 'Zotero-Allowed-Request': '1',
        ...(expectedServer && { 'Zotero-Server-ID': expectedServer }),
        ...(payload !== undefined && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    };
    return transport(apiRoot + path, options).catch(() => {
      throw new AppError('无法连接 Zotero。请打开 Zotero 桌面端后重试。', 503, 'zotero_offline');
    });
  }

  async function get(path, expectedServer, { file = false, missing = false } = {}) {
    const response = await request(personalItems + path, expectedServer);
    const serverId = response.headers.get('Zotero-Server-ID');
    if (response.status === 403) {
      throw new AppError('请在 Zotero 的设置 → 高级中允许本机其他应用与 Zotero 通信。', 503, 'zotero_disabled');
    }
    if (response.status === 412 || (expectedServer !== undefined && serverId !== expectedServer)) throw changed();
    if (missing && response.status === 404) return { data: null };
    if (file) {
      if (response.status !== 302) throw unavailable();
      return response.headers.get('Location');
    }
    if (response.status === 404 && expectedServer !== undefined) throw changed();
    if (!response.ok) throw badResponse();
    const data = await response.json().catch(() => { throw badResponse(); });
    return { data, serverId, total: Number(response.headers.get('Total-Results')),
      libraryVersion: response.headers.get('Last-Modified-Version') };
  }

  return {
    async noteParent(selection) {
      if (!selection.serverId) throw writeUnavailable();
      const { data, libraryVersion } = await get('?itemKey=' + itemKey(selection.itemKey), selection.serverId);
      if (!Array.isArray(data) || !/^\d+$/.test(libraryVersion ?? '')) throw badResponse();
      const parent = data.find(entry => entry?.key === selection.itemKey);
      if (!regularItem(parent) || libraryId(parent) !== selection.libraryId) throw changed();
      return { title: parent.data.title || parent.key, libraryVersion };
    },
    async readNote(selection, key) {
      const { data } = await get('/' + itemKey(key), selection.serverId, { missing: true });
      if (data === null) return null;
      return noteRecord(data, selection, key);
    },
    async authorizeNoteWrite(serverId) {
      if (rememberedKeys.has(serverId)) return rememberedKeys.get(serverId);
      const response = await request('/local/authorize', serverId, {
        method: 'POST', payload: { appName: 'PaperMaster' }, timeout: 120_000,
      });
      if ([404, 405, 501].includes(response.status)) throw writeUnavailable();
      if (response.status === 412 || response.headers.get('Zotero-Server-ID') !== serverId) throw changed();
      if (response.status === 403) throw new AppError('Zotero 未授权写入。请检查桌面端设置或授权提示。', 403, 'zotero_write_denied');
      if (response.status === 429) throw new AppError('Zotero 授权请求过于频繁。请稍后重试。', 429, 'zotero_write_rate');
      if (!response.ok) throw badResponse();
      const authorization = await response.json().catch(() => { throw badResponse(); });
      if (typeof authorization?.key !== 'string' || !/^[a-z0-9]{32}$/i.test(authorization.key)) throw badResponse();
      if (authorization.remember === true) rememberedKeys.set(serverId, authorization.key);
      return authorization.key;
    },
    async writeNote(selection, apiKey, { key, version, html, libraryVersion }) {
      // A single-object batch returns the saved note and supports both library and item preconditions.
      // https://www.zotero.org/support/dev/web_api/v3/write_requests#multi-object_requests
      const response = await request(personalItems, selection.serverId, {
        method: 'POST',
        headers: { 'Zotero-API-Key': apiKey, 'If-Unmodified-Since-Version': libraryVersion },
        payload: [{
          key: itemKey(key), version, note: html,
          ...(version === 0 && { itemType: 'note', parentItem: selection.itemKey }),
        }],
      });
      if (response.headers.get('Zotero-Server-ID') !== selection.serverId) throw changed();
      if (response.status === 401) {
        rememberedKeys.delete(selection.serverId);
        throw new AppError('Zotero 写入授权已失效。请重新授权。', 401, 'zotero_write_auth');
      }
      if ([404, 409, 412].includes(response.status)) throw writeChanged();
      if (!response.ok) throw badResponse();
      const result = await response.json().catch(() => { throw badResponse(); });
      if ([404, 409, 412].includes(result?.failed?.[0]?.code)) throw writeChanged();
      if (result?.unchanged?.[0] === key && version > 0) return null;
      const saved = noteRecord(result?.successful?.[0], selection, key);
      if (saved.deleted || saved.parentItem !== selection.itemKey) throw badResponse();
      return saved;
    },
    async list({ query, start }) {
      const search = new URLSearchParams({ limit: pageSize, start });
      for (const type of ['attachment', 'note', 'annotation']) search.append('itemType', '-' + type);
      if (query) search.set('q', query);
      const { data, serverId, total } = await get('/top?' + search);
      if (!Array.isArray(data)) throw badResponse();
      const next = start + data.length;
      return {
        serverId, nextStart: data.length && next < total ? next : null,
        previousStart: start > 0 ? Math.max(0, start - pageSize) : null,
        items: data.filter(regularItem).map(entry => ({
          key: entry.key, libraryId: libraryId(entry), title: entry.data.title || entry.key,
          creator: entry.meta?.creatorSummary || '',
        })),
      };
    },
    async attachments(selection) {
      const { itemKey: key, serverId, libraryId: selectedLibrary } = selection;
      const { data } = await get('/' + itemKey(key) + '/children', serverId);
      if (!Array.isArray(data)) throw badResponse();
      return data.filter(entry => pdfAttachment(entry, key) && libraryId(entry) === selectedLibrary).map(entry => ({
        key: entry.key, title: entry.data.title || entry.data.filename || entry.key,
        filename: entry.data.filename || entry.links?.enclosure?.title || '',
        localFile: fileAttachment(entry),
      }));
    },
    async readPdf(selection) {
      const { itemKey: parent, attachmentKey, serverId, libraryId: selectedLibrary } = selection;
      const itemPath = '/' + itemKey(parent);
      const attachmentPath = '/' + itemKey(attachmentKey);
      const { data: item } = await get(itemPath, serverId);
      if (!regularItem(item) || item.key !== parent || libraryId(item) !== selectedLibrary) throw changed();
      async function selectedAttachment() {
        const { data } = await get(attachmentPath, serverId);
        if (!pdfAttachment(data, parent) || data.key !== attachmentKey || libraryId(data) !== selectedLibrary) throw changed();
        if (!fileAttachment(data)) throw unavailable();
        return data;
      }
      const attachment = await selectedAttachment();
      const pdf = await readLocalPdf(await get(attachmentPath + '/file', serverId, { file: true }));
      if ((await selectedAttachment()).version !== attachment.version) throw changed();
      return { ...pdf, title: item.data.title?.slice(0, 255), zoteroSource: selection };
    },
  };
}

function noteRecord(entry, selection, key) {
  const { data, version } = entry ?? {};
  if (entry?.key !== key || entry.library?.type !== 'user' || libraryId(entry) !== selection.libraryId ||
    data?.itemType !== 'note' || typeof data.note !== 'string' || !Number.isSafeInteger(version) || version < 1) throw badResponse();
  return { key, version, html: data.note, parentItem: data.parentItem || null, deleted: Boolean(data.deleted) };
}

export function zoteroSelection(input) {
  const { itemKey: parent, attachmentKey, libraryId, serverId } = input ?? {};
  if (!Number.isSafeInteger(libraryId) || libraryId < 0 ||
    (serverId !== null && (typeof serverId !== 'string' || !/^[a-z0-9]{1,64}$/i.test(serverId)))) {
    throw new AppError('无效的 Zotero 个人库。');
  }
  return { serverId, libraryId, itemKey: itemKey(parent), ...(attachmentKey !== undefined && { attachmentKey: itemKey(attachmentKey) }) };
}
