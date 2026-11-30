import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createApp } from '../server/http.js';
import { AppError } from '../server/errors.js';
import { locateHighlight } from '../server/highlight-anchor.js';
import { openLibrary } from '../server/library.js';
import { arxivLink, githubLink } from '../server/import.js';
import { legacySoftmaxDemo } from '../src/legacy-softmax.js';
import { groupMethodRecords } from '../src/method-groups.js';

// Build a minimal text PDF (or a page containing only a graphic) without committing fixtures.
function pdf(title, text) {
  const stream = text ? 'BT /F1 8 Tf 18 TL 40 700 Td ' + text.split('\n').map(line => `(${line}) Tj`).join(' T* ') + ' ET'
    : '80 80 250 250 re S';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Title (${title}) >>`,
  ];
  let value = '%PDF-1.4\n';
  const offsets = objects.map((item, index) => {
    const offset = value.length;
    value += `${index + 1} 0 obj\n${item}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = value.length;
  value += `xref\n0 7\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value);
}

test('Zotero personal-library imports persist exact PDF provenance and reuse versions', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-zotero-test-'));
  const path = join(directory, '测试 #100%.pdf');
  const latestPath = join(directory, 'Latest.pdf');
  const excerpt = 'The fixture has enough readable text to exercise the same PDF extraction and reading pipeline used by direct uploads.';
  const originalPdf = pdf('Earlier draft', 'arXiv:2412.12345v1\n' + excerpt);
  const latestPdf = pdf('Later draft', 'arXiv:2412.12345v2\n' + excerpt);
  await Promise.all([writeFile(path, originalPdf), writeFile(latestPath, latestPdf)]);
  const libraryId = 42;
  let serverId = 'ZoteroFixture';
  let connection = 'ready';
  const entry = (key, data, library = { type: 'user', id: libraryId }) => ({ key, version: 7, library, data });
  const item = entry('PAPER001', { itemType: 'journalArticle', title: 'Zotero title' });
  const other = entry('PAPER002', { itemType: 'journalArticle', title: 'Another Zotero entry' });
  const attachment = (key, parent, data = {}) => entry(key, {
    itemType: 'attachment', parentItem: parent, title: key, contentType: 'application/pdf', linkMode: 'imported_file', ...data,
  });
  const earlier = attachment('FILE0001', item.key, { filename: 'Earlier.pdf' });
  const latest = attachment('FILE0002', item.key, { linkMode: 'linked_file' });
  const missing = attachment('FILE0003', item.key);
  const otherCopy = attachment('FILE0004', other.key, { filename: 'Copy.pdf' });
  const link = attachment('FILE0005', item.key, { linkMode: 'linked_url' });
  const html = attachment('FILE0006', item.key, { contentType: 'text/html' });
  const external = attachment('FILE0007', item.key);
  let movingAttachment = false;
  const files = {
    [earlier.key]: pathToFileURL(path).href, [latest.key]: pathToFileURL(latestPath).href,
    [missing.key]: pathToFileURL(join(directory, 'missing.pdf')).href, [otherCopy.key]: pathToFileURL(path).href,
    [external.key]: 'https://example.invalid/untrusted.pdf',
  };
  const entries = [item, other, earlier, latest, missing, otherCopy, link, html, external];
  const upstreamRequests = [];
  const zotero = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    upstreamRequests.push({ method: req.method, path: url.pathname, headers: req.headers });
    if (connection === 'disabled') { res.writeHead(403).end(); return; }
    res.setHeader('Zotero-Server-ID', serverId);
    const [key, child] = url.pathname.slice('/api/users/0/items/'.length).split('/');
    const respond = value => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (key === 'top') {
      const firstPage = url.searchParams.get('start') === '0';
      res.setHeader('Total-Results', '3');
      return respond(firstPage ? [item, entry('GROUP001', item.data, { type: 'group', id: 6 })] : [other]);
    }
    if (child === 'children') return respond([earlier, latest, missing, otherCopy, link, html, external]);
    if (child === 'file' && files[key]) {
      if (key === latest.key && movingAttachment) latest.data.parentItem = other.key;
      return res.writeHead(302, { Location: files[key] }).end();
    }
    const record = entries.find(value => value.key === key);
    if (record) return respond(record);
    res.writeHead(404).end();
  });
  await new Promise(resolve => zotero.listen(0, '127.0.0.1', resolve));
  let app;
  t.after(async () => {
    await app?.close();
    await new Promise(resolve => zotero.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const zoteroFetch = (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'http://127.0.0.1:23119');
    if (connection === 'offline') return Promise.reject(new Error('offline'));
    url.port = String(zotero.address().port);
    return fetch(url, options);
  };
  async function start() {
    app = await createApp({ directory: join(directory, 'library'), zoteroFetch });
    return (await (await fetch(app.url + '/api/session')).json()).token;
  }
  let token = await start();
  const call = (route, options = {}) => fetch(app.url + '/api/' + route, {
    ...options, headers: { 'X-PaperMaster-Session': token, ...options.headers },
  });
  async function importAttachment(attachmentKey, itemKey = item.key, expectedServer = serverId) {
    return call('zotero/import', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId: expectedServer, libraryId, itemKey, attachmentKey }) });
  }
  async function result(response, status) {
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }

  assert.equal((await fetch(app.url + '/api/zotero/items')).status, 403);
  const firstPage = await result(await call('zotero/items?q=title'), 200);
  assert.deepEqual(firstPage.items.map(({ key }) => key), [item.key]);
  assert.equal(firstPage.serverId, serverId);
  const nextPage = await result(await call('zotero/items?start=' + firstPage.nextStart), 200);
  assert.deepEqual(nextPage.items.map(({ key }) => key), [other.key]);
  const children = await result(await call(`zotero/items/${item.key}/attachments?serverId=${serverId}&libraryId=${libraryId}`), 200);
  assert.deepEqual(children.map(({ key }) => key), [earlier.key, latest.key, missing.key, link.key, external.key]);
  assert.equal(children.find(value => value.key === link.key).localFile, false);

  const manual = await result(await call('papers?name=Earlier.pdf', {
    method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: originalPdf,
  }), 201);
  for (const invalid of [missing, link, external]) {
    assert.equal((await result(await importAttachment(invalid.key), 422)).code, 'zotero_file_unavailable');
  }
  assert.equal((await result(await importAttachment(otherCopy.key), 409)).code, 'zotero_selection_changed');
  assert.equal((await result(await importAttachment(earlier.key, item.key, 'OldInstance'), 409)).code, 'zotero_selection_changed');
  movingAttachment = true;
  assert.equal((await result(await importAttachment(latest.key), 409)).code, 'zotero_selection_changed');
  movingAttachment = false;
  latest.data.parentItem = item.key;
  assert.deepEqual((await result(await call('library'), 200)).papers, [manual]);

  const concurrent = await Promise.all([importAttachment(latest.key), importAttachment(latest.key)]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 201]);
  const latestResults = await Promise.all(concurrent.map(response => response.json()));
  const currentVersion = latestResults[0].versionId;
  assert.equal(latestResults[1].versionId, currentVersion);
  assert.equal(latestResults[0].paper.title, manual.title);
  const original = await result(await importAttachment(earlier.key), 200);
  assert.equal(original.reused, true);
  assert.equal(original.paper.id, manual.id);
  assert.equal(original.versionId, manual.versionId);
  assert.equal(original.paper.versionId, currentVersion);
  assert.deepEqual(Buffer.from(await (await call(`papers/${manual.id}/pdf/${original.versionId}`)).arrayBuffer()), originalPdf);

  await result(await importAttachment(earlier.key), 200);
  await result(await importAttachment(otherCopy.key, other.key), 200);
  serverId = 'NewInstance';
  await result(await importAttachment(earlier.key), 200);
  await app.close();
  app = null;
  token = await start();
  const { papers } = await result(await call('library'), 200);
  assert.equal(papers.length, 1);
  assert.equal(papers[0].versions.length, 2);
  const first = papers[0].versions.find(value => value.id === original.versionId);
  const second = papers[0].versions.find(value => value.id === currentVersion);
  assert.equal(first.hash, createHash('sha256').update(originalPdf).digest('hex'));
  assert.deepEqual(first.zoteroSources, [
    { serverId: 'ZoteroFixture', libraryId, itemKey: item.key, attachmentKey: earlier.key },
    { serverId: 'ZoteroFixture', libraryId, itemKey: other.key, attachmentKey: otherCopy.key },
    { serverId: 'NewInstance', libraryId, itemKey: item.key, attachmentKey: earlier.key },
  ]);
  assert.deepEqual(second.zoteroSources, [
    { serverId: 'ZoteroFixture', libraryId, itemKey: item.key, attachmentKey: latest.key },
  ]);
  // If Zotero replaces the contents behind a previously imported key, bind those bytes separately.
  await writeFile(path, latestPdf);
  const replaced = await result(await importAttachment(earlier.key), 200);
  assert.equal(replaced.versionId, currentVersion);
  assert.deepEqual(replaced.paper.versions.find(value => value.id === first.id).zoteroSources, first.zoteroSources);
  assert.equal(replaced.paper.versions.find(value => value.id === second.id).zoteroSources.at(-1).attachmentKey, earlier.key);
  connection = 'disabled';
  assert.equal((await result(await call('zotero/items'), 503)).code, 'zotero_disabled');
  connection = 'offline';
  assert.equal((await result(await call('zotero/items'), 503)).code, 'zotero_offline');
  assert.ok(upstreamRequests.every(({ method, path, headers }) =>
    method === 'GET' && path.startsWith('/api/users/0/items/') && headers['zotero-api-version'] === '3'));
});

test('Zotero note return previews, writes, recovers, and reconfirms through the local API', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-zotero-note-'));
  const filename = join(directory, 'fixture.pdf');
  const bytes = pdf('Zotero note fixture', 'arXiv:2412.12345v1\n' +
    'This fixture has enough readable text to test page evidence and Zotero note return through the local PaperMaster HTTP app.');
  await writeFile(filename, bytes);
  const source = { serverId: 'ZoteroFixture', libraryId: 42, itemKey: 'PAPER001', attachmentKey: 'FILE0001' };
  const library = { type: 'user', id: source.libraryId };
  const parent = { key: source.itemKey, version: 1, library, data: { itemType: 'journalArticle', title: 'The Zotero parent' } };
  const attachment = { key: source.attachmentKey, version: 2, library,
    data: { itemType: 'attachment', contentType: 'application/pdf', linkMode: 'linked_file', parentItem: parent.key } };
  const notes = new Map();
  const authorization = 'testkey'.padEnd(32, 'x');
  let authorizations = 0;
  let permitted = false;
  let deny = false;
  let remember = false;
  let changedDuringAuth;
  let changedOnWrite;
  let lostResponse = false;
  let libraryVersion = 2;
  let serverId = source.serverId;
  const writes = [];
  const zoteroFetch = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'http://127.0.0.1:23119');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers['Zotero-API-Version'], '3');
    assert.equal(options.headers['Zotero-Server-ID'], source.serverId);
    const headers = { 'Zotero-Server-ID': serverId };
    const json = (value, status = 200) => Response.json(value, { status, headers });
    if (serverId !== source.serverId) return json({}, 412);
    const root = '/api/users/0/items';
    if (options.method === 'GET') {
      assert.equal(options.headers['Zotero-API-Key'], undefined);
      if (url.pathname === root && url.searchParams.get('itemKey') === parent.key) {
        headers['Last-Modified-Version'] = String(libraryVersion);
        return json(parent.data.deleted ? [] : [parent]);
      }
      if (url.pathname === root + '/' + parent.key) return json(parent);
      if (url.pathname === root + '/' + attachment.key) return json(attachment);
      if (url.pathname.endsWith('/file')) return new Response(null, {
        status: 302, headers: { ...headers, Location: pathToFileURL(filename).href },
      });
      const entry = notes.get(url.pathname.split('/').at(-1));
      return entry ? json(entry) : json({}, 404);
    }
    assert.equal(options.method, 'POST');
    if (url.pathname === '/api/local/authorize') {
      authorizations++;
      assert.deepEqual(JSON.parse(options.body), { appName: 'PaperMaster' });
      if (deny) return json({ denied: true }, 403);
      await changedDuringAuth?.();
      permitted = true;
      return json({ key: authorization, remember });
    }
    assert.equal(url.pathname, root);
    assert.equal(options.headers['Zotero-API-Key'], authorization);
    if (!permitted) return json({}, 401);
    if (!remember) permitted = false;
    const [submitted] = JSON.parse(options.body);
    writes.push(submitted);
    await changedOnWrite?.(submitted.key);
    if (Number(options.headers['If-Unmodified-Since-Version']) !== libraryVersion) return json({}, 412);
    const current = notes.get(submitted.key);
    if (submitted.version !== (current?.version ?? 0)) return json({ failed: { 0: { code: 412 } } });
    if (current) assert.deepEqual(Object.keys(submitted).sort(), ['key', 'note', 'version']);
    else {
      assert.match(submitted.key, /^[23456789A-NP-Z]{8}$/);
      assert.equal(submitted.parentItem, parent.key);
      assert.equal(submitted.itemType, 'note');
    }
    const saved = { key: submitted.key, library, version: ++libraryVersion,
      data: { ...current?.data, itemType: 'note', parentItem: parent.key, note: `<div data-schema-version="9">${submitted.note}</div>` } };
    notes.set(saved.key, saved);
    if (lostResponse) throw new Error('Response lost after save');
    return json({ successful: { 0: saved }, unchanged: {}, failed: {} });
  };
  let app;
  let session;
  async function start() {
    app = await createApp({ directory: join(directory, 'library'), zoteroFetch });
    session = (await (await fetch(app.url + '/api/session')).json()).token;
  }
  t.after(async () => {
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  await start();
  async function call(path, method = 'GET', input, status = 200) {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { 'X-PaperMaster-Session': session, ...(input && { 'Content-Type': 'application/json' }) },
      body: input && JSON.stringify(input) });
    const text = await response.text();
    assert.equal(response.status, status, text);
    assert.ok(!text.includes(authorization));
    return JSON.parse(text);
  }
  const { paper, versionId } = await call('zotero/import', 'POST', source, 201);
  const notePath = `papers/${paper.id}/note`;
  const returnPath = `papers/${paper.id}/zotero-note`;
  const selection = { source, versionId };
  const preview = () => call(returnPath + '/preview', 'POST', selection);
  const confirm = (draft, status = 200) => call(returnPath + '/confirm', 'POST', { ...selection, token: draft.token }, status);
  const originalMarkdown = '# Main note\n\n' +
    `[Evidence](/?paper=${paper.id}&pdf=${versionId}&page=1)\n\n` +
    `[Out of range](/?paper=${paper.id}&pdf=${versionId}&page=2)\n\n` +
    '[Pinned evidence](https://arxiv.org/pdf/2412.12345v1#page=1)\n\n' +
    '[Different version](https://arxiv.org/pdf/2412.12345v2#page=1)\n\n' +
    '[Unverified Zotero link](zotero://open-pdf/library/items/OTHERPDF?page=1)\n\n' +
    '![Remote image](https://example.invalid/image.png)\n\n' +
    '<script>bad()</script>';
  async function edit(markdown) {
    const { revision } = await call(notePath);
    return call(notePath, 'PUT', { revision, markdown });
  }
  await edit(originalMarkdown);
  assert.equal((await confirm({}, 400)).code, 'zotero_preview_required');
  assert.equal((await call(returnPath + '/preview', 'POST', { ...selection,
    source: { ...source, attachmentKey: 'BADFILE1' } }, 409)).code, 'zotero_selection_changed');
  const first = await preview();
  assert.equal(first.operation, 'create');
  assert.equal(first.target.title, parent.data.title);
  assert.deepEqual(first.pages, [1]);
  assert.match(first.html, /<a href="zotero:\/\/open-pdf\/library\/items\/FILE0001\?page=1">Evidence<\/a>/);
  assert.match(first.html, /FILE0001\?page=1">Pinned evidence/);
  assert.match(first.html, /href="https:\/\/arxiv\.org\/pdf\/2412\.12345v2#page=1"/);
  assert.doesNotMatch(first.html, /page=2|OTHERPDF|<script|<img/);
  assert.equal(authorizations, 0);
  assert.equal(writes.length, 0);
  deny = true;
  assert.equal((await confirm(first, 403)).code, 'zotero_write_denied');
  assert.equal(writes.length, 0);
  deny = false;
  changedDuringAuth = () => writeFile(filename, Buffer.concat([bytes, Buffer.from('\n% changed')]));
  const unlinked = await confirm(first);
  assert.equal(unlinked.status, 'review');
  assert.equal(unlinked.preview.operation, 'create');
  assert.equal(unlinked.preview.pdfMatches, false);
  assert.deepEqual(unlinked.preview.pages, []);
  assert.doesNotMatch(unlinked.preview.html, /zotero:\/\//);
  assert.equal(writes.length, 0);
  changedDuringAuth = undefined;
  await writeFile(filename, bytes);

  lostResponse = true;
  assert.equal((await confirm(await preview(), 503)).code, 'zotero_offline');
  assert.equal(notes.size, 1);
  const [key] = notes.keys();
  await app.close();
  app = null;
  await start();
  lostResponse = false;
  const recovered = await preview();
  assert.equal(recovered.operation, 'unchanged');
  assert.equal((await confirm(recovered)).noteKey, key);
  assert.equal(writes.length, 1);

  await edit(originalMarkdown + '\n\nNew PaperMaster content.');
  assert.equal((await confirm(recovered)).status, 'review');
  const updated = await preview();
  assert.equal(updated.operation, 'update');
  remember = true;
  assert.equal((await confirm(updated)).noteKey, key);
  assert.equal(notes.size, 1);
  assert.equal(writes.length, 2);
  permitted = false;
  const authorizationCount = authorizations;
  const current = notes.get(key);
  function remoteEdit(html) {
    current.data.note = html;
    current.version = ++libraryVersion;
  }
  const unchanged = await preview();
  remoteEdit('<p onclick="alert(1)">Zotero edit</p><img src="https://example.invalid/a"><script>bad()</script>');
  const conflict = await confirm(unchanged);
  assert.equal(conflict.status, 'review');
  assert.equal(conflict.preview.operation, 'conflict');
  assert.equal(conflict.preview.existingHtml, '<p>Zotero edit</p>');
  assert.match(conflict.preview.html, /New PaperMaster content/);
  assert.match(current.data.note, /Zotero edit/);
  assert.equal(writes.length, 2);

  changedOnWrite = () => remoteEdit('<p>Concurrent edit at write time</p>');
  const raced = await confirm(conflict.preview);
  assert.equal(raced.status, 'review');
  assert.match(raced.preview.existingHtml, /Concurrent edit at write time/);
  assert.match(current.data.note, /Concurrent edit at write time/);
  assert.equal(authorizations, authorizationCount + 1);
  changedOnWrite = undefined;
  assert.equal((await confirm(raced.preview)).noteKey, key);
  assert.equal(authorizations, authorizationCount + 1);
  // Clear the app's remembered key so the following confirmation triggers the simulated desktop dialog.
  await app.close();
  app = null;
  await start();
  remember = false;

  await edit('Another PaperMaster revision');
  const beforeMove = await preview();
  const moved = notes.get(key);
  changedDuringAuth = () => {
    moved.data.parentItem = 'PAPER002';
    moved.version = ++libraryVersion;
  };
  const movedReview = await confirm(beforeMove);
  assert.equal(movedReview.status, 'review');
  assert.equal(movedReview.preview.operation, 'moved');
  assert.equal(movedReview.preview.target.previousParent, 'PAPER002');
  assert.equal(notes.size, 1);
  changedDuringAuth = undefined;
  const replacement = await confirm(movedReview.preview);
  assert.notEqual(replacement.noteKey, key);
  assert.equal(notes.get(key).data.parentItem, 'PAPER002');

  const beforeDelete = await preview();
  notes.delete(replacement.noteKey);
  libraryVersion++;
  const deletedReview = await confirm(beforeDelete);
  assert.equal(deletedReview.status, 'review');
  assert.equal(deletedReview.preview.operation, 'deleted');
  assert.equal(notes.size, 1);
  assert.notEqual((await confirm(deletedReview.preview)).noteKey, replacement.noteKey);
  assert.equal(notes.size, 2);

  const beforeProfileChange = await preview();
  serverId = 'OtherInstance';
  assert.equal((await confirm(beforeProfileChange, 409)).code, 'zotero_selection_changed');
  serverId = source.serverId;
  parent.data.deleted = true;
  assert.equal((await confirm(beforeProfileChange, 409)).code, 'zotero_selection_changed');
  assert.equal(notes.size, 2);
});

function fixtureStream(url, data) {
  const piece = JSON.stringify(data);
  let events;
  if (url.endsWith('/responses')) {
    events = [{ type: 'response.output_text.delta', delta: piece }, { type: 'response.completed', response: { model: 'fixture-openai' } }];
  } else if (url.endsWith('/messages')) {
    events = [{ type: 'content_block_delta', delta: { text: piece } }, { type: 'message_stop' }];
  } else if (url.includes('streamGenerateContent')) {
    events = [{ candidates: [{ content: { parts: [{ text: piece }] }, finishReason: 'STOP' }] }];
  } else {
    events = [{ model: 'fixture-compatible', choices: [{ delta: { content: piece }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] }];
  }
  return new Response(events.map(x => 'data: ' + JSON.stringify(x) + '\r\n\r\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

test('confirmed reading decisions flow from a pinned source to a matching immutable export', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-method-test-'));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  let attempt = 0;
  let repositoryGenerations = 0;
  const efforts = [];
  const quote = 'The candidate routine evaluates bounded inputs';
  const codex = {
    models: async () => [
      { id: 'full', label: 'Full', efforts: ['low', 'high'], defaultEffort: 'low', isDefault: true },
      { id: 'small', label: 'Small', efforts: ['low'], defaultEffort: 'low' },
    ],
    async generate({ model, prompt, effort }) {
      efforts.push({ model, effort });
      const content = JSON.parse(prompt.split('\n\n').at(-1));
      let output = { markdown: '阅读段落：候选流程' };
      if (prompt.startsWith('任务：PaperMaster 阅读追问')) {
        if (content.question === '第二问') assert.equal(content.history[0].question, '第一问');
        if (content.question === '候选步骤怎样实现？') {
          assert.equal(content.readingStep.title, '调用候选生成');
          assert.equal(content.position.file, 'src/core.py');
          assert.equal(content.position.from, 3);
          assert.equal(content.position.to, 4);
          assert.equal(content.code[0].lines[4], '    return [x]');
          assert.match(content.code.find(file => file.name === 'src/infer.py').lines[2], /return generate/);
        }
        output = { answer: '解释：使用有界输入。\n\n第二段：不要加入笔记。',
          evidence: [{ kind: 'paper', page: 1, quote }, { kind: 'paper', page: 2, quote }] };
      } else if (prompt.startsWith('任务：PaperMaster 仓库精读')) {
        assert.equal(content.commit, 'a'.repeat(40));
        output = { paths: [{ kind: 'inference', sample: '点 P', steps: [
          { file: 'src/infer.py', line: 1, symbol: 'infer', callLine: 2, operation: '调用 generate' },
          { file: 'src/infer.py', line: 4, symbol: 'generate', output: '候选集合' },
          { file: 'src/infer.py', line: 99, symbol: 'invented' },
        ] }, { kind: 'training', steps: [{ file: 'README.md', line: 1, symbol: 'train' }] }], clues: 'README 提到训练' };
      } else if (prompt.startsWith('任务：PaperMaster 主题方法表提炼')) {
        const saved = Object.keys(content.savedCode)[0];
        output = { rows: [{
          relevance: { kind: 'direct', reason: '用几何候选生成限定几何推理的搜索范围', evidence: [{ kind: 'paper', page: 1, quote }] },
          metaMethod: {
            structuralProblem: { text: '几何搜索范围需要先被限定', state: 'known' },
            mechanism: { text: '先生成有界候选再筛选', state: 'known' },
            conditions: { text: '输入有界且候选可以被核验', state: 'known' },
          },
          practice: { text: '几何例子中的有界候选生成', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
          experiment: {
            metric: { text: '分数', state: 'known' },
            comparison: { text: 'Method A 对照 Method B', state: 'known' },
            data: { text: 'Table 1 主实验', state: 'known' },
            result: { text: 'Method A 得 21 分', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
            outcome: 'effective',
          },
          fields: {
            name: { text: '有界候选生成', state: 'known' },
            problem: { text: '如何找出候选', state: 'known' },
            pipeline: { text: '点 → 生成 → 候选', state: 'known', evidence: saved ?
              [{ kind: 'saved', id: saved }] : [{ kind: 'paper', page: 1, quote }] },
            conditions: { text: '模型提议条件', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
            domain: { text: '几何推理', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
          },
          idea: '迁移到新任务',
        }, { relevance: { kind: 'background', reason: '通用训练背景' },
          fields: { name: { text: '通用日志格式', state: 'known' } } },
        { relevance: { kind: 'direct', reason: '关于训练运行', evidence: [{ kind: 'paper', page: 1, quote }] },
          fields: { name: { text: '通用设备管理', state: 'known' } } }] };
      } else if (prompt.startsWith('任务：PaperMaster 主题相关性复核')) {
        output = { decisions: content.items.map(item => ({ id: item.id, direct: item.name === '有界候选生成' &&
          content.topic.scope !== '只看蛋白质结构预测' })) };
      } else if (prompt.startsWith('任务：PaperMaster 仓库工程精读')) {
        repositoryGenerations += 1;
        assert.equal(content.repository.commit, 'a'.repeat(40));
        assert.ok(content.repository.files.some(file => file.name === 'src/infer.py'));
        output = { sample: '教学样本：点 P', sections: Object.fromEntries(['repoArchitecture', 'repoData', 'repoEngineering'].map(key => [key, {
          markdown: '从仓库源码核查工程实现', reuse: '保留输入点与生成的候选', evidence: [{ kind: 'code', file: 'src/infer.py', from: 2, quote: 'return generate(x)' }],
          steps: [{ title: '调用候选生成', why: '接入核心实现', input: '点', operation: '调用 generate', output: '候选',
            concept: '有界候选过程', mapping: '输入点由 infer 传给 generate',
            quiz: { question: '输出什么？', alternatives: ['原始句子', '空值'], explanation: 'generate 返回候选' },
            evidence: [{ kind: 'paper', page: 1, quote }, { kind: 'code', file: 'src/infer.py', from: 2, quote: 'return generate(x)', role: 'call', purpose: 'Call generator' },
              { kind: 'code', file: 'src/core.py', from: 3, to: 4, quote: 'def generate(x):', role: 'implementation', purpose: 'Generate candidates' }] },
          { title: '虚构步骤', operation: '未知过程', evidence: [{ kind: 'code', file: 'src/infer.py', from: 99, quote: 'missing()' }] }],
        }])) };
      } else if (/组件：graph(?:Detail)? ·/.test(prompt)) {
        const node = { why: '说明作用', input: '一个点', operation: '生成候选', output: '候选集合' };
        output = { title: '论文架构', intro: '论文方法', focus: 'in', nodes: [
          { ...node, id: 'in', title: '输入', stage: 0, code: { file: 'src/infer.py', symbol: 'infer' } },
          { ...node, id: 'out', title: '输出', stage: 1 },
        ], edges: [{ from: 'in', to: 'out', label: '候选' }] };
      } else if (/组件：formula2? ·/.test(prompt)) {
        const multiplier = prompt.includes('组件：formula2') ? 3 : 2;
        output = { title: '公式演算', latex: 'y=' + multiplier + 'x', objective: '理解输入输出', explanation: '按比例计算',
          prediction: '将输入翻倍', module: 'in', inputs: [{ id: 'x', label: '横坐标', min: -2, max: 2, value: 1, step: 0.1 }],
          steps: [{ id: 'y', label: '输出', expr: ['mul', 'x', multiplier] }], outputs: ['y'], curve: { input: 'x', output: 'y' } };
      } else if (/组件：(main|ablation) ·/.test(prompt)) {
        const labels = prompt.includes('组件：ablation') ? ['Full setup', 'Without filter'] : ['Method A', 'Method B'];
        output = { title: '实验对照', claim: '解释实验趋势', limitation: '仅限给定样本',
          columns: [{ id: 'score', label: '分数' }], rows: labels.map((method, index) => ({
            line: Number(content.layout.split('\n').find(line => line.includes(method)).split(':')[0]),
            method, dataset: '样例', values: [index ? 42 : 21],
          })) };
      } else if (prompt.includes('当前阅读方式：关联仓库精读')) {
        assert.ok(content.implementation?.length, '论文正文生成前要有工程证据');
        output = { markdown: ['论文步骤如何落到仓库实现。', ...(content.figures || []).map(item => item.marker)].join('\n\n') };
      } else if (prompt.includes('当前小节：机制、公式与样本') || prompt.includes('当前小节：方法与关键公式')) {
        if (!attempt++) {
          const error = new Error('fixture interruption');
          error.code = 'fixture_failure';
          throw error;
        }
      }
      return { text: JSON.stringify(output), model, ...(!effort && { effectiveEffort: 'low' }) };
    },
  };
  async function start() {
    app = await createApp({ directory, codex });
    return (await (await fetch(app.url + '/api/session')).json()).token;
  }
  let token = await start();
  async function call(path, input, status = 200, method = input === undefined ? 'GET' : 'POST') {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { 'X-PaperMaster-Session': token, ...(input !== undefined && { 'content-type': 'application/json' }) },
      ...(input !== undefined && { body: JSON.stringify(input) }) });
    const result = response.headers.get('content-type').includes('json') ? await response.json() : await response.text();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
    return result;
  }
  async function poll(id) {
    for (let index = 0; index < 80; index += 1) {
      const job = await call('jobs/' + id);
      if (!['queued', 'running'].includes(job.status)) return job;
      await delay(25);
    }
    throw new Error('Job did not finish');
  }
  const uploaded = await fetch(app.url + '/api/papers?name=v1.pdf', { method: 'POST',
    headers: { 'X-PaperMaster-Session': token, 'content-type': 'application/pdf' },
    body: pdf('Candidates', [quote + ' for an example geometry method.',
      'The paper specifies required parameters and explains how to generate the candidate set.',
      'Table 1: Main experiment results', 'Method A 21', 'Method B 42',
      'Table 2: Ablation experiment results', 'Full setup 21', 'Without filter 42',
    ].join('\n')) });
  assert.equal(uploaded.status, 201);
  const paper = await uploaded.json();
  const version1 = paper.versions[0];
  const version2 = { ...version1, id: randomUUID(), name: 'v2.pdf' };
  const repo = { id: randomUUID(), url: 'https://github.com/example/paper', commit: 'a'.repeat(40), files: ['README.md', 'src/infer.py'],
    inventoryVersion: 2, sourceIndex: [] };
  const library = await openLibrary(directory);
  try {
    library.put('papers', { ...paper, versionId: version2.id, versions: [version1, version2], repos: [repo] });
    await writeFile(library.path(paper.id, version2.id + '.json'), JSON.stringify([quote + ' in the revised version.']));
    await writeFile(library.path(paper.id, repo.id + '.repo.json'), JSON.stringify([
      { name: 'README.md', content: 'def train(): example' },
      { name: 'src/core.py', content: '# generator\n\ndef generate(x):\n    return [x]\n# end' },
      { name: 'src/infer.py', content: 'def infer(x):\n    return generate(x)\n\ndef generate(x):\n    return [x]' },
    ]));
  } finally { library.close(); }

  const full = await call('connections', { provider: 'codex', model: 'full', effort: 'high' }, 201);
  const small = await call('connections', { provider: 'codex', model: 'small' }, 201);
  const refs = [{ id: paper.id, versionId: version1.id }];
  const created = await call('jobs', { mode: 'deep', papers: refs, connectionId: full.id, repoId: repo.id }, 202);
  const interrupted = await poll(created.id);
  assert.equal(interrupted.status, 'failed');
  assert.equal(interrupted.sections[0].effort, 'high');
  const jobPath = 'jobs/' + created.id;
  const blocked = await call(jobPath + '/resume', { connectionId: small.id }, 422);
  assert.equal(blocked.code, 'unsupported_effort');
  await call(jobPath + '/resume', { connectionId: small.id, effort: 'default' }, 202);
  const completed = await poll(created.id);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.sections[0].effort, 'high');
  assert.equal(completed.sections[1].effort, 'default');
  assert.equal(completed.sections[1].effectiveEffort, 'low');
  assert.ok(efforts.some(item => item.model === 'full' && item.effort === 'high'));

  const threadId = randomUUID();
  const first = await call(jobPath + '/followups', { threadId, turnId: randomUUID(), question: '第一问',
    connectionId: full.id, effort: 'low', position: { section: 'overview', text: '候选流程' } });
  assert.equal(first.turns[0].effort, 'low');
  assert.equal(first.turns[0].evidence.length, 1);
  assert.equal(first.turns[0].evidence[0].versionId, version1.id);
  await call(jobPath + '/followups', { threadId, turnId: randomUUID(), question: '第二问', connectionId: full.id });
  const save = { turnId: first.turns[0].id, text: '解释：使用有界输入。', observation: '迁移到新任务', kind: 'idea', saveId: randomUUID() };
  const note = await call(jobPath + '/followup-note/' + threadId, save);
  assert.match(note.markdown, /提问位置 · 论文速览/);
  assert.match(note.markdown, /迁移到新任务/);
  assert.doesNotMatch(note.markdown, /不要加入笔记/);
  assert.equal((await call(jobPath + '/followup-note/' + threadId, save)).revision, note.revision);

  const trace = await call(jobPath + '/repo-trace', { focus: '候选生成', connectionId: full.id, repoId: repo.id });
  assert.equal(trace.paths.length, 1);
  assert.deepEqual(trace.paths[0].steps.map(step => step.symbol), ['infer', 'generate']);
  assert.equal(trace.paths[0].partial, true);
  assert.match(trace.paths[0].steps[0].call.url, /#L2$/);
  await call(jobPath + '/repo-note/' + trace.id, { pathIndex: 0, stepIndex: 0 });

  const table = await call('method-tables', { title: '几何推理' }, 201);
  const root = 'method-tables/' + table.id;
  const preview = papers => call(root + '/candidates', { connectionId: full.id, papers });
  let draft = await preview(refs);
  assert.deepEqual(draft.rows.map(candidate => candidate.fields.name.text), ['有界候选生成'], '通用背景方法不能进入主题候选');
  const firstCandidate = draft.rows[0];
  assert.equal(firstCandidate.fields.pipeline.evidence[0].kind, 'code');
  assert.equal(firstCandidate.idea, '迁移到新任务');
  assert.equal(firstCandidate.topicEvidence[0].quote, quote);
  assert.equal(firstCandidate.fields.domain.text, '几何推理');
  assert.equal(firstCandidate.fields.domain.evidence[0].versionId, firstCandidate.paper.versionId);
  assert.deepEqual((await call(root)).rows, [], 'review alone leaves the table empty');
  const one = await call(root + '/apply', { token: draft.token, items: [{
    id: firstCandidate.id, idea: '读者设想：在新输入上验证',
    fields: {
      name: { text: '有界候选（读者改名）' },
      pipeline: { text: '适用于任意未验证的输入', state: 'known', keepEvidence: true },
      mechanism: { text: '读者改写的机制' },
    },
  }] });
  const row = one.rows[0];
  assert.equal(row.fields.name.state, 'pending');
  assert.equal(row.idea, '读者设想：在新输入上验证');
  assert.equal(row.fields.pipeline.state, 'pending');
  assert.deepEqual(row.fields.pipeline.evidence, []);
  assert.deepEqual(row.fields.pipeline.original, { ...firstCandidate.fields.pipeline, paper: firstCandidate.paper });
  assert.equal(row.fields.mechanism.state, 'pending');
  assert.equal(row.fields.mechanism.original.text, firstCandidate.metaMethod.mechanism.text);
  assert.deepEqual(row.fields.problem, firstCandidate.fields.problem);
  assert.equal(row.metaMethod.mechanism.text, '先生成有界候选再筛选');
  assert.equal(row.practice.text, '几何例子中的有界候选生成');
  assert.equal(row.experiment.outcome, 'effective');
  assert.equal(row.topicReason, undefined);
  const edited = await call(root + '/rows/' + row.id, { revision: one.revision,
    fields: { conditions: { text: '手工确认条件', state: 'known' } } }, 200, 'PATCH');
  const delivery = { revision: edited.revision, items: [{ id: row.id, includeIdea: false }] };
  const preflight = await call(root + '/delivery-preview', delivery);
  const { snapshotId, receipt } = preflight;
  assert.equal(preflight.rows[0].idea, undefined);
  assert.deepEqual(await call(root + '/deliveries'), [], 'review alone creates no snapshot');
  await call(root + '/deliveries', { ...delivery, snapshotId, receipt }, 400);
  await call(root + '/deliveries', { ...delivery, snapshotId, confirmed: true }, 409);
  await call(root + '/deliveries', { ...delivery, items: [{ id: row.id, includeIdea: true }],
    snapshotId, receipt, confirmed: true }, 409);
  const confirmed = await call(root + '/deliveries', { ...delivery, snapshotId, receipt, confirmed: true }, 201);
  assert.equal(confirmed.rows.length, 1);
  assert.deepEqual(confirmed.rows, preflight.rows);
  assert.equal(confirmed.rows[0].idea, undefined);
  const withIdea = { ...delivery, items: [{ id: row.id, includeIdea: true }] };
  const ideaPreview = await call(root + '/delivery-preview', withIdea);
  const ideaSnapshot = await call(root + '/deliveries', { ...withIdea,
    snapshotId: ideaPreview.snapshotId, receipt: ideaPreview.receipt, confirmed: true }, 201);
  const stalePreview = await call(root + '/delivery-preview', withIdea);

  draft = await preview([...refs, { id: paper.id, versionId: version2.id }]);
  const [v1, v2] = draft.rows;
  assert.equal(v1.matchId, row.id);
  assert.equal(v2.relatedId, row.id);
  assert.equal(v2.idea, '');
  const after = await call(root + '/apply', { token: draft.token, items: [
    { id: v1.id, targetId: row.id, idea: '读者后来修改了设想', fields: {
      pipeline: 'adopt', problem: { text: '由建议改写的问题', fromSuggestion: true },
    } }, { id: v2.id, relatedId: row.id, carry: ['conditions'] },
  ] });
  assert.equal(after.rows.length, 2);
  assert.equal(after.rows[0].fields.conditions.text, '手工确认条件');
  assert.deepEqual(after.rows[0].fields.pipeline, v1.fields.pipeline);
  assert.equal(after.rows[0].fields.problem.state, 'pending');
  assert.equal(after.rows[0].fields.problem.original.text, v1.fields.problem.text);
  assert.deepEqual(after.rows[0].experiment, row.experiment);
  assert.equal(after.rows[1].fields.conditions.state, 'pending');
  assert.deepEqual(after.rows[1].fields.conditions.evidence, []);
  assert.equal(after.rows[1].fields.conditions.carriedFrom.paper.versionId, row.paper.versionId);
  assert.equal(after.rows[1].fields.conditions.original.paper.versionId, v2.paper.versionId);
  await call(root + '/deliveries', { ...withIdea, snapshotId: stalePreview.snapshotId,
    receipt: stalePreview.receipt, confirmed: true }, 409);
  assert.deepEqual(await call(root + '/deliveries', { ...delivery, snapshotId, receipt, confirmed: true }, 201), confirmed);
  await call(root + '/rows/' + row.id, { revision: after.revision,
    fields: { conditions: { text: '编辑后的条件', state: 'known' } } }, 200, 'PATCH');

  await app.close();
  app = undefined;
  token = await start();
  const stored = await call(jobPath + '/followups');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, threadId);
  assert.deepEqual(stored[0].turns.map(turn => turn.question), ['第一问', '第二问']);
  assert.match(stored[0].turns[0].answer, /解释：使用有界输入/);
  await call(jobPath + '/followups/' + threadId, undefined, 200, 'DELETE');
  assert.deepEqual(await call(jobPath + '/followups'), []);
  await app.close();
  app = undefined;
  token = await start();
  assert.deepEqual(await call(jobPath + '/followups'), [], '删除后刷新不再列出这段追问');
  const kept = await call('papers/' + paper.id + '/note');
  assert.match(kept.markdown, /解释：使用有界输入/);
  assert.doesNotMatch(kept.markdown, /不要加入笔记/);
  const repoReading = await call('jobs', { mode: 'repo', papers: refs, connectionId: full.id, repoId: repo.id }, 202);
  const combined = await poll(repoReading.id);
  assert.equal(combined.status, 'completed');
  assert.ok(combined.sections.some(section => section.key === 'mechanism'));
  for (const [chapter, figure] of [['overview', 'repoArchitecture'], ['mechanism', 'repoData'], ['evidence', 'repoEngineering']]) {
    const section = combined.sections.find(item => item.key === chapter);
    assert.equal(section.repository.key, figure);
    assert.equal(section.repository.evidence[0].commit, repo.commit);
    assert.deepEqual(section.repository.graph.nodes.map(node => node.title), ['调用候选生成']);
    assert.equal(section.repository.graph.sample, '教学样本：点 P');
    assert.equal(section.repository.graph.nodes[0].concept, '有界候选过程');
    assert.match(section.repository.graph.nodes[0].snippet, /return generate/);
    assert.equal(section.repository.graph.nodes[0].quiz.question, '输出什么？');
    assert.match(section.markdown, new RegExp('FIGURE:' + figure));
  }
  assert.equal(combined.sections.length, 6);
  assert.deepEqual(Object.keys(combined.interaction.components), ['graph', 'graphDetail', 'formula', 'formula2', 'main', 'ablation']);
  assert.equal(combined.interaction.components.graph.data.nodes[0].code.line, 1);
  for (const key of ['formula', 'formula2', 'main', 'ablation']) {
    assert.equal(combined.interaction.components[key].status, 'ready', combined.interaction.components[key].error);
  }
  assert.equal(repositoryGenerations, 1, '各章复用同一批仓库材料');
  const repoNote = await call('jobs/' + repoReading.id + '/note');
  assert.match(repoNote.markdown, /本章证据/);
  assert.ok(repoNote.markdown.includes(repo.url + '/blob/' + repo.commit + '/src/infer.py#L1>'));
  assert.ok(repoNote.markdown.includes('Main experiment results](</?paper=' + paper.id + '&pdf=' + version1.id + '&page=1>)'));
  assert.match(repoNote.markdown, /可复用做法 · 保留输入点与生成的候选/);
  const stepThread = await call('jobs/' + repoReading.id + '/followups', {
    threadId: randomUUID(), turnId: randomUUID(), question: '候选步骤怎样实现？',
    position: { section: 'mechanism', repositoryStep: 'step0', file: 'src/core.py', from: 3, to: 4, text: '调用候选生成' },
  });
  assert.equal(stepThread.origin.repositoryStep, 'step0');
  assert.equal(stepThread.origin.repoId, repo.id);
  assert.equal(stepThread.origin.page, 1);
  await call('jobs/' + repoReading.id + '/followups', {
    threadId: randomUUID(), turnId: randomUUID(), question: 'Explain the selected lines',
    position: { section: 'mechanism', repositoryStep: 'step0', file: 'src/core.py', from: 10, to: 12 },
  }, 409);
  const unrelated = await call(root + '/candidates', { connectionId: full.id, papers: refs, topicScope: '只看蛋白质结构预测' });
  assert.deepEqual(unrelated.rows, []);
  const jsonExport = await call(root + '/download/' + snapshotId);
  const markdown = await call(root + '/download/' + snapshotId + '?format=markdown');
  assert.deepEqual(await call(root + '/download/' + ideaSnapshot.id), ideaSnapshot);
  assert.equal(ideaSnapshot.rows[0].idea, '读者设想：在新输入上验证');
  assert.deepEqual(jsonExport, confirmed);
  assert.equal(jsonExport.rows[0].practice.text, '几何例子中的有界候选生成');
  assert.equal(jsonExport.rows[0].metaMethod.mechanism.text, '先生成有界候选再筛选');
  assert.equal(jsonExport.rows[0].metaMethod.conditions.text, '输入有界且候选可以被核验');
  assert.equal(jsonExport.rows[0].experiment.result.text, 'Method A 得 21 分');
  assert.equal(jsonExport.rows[0].experiment.result.evidence[0].page, 1);
  assert.equal(jsonExport.rows[0].experiment.outcome, 'effective');
  assert.equal(jsonExport.targetTask, undefined);
  assert.equal(jsonExport.prediction, undefined);
  assert.match(markdown, /手工确认条件/);
  assert.match(markdown, /src\/infer\.py/);
  assert.match(markdown, /几何例子中的有界候选生成/);
  assert.match(markdown, /先生成有界候选再筛选/);
  assert.match(markdown, /输入有界且候选可以被核验/);
  assert.match(markdown, /Method A 得 21 分/);
  assert.match(markdown, /供下游评估迁移/);
  assert.match(markdown, new RegExp(snapshotId));
  assert.match(markdown, /适用于任意未验证的输入|原始主张/);
  assert.doesNotMatch(markdown, /编辑后的条件|迁移到新任务|读者设想：在新输入上验证/);
});

test('local library, four API protocols, reading, retries, exercise recovery and backup', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-test-'));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  const credentials = new Map();
  const vault = { async set(id, key) { credentials.set(id, key); }, async get(id) { return credentials.get(id); } };
  const received = [];
  let failEvidence = true;
  let failComponent = true;
  let seenImage = false;
  const remoteFetch = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.match(Object.values(options.headers).join(' '), /fixture-key/);
    const body = JSON.parse(options.body);
    const prompt = (Array.isArray(body.input) ? body.input[0].content[0].text : body.input) ||
      body.messages?.[0].content || body.contents[0].parts[0].text;
    received.push({ url, prompt });
    if (prompt.includes('"focus":"取消测试"')) {
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    }
    if (prompt === 'Reply with exactly: OK') return fixtureStream(url, { markdown: 'OK' });
    if (prompt.includes('当前小节：实验与证据边界') && failEvidence) {
      failEvidence = false;
      return new Response('', { status: 429 });
    }
    if (prompt.includes('当前小节：推理练习')) {
      return fixtureStream(url, { questions: [{ objective: '了解归一化', prompt: '为什么分母会改变？', rubric: '说明共享分母' }] });
    }
    if (prompt.includes('当前小节：反馈与补讲')) {
      const passed = prompt.includes('"answer":"所有项共享分母"');
      return fixtureStream(url, { passed, markdown: passed ? '已解释共享分母。' : '先考虑所有项是否共享分母。' });
    }
    if (/组件：graph(?:Detail)? ·/.test(prompt)) {
      if (Array.isArray(body.input)) {
        assert.equal(body.input[0].content[1].type, 'input_image');
        seenImage = true;
        return new Response('', { status: 415 });
      }
      const node = { why: '说明作用', input: '一个点', operation: '计算坐标', output: '变换后的点' };
      return fixtureStream(url, { title: prompt.includes('组件：graphDetail') ? '局部数据流' : '原创变换架构',
        intro: '一个平面变换', focus: 'in', nodes: [
        { ...node, id: 'in', title: '输入', stage: 0, code: { file: 'src/model.js', symbol: 'transform' } },
        { ...node, id: 'out', title: '输出', stage: 1, code: { file: 'invented.js' } },
      ], edges: [{ from: 'in', to: 'out', label: '点' }], sources: { main: 'table-1-1', ablation: 'table-2-1' } });
    }
    if (/组件：formula2? ·/.test(prompt)) {
      const second = prompt.includes('组件：formula2');
      return fixtureStream(url, {
        title: second ? '平方映射' : '二维拉伸', latex: second ? 'y=x^2' : 'y=2x',
        objective: '观察输入输出关系', explanation: '通过运算得到输出', prediction: '把横坐标加倍会发生什么？',
        ...(second && { module: 'invented' }), inputs: [{ id: 'x', min: -2, max: 2, value: 1, step: .1, label: '横坐标' }],
        steps: [{ id: 'y', expr: second ? ['mul', 'x', 'x'] : ['mul', 'x', 2], label: '输出' }],
        outputs: ['y'], curve: { input: 'x', output: 'y' },
        scenarios: [{ label: '移到坐标原点', observe: '输出回到零。', values: { x: 0 } },
          { label: '超出范围', observe: '这个场景不会被保留。', values: { x: 300 } }],
      });
    }
    if (prompt.includes('组件：main') || prompt.includes('组件：ablation')) {
      if (prompt.includes('组件：ablation') && failComponent) {
        failComponent = false;
        return fixtureStream(url, { unavailable: '暂时看不清表格' });
      }
      const { layout } = JSON.parse(prompt.split('\n\n').at(-1));
      const line = name => Number(layout.split('\n').find(text => text.includes(name)).split(':')[0]);
      return fixtureStream(url, { title: '实验结果', claim: '所选实验能支持提升', limitation: '限于当前数据集',
        columns: [{ id: 'score', label: '分数' }, { id: 'unchecked', label: '待核对' }], rows: [
          { line: line('Method A'), method: 'Method A', dataset: '样例', values: [21, 999] },
          { line: line('Method B'), method: 'Method B', dataset: '样例', values: [42, null] },
        ] });
    }
    if (prompt.includes('[[FIGURE:')) {
      const { figures } = JSON.parse(prompt.split('\n\n').at(-1));
      return fixtureStream(url, { markdown: '### 正文\n\n阅读前导\n\n' +
        figures.map(item => item.marker + '\n\n图后说明').join('\n\n') });
    }
    const sample = [{ title: '取值', input: '2', operation: '加 1', output: '3' }, { title: '汇总', input: '3', operation: '取值', output: '3' }];
    if (prompt.includes('当前小节：论文全貌')) {
      assert.match(prompt, /\[PDF page 1\]/);
      assert.match(prompt, /kind:"paper",page,quote/);
      return fixtureStream(url, { markdown: 'Readable skim', simulation: { unsupported: true }, sample,
        evidence: [null, { kind: 'paper', page: 2, quote: 'an attention mechanism' },
          { kind: 'paper', page: 1, quote: 'fabricated quote' }, { kind: 'paper', page: 1, quote: 'an attention mechanism' }] });
    }
    return fixtureStream(url, {
      summary: '核心结论', takeaways: ['核对关键对照', '明确适用边界'],
      ...(prompt.includes('当前小节：方法与关键公式')
        ? { markdown: '###关键运算\n\n上文\n\n[[PAPERMASTER_DEMO]]\n\n下文', sample,
          evidence: [{ kind: 'paper', page: 1, quote: 'an attention mechanism' }], simulation: legacySoftmaxDemo(key => key) }
        : { markdown: '阅读结果' }),
    });
  };
  let token;
  async function start() {
    app = await createApp({ directory, vault, remoteFetch });
    token = (await (await fetch(app.url + '/api/session')).json()).token;
  }
  await start();
  const call = async (path, options = {}, expected = 200) => {
    const response = await fetch(app.url + '/api/' + path, {
      method: options.method || 'GET',
      headers: { 'x-papermaster-session': token, ...(options.json ? { 'content-type': 'application/json' } : options.headers) },
      body: options.json ? JSON.stringify(options.json) : options.body,
    });
    const value = response.headers.get('content-type').includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, expected, path + ': ' + JSON.stringify(value).slice(0, 400));
    return value;
  };
  const post = (path, json, status) => call(path, { method: 'POST', json }, status ?? 200);
  const upload = (title, bytes, status = 201) => call('papers?name=' + title + '.pdf',
    { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: bytes }, status);
  const wait = async id => {
    for (let i = 0; i < 80; i++) {
      const job = await call('jobs/' + id);
      if (!['queued', 'running'].includes(job.status)) return job;
      await delay(30);
    }
    throw new Error('Job never finished');
  };
  assert.equal((await fetch(app.url + '/api/library')).status, 403);
  assert.equal((await upload('scan', pdf('Scan'), 422)).code, 'no_text_pdf');
  assert.equal(received.length, 0);
  const text = 'This article describes algorithms experiments and an attention mechanism using evaluated methods and assumptions.';
  const primary = await upload('primary', pdf('Primary paper', text));
  const secondary = await upload('second', pdf('Reference paper', text + ' Different data.'));
  assert.equal((await upload('copy', pdf('Primary paper', text))).id, primary.id);
  assert.equal(primary.title, 'Primary paper');
  const links = {};
  for (const provider of ['openai', 'compatible', 'claude', 'gemini']) {
    links[provider] = await post('connections', { provider, model: 'fixture', key: 'fixture-key',
      ...(provider === 'compatible' ? { base: 'https://compatible.example/v1' } : {}) }, 201);
    assert.equal(links[provider].credential, 'vault');
    assert.equal(JSON.stringify(links[provider]).includes('fixture-key'), false);
    assert.ok((await post('connections/' + links[provider].id + '/check', {})).model);
  }
  const codex = await post('connections', { provider: 'codex' }, 201);
  const changeModel = (id, model, status = 200) => call('connections/' + id, {
    method: 'PATCH', json: { model },
  }, status);
  assert.equal(codex.model, '');
  await changeModel(links.openai.id, 'fixture-codex', 400);
  await changeModel(codex.id, 42, 400);
  assert.equal((await changeModel(codex.id, 'fixture-codex')).model, 'fixture-codex');
  assert.equal((await changeModel(codex.id, '')).model, '');
  await changeModel(codex.id, 'fixture-codex');
  assert.equal((await call('library')).defaultConnection, links.openai.id);
  const request = (mode, extra = {}) => post('jobs', {
    mode, papers: [{ id: primary.id }], connectionId: links.openai.id, ...extra,
  }, 202);
  const deep = await request('deep');
  const failure = await wait(deep.id);
  assert.equal(failure.errorCode, 'model_limit');
  assert.equal(failure.sections.length, 3);
  assert.deepEqual(failure.sections[1].simulation.outputs, ['wA', 'wB', 'wC']);
  await post('jobs/' + deep.id + '/resume', { connectionId: links.claude.id }, 202);
  const finished = await wait(deep.id);
  assert.equal(finished.status, 'completed');
  assert.deepEqual(finished.sections.map(item => item.key), ['overview', 'mechanism', 'innovation', 'evidence', 'limitations', 'research']);
  assert.deepEqual(finished.sections.map(item => item.connectionId), [...Array(3).fill(links.openai.id), ...Array(3).fill(links.claude.id)]);
  assert.equal(finished.sections[1].summary, '核心结论');
  assert.equal(finished.sections[1].takeaways.length, 2);
  assert.equal(finished.sections.filter(item => item.simulation).length, 1);
  const exported = (await call('jobs/' + deep.id + '/note')).markdown;
  assert.match(exported, /### 关键运算/);
  assert.match(exported, /局限与未解决问题/);
  assert.doesNotMatch(exported, /PAPERMASTER_DEMO/);
  const lesson = await request('guided', { connectionId: links.gemini.id });
  assert.equal((await wait(lesson.id)).sections[0].connectionId, links.openai.id);
  const route = 'jobs/' + lesson.id;
  const initial = await call(route + '/exercise');
  const first = await post(route + '/answer', { questionId: initial.question.id, connectionId: links.compatible.id, answer: 'I do not know' }, 202);
  assert.equal((await wait(first.id)).sections[0].passed, false);
  await app.close();
  app = undefined;
  await start();
  assert.equal((await call('library')).connections.find(item => item.id === codex.id).model, 'fixture-codex');
  const [citation] = (await call('jobs/' + deep.id)).sections[1].evidence;
  assert.equal(citation.versionId, primary.versionId);
  assert.equal(citation.quote, 'an attention mechanism');
  assert.ok(exported.includes('&pdf=' + primary.versionId + '&page=1'));
  const after = await call(route + '/exercise');
  assert.equal(after.question.id, initial.question.id);
  assert.match(after.attempts[0].feedback, /分母/);
  const second = await post(route + '/answer', { questionId: initial.question.id, connectionId: links.gemini.id, answer: '所有项共享分母' }, 202);
  assert.equal((await wait(second.id)).sections[0].passed, true);
  assert.equal((await call(route + '/exercise')).passed, 1);
  for (const mode of ['skim', 'compare', 'question']) {
    const job = await request(mode, mode === 'compare' ? { papers: [{ id: primary.id }, { id: secondary.id }] }
      : mode === 'question' ? { focus: 'softmax' } : {});
    const result = await wait(job.id);
    assert.equal(result.status, 'completed');
    if (mode === 'skim') {
      const [section] = result.sections;
      assert.equal(section.simulation, undefined);
      assert.equal(section.sample.length, 2);
      assert.equal(section.markdown, 'Readable skim');
      assert.deepEqual(section.evidence, [citation]);
    }
  }
  const longRun = await request('skim', { focus: '取消测试' });
  for (let i = 0; i < 60 && !received.some(item => item.prompt.includes('"focus":"取消测试"')); i++) await delay(30);
  assert.ok(received.some(item => item.prompt.includes('"focus":"取消测试"')));
  assert.equal((await post('jobs/' + longRun.id + '/stop', {})).status, 'cancelled');
  assert.equal((await wait(longRun.id)).sections.length, 0);
  const notePath = 'papers/' + primary.id + '/note';
  const note = await call(notePath);
  await call(notePath, { method: 'PUT', json: { ...note, markdown: '用户意见' } });
  await call(notePath, { method: 'PUT', json: { ...note, markdown: '过期编辑' } }, 409);
  const appended = await post('papers/' + primary.id + '/append', { jobId: lesson.id });
  assert.match(appended.markdown, /用户意见[\s\S]+已验证/);
  assert.equal((await post('papers/' + primary.id + '/append', { jobId: lesson.id })).markdown, appended.markdown);
  const backup = await call('backup');
  assert.equal(backup.subarray(0, 2).toString('hex'), '1f8b');

  const geometry = await upload('geometry', pdf('Geometry fixture', [
    text, 'Figure 1: A geometric pipeline', 'Table 1: Main experiment results',
    'Method A 21', 'Method B 42', 'Table 2: Ablation experiment results',
  ].join('\n')));
  const local = await openLibrary(directory);
  const repo = { id: 'fixture-repo', url: 'https://github.com/example/geometry', commit: '1234567890abcdef' };
  local.put('papers', { ...geometry, repos: [repo] });
  await writeFile(local.path(geometry.id, repo.id + '.repo.json'), JSON.stringify([{ name: 'src/model.js', content: 'function transform(point) {}' }]));
  local.close();
  const skim = await wait((await request('skim', { papers: [{ id: geometry.id }], interactive: true })).id);
  assert.equal(skim.repoId, repo.id);
  assert.deepEqual(Object.keys(skim.interaction.components), ['graph']);
  assert.deepEqual(skim.interaction.components.graph.data.nodes.map(item => item.code), [{ file: 'src/model.js', symbol: 'transform', line: 1 }, undefined]);
  assert.match(received.findLast(item => item.prompt.includes('组件：graph ·')).prompt, /function transform/);
  const original = await wait((await request('deep', { papers: [{ id: geometry.id }] })).id);
  const upgrade = await post('jobs/' + original.id + '/interactive', { sendImages: true }, 202);
  const ready = await wait(upgrade.id);
  assert.deepEqual(ready.references, original.references);
  assert.equal((await call('jobs/' + original.id)).interaction, undefined);
  assert.equal(ready.status, 'completed');
  assert.ok(ready.interaction.firstReady);
  assert.equal(ready.interaction.components.formula.status, 'ready');
  assert.equal(ready.interaction.components.formula2.status, 'ready');
  assert.equal(ready.interaction.components.graphDetail.status, 'ready');
  assert.equal(ready.interaction.components.graphDetail.data.nodes[0].code?.file, 'src/model.js');
  for (const key of ['formula', 'formula2']) {
    assert.equal(Object.hasOwn(ready.interaction.components[key].data, 'module'), false);
  }
  assert.equal(ready.interaction.components.formula2.data.scenarios.length, 1);
  assert.equal(ready.interaction.components.main.status, 'ready');
  assert.deepEqual(ready.interaction.components.main.data.rows[0].values, [21, null]);
  assert.equal(ready.interaction.components.main.data.omitted, 1);
  assert.equal(ready.interaction.components.ablation.status, 'failed');
  assert.ok(seenImage);
  const png = await call('jobs/' + ready.id + '/asset/figure-1-1');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const requestsBeforeRetry = received.length;
  await post('jobs/' + ready.id + '/component/ablation', {}, 202);
  const retried = await wait(ready.id);
  assert.equal(retried.interaction.components.ablation.status, 'ready');
  assert.equal(received.length, requestsBeforeRetry + 1);
  assert.deepEqual(retried.sections, ready.sections);
  const illustratedNote = (await call('jobs/' + ready.id + '/note')).markdown;
  assert.match(illustratedNote, /阅读前导[\s\S]+原创变换架构[\s\S]+图后说明/);
  assert.match(illustratedNote, /二维拉伸[\s\S]+平方映射[\s\S]+论文报告结果/);
  assert.doesNotMatch(illustratedNote, /\[\[FIGURE:/);
  const observed = await post('jobs/' + ready.id + '/observation', { values: { x: 1.5 }, observation: '输出翻倍' });
  assert.match(observed.markdown, /输入：横坐标 = 1\.5[\s\S]+输出：输出 = 3[\s\S]+观察：输出翻倍/);
  assert.match((await post('jobs/' + ready.id + '/observation', { component: 'formula2', values: { x: 1.5 } })).markdown,
    /教学演示 · 平方映射[\s\S]+输出 = 2\.25/);
  const guidedInteractive = await wait((await request('guided', { papers: [{ id: geometry.id }], interactive: true })).id);
  assert.equal(guidedInteractive.interaction.sendImages, false);
  assert.equal(guidedInteractive.interaction.components.formula.status, 'ready');
  assert.equal((await call('jobs/' + guidedInteractive.id + '/exercise')).question.prompt, '为什么分母会改变？');
});

test('startup recovers an active job as interrupted', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-recover-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const library = await openLibrary(directory);
  const id = '00000000-0000-0000-0000-000000000001';
  library.put('jobs', { id, mode: 'deep', status: 'running', sections: [{ key: 'overview', markdown: '已保存' }] });
  library.close();
  const app = await createApp({ directory });
  try {
    const { token } = await (await fetch(app.url + '/api/session')).json();
    const job = await (await fetch(app.url + '/api/jobs/' + id, { headers: { 'x-papermaster-session': token } })).json();
    assert.equal(job.status, 'interrupted');
    assert.equal(job.planned.length, 4);
    assert.equal(job.sections[0].markdown, '已保存');
  } finally { await app.close(); }
});

test('meta-method candidates keep one evidence record for each practice', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-meta-method-'));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  const prompts = [];
  const mechanism = '先用局部约束生成有界候选，再做廉价验证';
  const conditions = '候选可由局部约束枚举，且逐个验证的代价低';
  const structuralProblem = '组合搜索空间过大，穷举不可行';
  const codex = {
    models: async () => [{ id: 'full', label: 'Full', efforts: ['low'], defaultEffort: 'low', isDefault: true }],
    async generate({ model, prompt }) {
      prompts.push(prompt);
      const content = JSON.parse(prompt.split('\n\n').at(-1));
      const page = content.pages?.map(item => item.text).join('\n') || '';
      let output = { rows: [] };
      if (prompt.startsWith('任务：PaperMaster 主题方法表提炼')) {
        if (page.includes('insufficient material')) output = { rows: [] };
        else if (page.includes('KEYWORD OVERLAP ONLY')) output = { rows: [practiceRow({
          name: '标题关键词索引', practice: '只按标题关键词收集论文',
          quote: 'Keyword overlap does not share a mechanism with the topic.',
          mechanism: '按标题关键词检索论文', conditions: '只要标题共享关键词',
        })] };
        else if (page.includes('UNSOURCED CLAIM')) output = { rows: [practiceRow({
          name: '缺少出处的做法', practice: '声称使用了有界候选但正文没有这句话',
          quote: 'not written in this paper', mechanism, conditions,
        })] };
        else if (page.includes('GRASP GENERATION')) output = { rows: [practiceRow({
          name: '有界抓取生成', practice: '机械臂先生成有界抓取候选再排序',
          quote: 'Grasp generation proposes a bounded set and then ranks it.',
          mechanism, conditions, outcome: 'effective',
          result: '成功率从 21 升到 42', resultQuote: 'Success rate rises from 21 to 42 against exhaustive search.',
        })] };
        else if (page.includes('CONTACT RANKING')) output = { rows: [
          practiceRow({
            name: '接触排序无明显改善', practice: '蛋白质接触图沿用有界候选后与更强基线持平',
            quote: 'No clear gain remains after the stronger baseline.',
            mechanism, conditions, outcome: 'no_improvement',
            result: '与更强基线相比没有明显提升', resultQuote: 'No clear gain remains after the stronger baseline.',
          }),
          practiceRow({
            name: '接触条件失败', practice: '放宽局部约束后有界候选验证失败',
            quote: 'The altered condition fails and lowers the contact score.',
            mechanism, conditions, outcome: 'failure',
            result: '放松约束后接触分数下降', resultQuote: 'The altered condition fails and lowers the contact score.',
          }),
        ] };
        else if (page.includes('UNMEASURED MECHANISM')) output = { rows: [practiceRow({
          name: '未测量的有界提议', practice: '只解释有界提议如何缩小搜索',
          quote: 'The mechanism explains bounded proposal without a measured effect.',
          mechanism, conditions,
        })] };
      } else if (prompt.startsWith('任务：PaperMaster 主题相关性复核')) {
        output = { decisions: content.items.map(item => ({ id: item.id, direct: item.mechanism === mechanism && item.conditions === conditions &&
          item.structuralProblem === structuralProblem })) };
      }
      return { text: JSON.stringify(output), model };
    },
  };
  function practiceRow({ name, practice, quote, mechanism: methodMechanism, conditions: methodConditions, outcome, result, resultQuote }) {
    const source = text => [{ kind: 'paper', page: 1, quote: text }];
    return {
      relevance: { kind: 'direct', reason: '结构性问题、作用机制和适用前提与主题匹配', evidence: source(quote) },
      metaMethod: {
        structuralProblem: { text: structuralProblem, state: 'known' },
        mechanism: { text: methodMechanism, state: 'known' },
        conditions: { text: methodConditions, state: 'known' },
      },
      practice: { text: practice, state: 'known', evidence: source(quote) },
      ...(outcome ? { experiment: {
        metric: { text: '成功率', state: 'known' },
        comparison: { text: '对照无界穷举或更强基线', state: 'known' },
        data: { text: '固定预算的合成数据', state: 'known' },
        result: { text: result, state: 'known', evidence: source(resultQuote) },
        outcome,
      } } : { experiment: null }),
      fields: {
        name: { text: name, state: 'known' },
        problem: { text: structuralProblem, state: 'known' },
        pipeline: { text: methodMechanism, state: 'known' },
        conditions: { text: methodConditions, state: 'known' },
      },
    };
  }
  app = await createApp({ directory, codex });
  const { token } = await (await fetch(app.url + '/api/session')).json();
  async function call(path, input, status = 200, method = input === undefined ? 'GET' : 'POST') {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { 'X-PaperMaster-Session': token, ...(input !== undefined && { 'content-type': 'application/json' }) },
      ...(input !== undefined && { body: JSON.stringify(input) }) });
    const result = response.headers.get('content-type').includes('json') ? await response.json() : await response.text();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
    return result;
  }
  async function upload(name, title, ...sentences) {
    const text = [...sentences, 'Method details continue in the appendix with additional constraints and parameters for the reported procedure.'].join('\n');
    const response = await fetch(app.url + '/api/papers?name=' + name, { method: 'POST',
      headers: { 'X-PaperMaster-Session': token, 'content-type': 'application/pdf' }, body: pdf(title, text) });
    assert.equal(response.status, 201, title);
    const paper = await response.json();
    assert.equal(paper.title, title);
    return paper;
  }
  const grasp = await upload('grasp.pdf', 'Robot Grasp',
    'GRASP GENERATION',
    'Bounded candidates reduce search before any domain score.',
    'Local constraints enumerate candidates and the check stays cheap.',
    'Grasp generation proposes a bounded set and then ranks it.',
    'Success rate rises from 21 to 42 against exhaustive search.');
  const keyword = await upload('keyword.pdf', 'Keyword Index',
    'KEYWORD OVERLAP ONLY',
    'Keyword overlap does not share a mechanism with the topic.',
    'The title keyword index only lists matching words.');
  const insufficient = await upload('empty.pdf', 'Insufficient Note',
    'This paper has insufficient material for a method claim today.');
  const unsourced = await upload('unsourced.pdf', 'Unsourced Claim',
    'UNSOURCED CLAIM',
    'The structural account is present in the source note.');
  const protein = await upload('protein.pdf', 'Protein Contacts',
    'CONTACT RANKING',
    'Contact ranking keeps the same bounded proposal mechanism.',
    'No clear gain remains after the stronger baseline.',
    'The altered condition fails and lowers the contact score.');
  const theory = await upload('theory.pdf', 'Theory Sketch',
    'UNMEASURED MECHANISM',
    'The mechanism explains bounded proposal without a measured effect.',
    'Conditions require enumerable local constraints.');
  const table = await call('method-tables', { title: '有界搜索' }, 201);
  const root = 'method-tables/' + table.id;
  const oldId = randomUUID();
  const snapshotId = randomUUID();
  const version = grasp.versions[0];
  const oldRow = {
    id: oldId,
    paper: { paperId: grasp.id, versionId: version.id, title: grasp.title, version: version.name },
    fields: {
      name: { text: '旧方法', state: 'known', evidence: [] },
      problem: { text: '旧问题', state: 'known', evidence: [] },
      pipeline: { text: '旧流程', state: 'known', evidence: [] },
      conditions: { text: '旧条件', state: 'known', evidence: [] },
    },
    idea: '旧设想',
  };
  const library = await openLibrary(directory);
  try {
    library.put('methodTables', { ...table, rows: [oldRow] });
    library.put('deliveries', { id: snapshotId, tableId: table.id, schemaVersion: 1, topic: table.title,
      confirmedAt: '2020-01-01T00:00:00.000Z', rows: [{ id: oldRow.id, paper: oldRow.paper, fields: oldRow.fields, idea: oldRow.idea }] });
  } finally { library.close(); }
  const ref = paper => ({ id: paper.id, versionId: paper.versions[0].id });
  const topicScope = '缩小组合搜索空间。机制是先用局部约束生成有界候选，再做廉价验证。前提是候选可被局部约束枚举且验证代价低。不限应用领域。';
  const connection = await call('connections', { provider: 'codex', model: 'full' }, 201);
  const draft = await call(root + '/candidates', { connectionId: connection.id, papers: [grasp, keyword, protein, theory].map(ref), topicScope });
  assert.match(prompts.find(item => item.startsWith('任务：PaperMaster 主题方法表提炼')), /元方法/);
  assert.match(prompts.find(item => item.startsWith('任务：PaperMaster 主题方法表提炼')), /结构性问题/);
  assert.match(prompts.find(item => item.startsWith('任务：PaperMaster 主题方法表提炼')), /跨领域/);
  assert.match(prompts.find(item => item.startsWith('任务：PaperMaster 主题方法表提炼')), /仅共享关键词/);
  assert.match(prompts.find(item => item.startsWith('任务：PaperMaster 主题方法表提炼')), /原论文未验证效果/);
  const reviewPrompt = prompts.find(item => item.startsWith('任务：PaperMaster 主题相关性复核'));
  assert.match(reviewPrompt, /作用机制和适用前提/);
  assert.match(reviewPrompt, /另一个领域/);
  assert.match(reviewPrompt, /仅共享关键词/);
  assert.match(reviewPrompt, /按标题关键词检索论文/);
  assert.match(reviewPrompt, /Robot Grasp/);
  assert.deepEqual(draft.rows.map(row => row.fields.name.text).sort(), ['有界抓取生成', '接触排序无明显改善', '接触条件失败', '未测量的有界提议'].sort());
  assert.equal(draft.rows.some(row => row.fields.name.text === '标题关键词索引'), false);
  const graspCandidate = draft.rows.find(row => row.paper.title === 'Robot Grasp');
  assert.equal(graspCandidate.metaMethod.structuralProblem.text, structuralProblem);
  assert.equal(graspCandidate.metaMethod.mechanism.text, mechanism);
  assert.equal(graspCandidate.metaMethod.conditions.text, conditions);
  assert.equal(graspCandidate.practice.evidence[0].kind, 'paper');
  assert.equal(graspCandidate.practice.evidence[0].page, 1);
  assert.equal(graspCandidate.experiment.outcome, 'effective');
  assert.equal(graspCandidate.experiment.metric.text, '成功率');
  assert.equal(graspCandidate.experiment.comparison.text, '对照无界穷举或更强基线');
  assert.equal(graspCandidate.experiment.data.text, '固定预算的合成数据');
  assert.equal(graspCandidate.experiment.result.evidence[0].page, 1);
  const proteinCandidates = draft.rows.filter(row => row.paper.title === 'Protein Contacts');
  assert.equal(proteinCandidates.length, 2);
  assert.equal(new Set(proteinCandidates.map(row => row.id)).size, 2);
  assert.notEqual(proteinCandidates[0].practice.text, proteinCandidates[1].practice.text);
  assert.deepEqual(proteinCandidates.map(row => row.experiment.outcome).sort(), ['failure', 'no_improvement']);
  assert.equal(proteinCandidates[0].metaMethod.mechanism.text, proteinCandidates[1].metaMethod.mechanism.text);
  const unmeasured = draft.rows.find(row => row.paper.title === 'Theory Sketch');
  assert.equal(unmeasured.effectCheck, '原论文未验证效果');
  assert.equal(unmeasured.experiment, undefined);
  const applied = await call(root + '/apply', { token: draft.token, items: draft.rows.map(row => ({ id: row.id })) });
  const saved = await call(root);
  assert.equal(saved.revision, applied.revision);
  assert.equal(saved.rows.length, 5);
  const legacy = saved.rows.find(row => row.id === oldId);
  assert.equal(legacy.fields.problem.text, '旧问题');
  assert.equal(legacy.fields.pipeline.text, '旧流程');
  assert.equal(legacy.fields.conditions.text, '旧条件');
  assert.equal(legacy.idea, '旧设想');
  assert.equal(legacy.metaMethod, undefined);
  const storedGrasp = saved.rows.find(row => row.id === graspCandidate.id);
  assert.equal(storedGrasp.topicReason, undefined);
  assert.deepEqual(storedGrasp.metaMethod, graspCandidate.metaMethod);
  assert.deepEqual(storedGrasp.practice, graspCandidate.practice);
  assert.deepEqual(storedGrasp.experiment, graspCandidate.experiment);
  const storedProtein = saved.rows.filter(row => row.paper.title === 'Protein Contacts');
  assert.deepEqual(storedProtein.map(row => row.practice.text).sort(), proteinCandidates.map(row => row.practice.text).sort());
  assert.equal(saved.rows.find(row => row.id === unmeasured.id).effectCheck, '原论文未验证效果');
  const patched = await call(root + '/rows/' + oldId, { revision: saved.revision,
    fields: { conditions: { text: '旧条件仍可改', state: 'known' } } }, 200, 'PATCH');
  assert.equal(patched.rows.find(row => row.id === oldId).fields.conditions.text, '旧条件仍可改');
  assert.equal(patched.rows.find(row => row.id === oldId).metaMethod, undefined);
  assert.equal(patched.rows.find(row => row.id === storedGrasp.id).metaMethod.mechanism.text, mechanism);
  const groups = groupMethodRecords(saved.rows);
  assert.deepEqual(groups.map(group => group.kind), ['meta', 'legacy']);
  assert.equal(groups[0].mechanism, mechanism);
  assert.equal(groups[0].structuralProblem, structuralProblem);
  assert.equal(groups[0].rows.length, 4);
  assert.deepEqual(groups[0].rows.map(row => row.paper.title).sort(), ['Protein Contacts', 'Protein Contacts', 'Robot Grasp', 'Theory Sketch']);
  const grouped = Object.fromEntries(groups[0].rows.map(row => [row.practice.text, row]));
  assert.equal(grouped['机械臂先生成有界抓取候选再排序'].experiment.outcome, 'effective');
  assert.equal(grouped['蛋白质接触图沿用有界候选后与更强基线持平'].experiment.outcome, 'no_improvement');
  assert.equal(grouped['放宽局部约束后有界候选验证失败'].experiment.outcome, 'failure');
  assert.equal(grouped['只解释有界提议如何缩小搜索'].effectCheck, '原论文未验证效果');
  assert.equal(grouped['只解释有界提议如何缩小搜索'].experiment, undefined);
  for (const row of groups[0].rows) {
    assert.notEqual(row.practice.text, '');
    assert.equal(row.practice.evidence[0].kind, 'paper');
    assert.equal(row.metaMethod.conditions.text, conditions);
    assert.equal(row.paper.title.length > 0, true);
    assert.notEqual(row.paper.versionId, undefined);
  }
  assert.equal(new Set(groups[0].rows.map(row => row.id)).size, 4);
  assert.equal(new Set(groups[0].rows.map(row => row.practice.text)).size, 4);
  assert.equal(groups[1].rows[0].id, oldId);
  assert.equal(groups[1].rows[0].metaMethod, undefined);
  assert.equal(groups[1].rows[0].fields.name.text, '旧方法');
  assert.equal(groups[1].rows[0].fields.conditions.text, '旧条件');
  const markdown = await call(root + '/download/' + snapshotId + '?format=markdown');
  const snapshot = await call(root + '/download/' + snapshotId);
  assert.match(markdown, /旧方法/);
  assert.match(markdown, /旧条件/);
  assert.doesNotMatch(markdown, /旧条件仍可改|有界抓取生成/);
  assert.doesNotMatch(markdown, /元方法|具体做法|供下游评估迁移/);
  assert.equal(snapshot.rows.length, 1);
  assert.equal(snapshot.rows[0].fields.conditions.text, '旧条件');
  assert.equal(snapshot.rows[0].metaMethod, undefined);
  assert.equal(snapshot.schemaVersion, 1);
  const evidenceRows = patched.rows.filter(row => row.metaMethod);
  const selection = { revision: patched.revision, items: evidenceRows.map(row => ({ id: row.id, includeIdea: false })) };
  const evidencePreview = await call(root + '/delivery-preview', selection);
  assert.equal(evidencePreview.rows.length, 4);
  assert.deepEqual(evidencePreview.rows.map(row => row.id), evidenceRows.map(row => row.id));
  const previewGrasp = evidencePreview.rows.find(row => row.id === storedGrasp.id);
  assert.equal(previewGrasp.practice.text, '机械臂先生成有界抓取候选再排序');
  assert.equal(previewGrasp.practice.evidence[0].page, 1);
  assert.equal(previewGrasp.practice.evidence[0].title, 'Robot Grasp');
  assert.equal(previewGrasp.metaMethod.conditions.text, conditions);
  assert.equal(previewGrasp.experiment.metric.text, '成功率');
  assert.equal(previewGrasp.experiment.comparison.text, '对照无界穷举或更强基线');
  assert.equal(previewGrasp.experiment.data.text, '固定预算的合成数据');
  assert.equal(previewGrasp.experiment.result.evidence[0].page, 1);
  assert.equal(previewGrasp.topicReason, undefined);
  assert.equal(previewGrasp.matchId, undefined);
  const previewProtein = evidencePreview.rows.filter(row => row.paper.title === 'Protein Contacts');
  assert.deepEqual(previewProtein.map(row => row.experiment.outcome).sort(), ['failure', 'no_improvement']);
  const previewTheory = evidencePreview.rows.find(row => row.id === unmeasured.id);
  assert.equal(previewTheory.effectCheck, '原论文未验证效果');
  assert.equal(previewTheory.experiment, undefined);
  const { snapshotId: evidenceSnapshotId, receipt: evidenceReceipt } = evidencePreview;
  const evidenceConfirmed = await call(root + '/deliveries', { ...selection, snapshotId: evidenceSnapshotId,
    receipt: evidenceReceipt, confirmed: true }, 201);
  assert.deepEqual(evidenceConfirmed.rows, evidencePreview.rows);
  assert.equal(evidenceConfirmed.schemaVersion, 1);
  const revised = await call(root + '/rows/' + storedGrasp.id, { revision: patched.revision,
    fields: { conditions: { text: '确认后改写的前提', state: 'known' } } }, 200, 'PATCH');
  assert.equal(revised.rows.find(row => row.id === storedGrasp.id).fields.conditions.text, '确认后改写的前提');
  const evidenceJson = await call(root + '/download/' + evidenceSnapshotId);
  const evidenceMarkdown = await call(root + '/download/' + evidenceSnapshotId + '?format=markdown');
  assert.deepEqual(evidenceJson, evidenceConfirmed);
  assert.equal(evidenceJson.rows.find(row => row.id === storedGrasp.id).fields.conditions.text, conditions);
  assert.equal(evidenceJson.rows.find(row => row.id === storedGrasp.id).practice.evidence[0].title, 'Robot Grasp');
  assert.equal(evidenceJson.rows.find(row => row.id === unmeasured.id).effectCheck, '原论文未验证效果');
  assert.equal(evidenceJson.targetTask, undefined);
  assert.equal(evidenceJson.prediction, undefined);
  assert.equal(evidenceJson.rows.every(row => row.targetTask === undefined && row.prediction === undefined), true);
  assert.match(evidenceMarkdown, /机械臂先生成有界抓取候选再排序/);
  assert.match(evidenceMarkdown, /先用局部约束生成有界候选，再做廉价验证/);
  assert.match(evidenceMarkdown, /候选可由局部约束枚举，且逐个验证的代价低/);
  assert.match(evidenceMarkdown, /成功率从 21 升到 42/);
  assert.match(evidenceMarkdown, /Robot Grasp · grasp\.pdf · 第 1 页/);
  assert.match(evidenceMarkdown, /无明显改善/);
  assert.match(evidenceMarkdown, /失败/);
  assert.match(evidenceMarkdown, /原论文未验证效果/);
  assert.match(evidenceMarkdown, /供下游评估迁移/);
  assert.match(evidenceMarkdown, /由下游完成/);
  assert.match(evidenceMarkdown, new RegExp(evidenceSnapshotId));
  assert.doesNotMatch(evidenceMarkdown, /确认后改写的前提/);
  const preservedMarkdown = await call(root + '/download/' + snapshotId + '?format=markdown');
  const preserved = await call(root + '/download/' + snapshotId);
  assert.equal(preservedMarkdown, markdown);
  assert.deepEqual(preserved, snapshot);
  const legacySelection = { revision: revised.revision, items: [{ id: oldId, includeIdea: true }] };
  const legacyPreview = await call(root + '/delivery-preview', legacySelection);
  assert.equal(legacyPreview.rows[0].metaMethod, undefined);
  assert.equal(legacyPreview.rows[0].practice, undefined);
  assert.equal(legacyPreview.rows[0].idea, '旧设想');
  assert.equal(legacyPreview.rows[0].fields.conditions.text, '旧条件仍可改');
  const { snapshotId: legacySnapshotId, receipt: legacyReceipt } = legacyPreview;
  const legacyConfirmed = await call(root + '/deliveries', { ...legacySelection, snapshotId: legacySnapshotId,
    receipt: legacyReceipt, confirmed: true }, 201);
  const legacyMarkdown = await call(root + '/download/' + legacySnapshotId + '?format=markdown');
  const legacyJson = await call(root + '/download/' + legacySnapshotId);
  assert.deepEqual(legacyJson, legacyConfirmed);
  assert.match(legacyMarkdown, /旧条件仍可改/);
  assert.match(legacyMarkdown, /旧设想/);
  assert.doesNotMatch(legacyMarkdown, /元方法|具体做法|供下游评估迁移|有界抓取生成/);
  assert.equal(legacyJson.rows[0].metaMethod, undefined);
  assert.equal(legacyJson.schemaVersion, 1);
  const empty = await call(root + '/candidates', { connectionId: connection.id, papers: [ref(insufficient)], topicScope });
  assert.deepEqual(empty.rows, []);
  const missing = await call(root + '/candidates', { connectionId: connection.id, papers: [ref(unsourced)], topicScope });
  assert.deepEqual(missing.rows, []);
});

test('all-read method selection batches exact versions into one confirmed preview with per-paper outcomes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-all-read-'));
  const releaseFirstPaper = Promise.withResolvers();
  const calls = [];
  let failLastReview = false;
  const quote = 'Bounded proposals reduce the search space before verification.';
  const source = [{ kind: 'paper', page: 1, quote }];
  const codex = {
    models: async () => [{ id: 'full', label: 'Full', efforts: [], isDefault: true }],
    async generate({ model, prompt }) {
      const content = JSON.parse(prompt.split('\n\n').at(-1));
      if (content.items) {
        calls.push({ review: content.items.map(item => item.title) });
        if (failLastReview && content.items.some(item => item.title === 'Paper 14')) throw new Error('Unavailable reviewer');
        return { model, text: JSON.stringify({ decisions: content.items.filter(item => item.name !== 'Omitted practice')
          .map(item => ({ id: item.id, direct: item.title !== 'Paper 2' })) }) };
      }
      calls.push(content.paper);
      if (calls.length === 1) await releaseFirstPaper.promise;
      if (content.paper.title === 'Paper 0') throw new Error('Unavailable generator');
      const candidate = {
        relevance: { kind: 'direct', reason: 'The bounded mechanism matches the topic', evidence: source },
        metaMethod: { structuralProblem: { text: 'Search space grows' }, mechanism: { text: 'Propose and verify' },
          conditions: { text: 'Proposals can be bounded' } },
        practice: { text: 'Verify local proposals', evidence: source },
        fields: { name: { text: 'Local proposals' } },
      };
      const rows = content.paper.title === 'Paper 1' ? [] : [candidate];
      if (content.paper.title === 'Paper 3') rows.push({ ...candidate,
        fields: { name: { text: 'Omitted practice' } }, practice: { ...candidate.practice, text: 'Verify global proposals' } });
      if (content.paper.title === 'Paper 4') candidate.practice = { ...candidate.practice, evidence: [] };
      return { model, text: JSON.stringify({ rows }) };
    },
  };
  const app = await createApp({ directory, codex });
  let library;
  t.after(async () => {
    releaseFirstPaper.resolve();
    await app.close();
    library?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const { token } = await (await fetch(app.url + '/api/session')).json();
  function request(path, options) {
    return fetch(app.url + '/api/' + path, { ...options,
      headers: { 'X-PaperMaster-Session': token, ...options?.headers } });
  }
  function post(path, input) {
    return request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  }
  async function upload(title, arxiv = '') {
    const response = await request('papers?name=' + encodeURIComponent(title + '.pdf'), { method: 'POST',
      headers: { 'content-type': 'application/pdf' }, body: pdf(title, [quote, arxiv,
        'The paper describes its full method and the constraints on its reported verification steps.'].join('\n')) });
    assert.equal(response.status, 201);
    return response.json();
  }
  const papers = [];
  for (let index = 15; index >= 0; index--) papers[index] = await upload('Paper ' + index, index === 5 ? 'arXiv:2611.12345v1' : '');
  const multi = papers[5] = await upload('Paper 5', 'arXiv:2611.12345v2');
  papers[5] = await upload('Paper 5', 'arXiv:2611.12345v3');
  const unread = await upload('Unread');
  const failedOnly = await upload('Failed-only reading');
  library = await openLibrary(directory);
  function reading(paper, versionId, { updated = '2026-11-27T00:00:00.000Z', status = 'completed', ...fields } = {}) {
    library.put('jobs', { id: randomUUID(), mode: 'deep', status, updated, references: [{ id: paper.id, versionId }],
      sections: [{ key: 'overview', markdown: 'Reading content' }], ...fields });
  }
  for (const paper of papers) reading(paper, paper.versions[0].id);
  reading(multi, multi.versionId, { completedAt: '2026-11-26T00:00:00.000Z', updated: '2026-11-30T00:00:00.000Z' });
  reading(papers[5], papers[5].versionId, { status: 'failed', updated: '2026-11-29T00:00:00.000Z' });
  reading(papers[5], papers[5].versionId, { mode: 'feedback', updated: '2026-11-29T00:00:00.000Z' });
  reading(failedOnly, failedOnly.versionId, { status: 'failed' });
  const table = await (await post('method-tables', { title: 'Bounded search' })).json();
  const root = 'method-tables/' + table.id;
  const endpoint = root + '/all-read';
  const connection = await (await post('connections', { provider: 'codex', model: 'full' })).json();
  const selection = await (await request(endpoint)).json();
  assert.equal(selection.length, 16);
  assert.ok(selection.every(paper => paper.id !== unread.id && paper.id !== failedOnly.id));
  const choice = selection.find(paper => paper.id === multi.id);
  assert.equal(choice.versionId, multi.versions[0].id, 'use reading completion order, independent of import and edit order');
  assert.ok(choice.versions.some(version => version.id === multi.versionId));
  const submitted = selection.filter(paper => paper.id !== papers[15].id)
    .map(({ id, versionId }) => ({ id, versionId: id === multi.id ? multi.versionId : versionId }));
  const input = { papers: submitted, connectionId: connection.id, topicScope: 'Bound the search space.' };
  assert.equal((await post(root + '/candidates', input)).status, 400, 'manual selection retains its limit');
  assert.equal((await post(endpoint, { ...input, papers: [{ id: unread.id, versionId: unread.versionId }] })).status, 400);
  assert.equal((await post(endpoint, { ...input, papers: [submitted[0], submitted[0]] })).status, 400);
  const response = await post(endpoint, input);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const first = await stream.read();
  const firstProgress = JSON.parse(first.value);
  assert.equal(firstProgress.type, 'progress');
  assert.equal(firstProgress.current, 1);
  assert.equal(firstProgress.total, 15);
  assert.equal(firstProgress.batches, 2);
  assert.equal(library.get('methodDrafts', table.id), undefined);
  assert.equal((await post(endpoint, input)).status, 409);
  releaseFirstPaper.resolve();
  let rest = '';
  for (let chunk = await stream.read(); !chunk.done; chunk = await stream.read()) rest += chunk.value;
  const events = rest.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.filter(event => event.phase === 'reviewing').map(event => event.batch), [1, 2]);
  const results = events.filter(event => event.type === 'result');
  assert.equal(results.length, 1);
  assert.equal(events.at(-1), results[0]);
  const { draft } = results[0];
  assert.equal(draft.rows.length, 11);
  assert.equal(draft.outcomes.length, submitted.length);
  assert.deepEqual(draft.outcomes.map(({ paper }) => paper.versionId), submitted.map(paper => paper.versionId));
  const outcomes = Object.fromEntries(draft.outcomes.map(outcome => [outcome.paper.title, outcome]));
  assert.equal(outcomes['Paper 0'].status, 'failed');
  assert.equal(outcomes['Paper 1'].status, 'no_match');
  assert.equal(outcomes['Paper 2'].status, 'no_match');
  assert.equal(outcomes['Paper 3'].status, 'failed');
  assert.equal(outcomes['Paper 3'].count, 1);
  assert.equal(outcomes['Paper 4'].status, 'no_match');
  assert.equal(outcomes['Paper 5'].paper.versionId, multi.versionId);
  assert.deepEqual(calls.flatMap((item, index) => item.review ? [index] : []), [12, 16]);
  assert.ok(draft.rows.some(row => row.paper.title === 'Paper 14'), 'retain candidates from the final batch');
  assert.ok(draft.rows.every(row => row.topicEvidence[0]?.page === 1 &&
    row.topicEvidence[0]?.versionId === row.paper.versionId));
  assert.deepEqual((await (await request(root)).json()).rows, [], 'preview does not change the table');
  const picked = [draft.rows[0], draft.rows.at(-1)];
  const applied = await (await post(root + '/apply', { token: draft.token, items: picked.map(row => ({ id: row.id })) })).json();
  assert.deepEqual(applied.rows.map(row => row.id), picked.map(row => row.id));

  failLastReview = true;
  const failedReview = await post(endpoint, input);
  const retried = (await failedReview.text()).trim().split('\n').map(line => JSON.parse(line)).at(-1).draft;
  assert.equal(retried.rows.length, 8);
  assert.equal(retried.outcomes.find(outcome => outcome.paper.title === 'Paper 14').status, 'failed');
  assert.ok(retried.rows.every(row => draft.rows.some(previous => previous.paper.paperId === row.paper.paperId)));
});

test('a reading highlight is stored on its reading record and restored after reload', async t => {
  const quote = '阅读高亮落在这段正文里';
  const passage = `前文。${quote}。中段。${quote}。后文。`;
  const second = passage.lastIndexOf(quote);
  assert.deepEqual(locateHighlight(passage, {
    quote, prefix: passage.slice(second - 4, second), suffix: passage.slice(second + quote.length, second + quote.length + 3),
    start: passage.indexOf(quote), end: passage.indexOf(quote) + quote.length,
  }), [second, second + quote.length]);
  assert.deepEqual(locateHighlight('abc阅读高亮xyz', { quote: '阅读高亮', prefix: 'abc', suffix: 'xyz', start: 0, end: 4 }), [3, 7]);

  const directory = await mkdtemp(join(tmpdir(), 'papermaster-highlight-'));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const paperId = randomUUID();
  const versionId = randomUUID();
  const jobA = randomUUID();
  const jobB = randomUUID();
  const markdown = `前文。${quote}。后文保持不变。`;
  const start = markdown.indexOf(quote);
  const section = { key: 'overview', title: '论文速览', markdown };
  const library = await openLibrary(directory);
  library.put('papers', { id: paperId, title: '阅读高亮示例', versionId, versions: [{ id: versionId, name: 'v1.pdf', pages: 1 }], repos: [] });
  for (const id of [jobA, jobB]) {
    library.put('jobs', { id, mode: 'deep', status: 'completed', updated: '2026-11-26T00:00:00.000Z',
      references: [{ id: paperId, versionId }], sections: [{ ...section }] });
  }
  library.close();

  app = await createApp({ directory });
  let token = (await (await fetch(app.url + '/api/session')).json()).token;
  async function request(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { 'X-PaperMaster-Session': token, ...(json !== undefined && { 'content-type': 'application/json' }) },
      ...(json !== undefined && { body: JSON.stringify(json) }) });
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
    return result;
  }
  const anchor = { section: 'overview', color: 'amber', quote, prefix: markdown.slice(0, start), suffix: markdown.slice(start + quote.length), start, end: start + quote.length };
  const created = await request('jobs/' + jobA + '/highlights', { method: 'POST', json: anchor, status: 201 });
  assert.equal(created.jobId, jobA);
  assert.equal(created.section, 'overview');
  assert.equal(created.color, 'amber');
  assert.equal(created.quote, quote);
  assert.equal(created.prefix, anchor.prefix);
  assert.equal(created.suffix, anchor.suffix);
  assert.equal(created.start, start);
  assert.equal(created.end, start + quote.length);
  assert.match(created.id, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
  assert.match(created.created, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(await request('jobs/' + jobA + '/highlights'), [created]);
  assert.deepEqual(await request('jobs/' + jobB + '/highlights'), []);
  await request('jobs/' + jobA + '/highlights', { method: 'POST', json: { ...anchor, quote: '不在正文中的句子', start: 0, end: '不在正文中的句子'.length }, status: 400 });
  assert.equal(Object.hasOwn(await request('jobs/' + jobA), 'highlights'), false);

  await app.close();
  const stored = await openLibrary(directory);
  try {
    assert.deepEqual(stored.get('highlights', created.id), created);
    assert.deepEqual(stored.all('highlights').map(item => item.jobId), [jobA]);
    assert.equal(Object.hasOwn(stored.get('jobs', jobA), 'highlights'), false);
  } finally { stored.close(); }

  app = await createApp({ directory });
  token = (await (await fetch(app.url + '/api/session')).json()).token;
  assert.deepEqual(await request('jobs/' + jobA + '/highlights'), [created]);
  const other = await request('jobs/' + jobB + '/highlights', {
    method: 'POST', json: { ...anchor, color: 'blue' }, status: 201,
  });
  assert.equal(other.jobId, jobB);
  assert.equal(other.color, 'blue');
  assert.notEqual(other.id, created.id);
  assert.deepEqual(await request('jobs/' + jobA + '/highlights'), [created]);
  assert.deepEqual(await request('jobs/' + jobB + '/highlights'), [other]);
});

test('a highlight annotation stays on its highlight until the reader confirms it into the main note', async t => {
  const quote = '这段原文会被摘录';
  const otherQuote = '另一处只做阅读高亮';
  const draft = '批注草稿甲';
  const revised = '批注修订乙';
  const unconfirmed = '尚未再次确认的批注丙';
  const markdown = `前文。${quote}。中间。${otherQuote}。后文。`;
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-annotation-'));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const paperId = randomUUID();
  const versionId = randomUUID();
  const jobA = randomUUID();
  const jobB = randomUUID();
  const section = { key: 'overview', title: '论文速览', markdown };
  const library = await openLibrary(directory);
  library.put('papers', { id: paperId, title: '批注论文', versionId, versions: [{ id: versionId, name: 'v1.pdf', pages: 1 }], repos: [] });
  for (const id of [jobA, jobB]) {
    library.put('jobs', { id, mode: 'deep', status: 'completed', updated: '2026-11-26T00:00:00.000Z',
      references: [{ id: paperId, versionId }], sections: [{ ...section }] });
  }
  library.close();
  await mkdir(join(directory, 'papers', paperId), { recursive: true });

  function anchor(text, color) {
    const start = markdown.indexOf(text);
    return { section: 'overview', color, quote: text, prefix: markdown.slice(Math.max(0, start - 8), start),
      suffix: markdown.slice(start + text.length, start + text.length + 8), start, end: start + text.length };
  }

  app = await createApp({ directory });
  let token = (await (await fetch(app.url + '/api/session')).json()).token;
  async function request(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { 'X-PaperMaster-Session': token, ...(json !== undefined && { 'content-type': 'application/json' }) },
      ...(json !== undefined && { body: JSON.stringify(json) }) });
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
    return result;
  }

  const created = await request('jobs/' + jobA + '/highlights', { method: 'POST', json: anchor(quote, 'amber'), status: 201 });
  assert.equal(Object.hasOwn(created, 'annotation'), false);
  const bare = await request('jobs/' + jobA + '/highlights', { method: 'POST', json: anchor(otherQuote, 'green'), status: 201 });
  assert.equal(Object.hasOwn(bare, 'annotation'), false);
  const before = await request('papers/' + paperId + '/note');
  assert.equal(before.markdown.includes(draft), false);
  assert.equal(before.markdown.includes('高亮批注'), false);

  const saved = await request('jobs/' + jobA + '/highlights/' + created.id, { method: 'PATCH', json: { annotation: draft } });
  assert.deepEqual(Object.keys(saved.annotation).sort(), ['text', 'updated']);
  assert.equal(saved.annotation.text, draft);
  assert.match(saved.annotation.updated, /^\d{4}-\d{2}-\d{2}T/);
  const { annotation, ...storedHighlight } = saved;
  assert.deepEqual(storedHighlight, created);
  assert.equal((await request('papers/' + paperId + '/note')).markdown.includes(draft), false);
  assert.equal(Object.hasOwn(await request('jobs/' + jobA), 'highlights'), false);
  await request('jobs/' + jobB + '/highlights/' + created.id, { method: 'PATCH', json: { annotation: '不属于这条阅读记录' }, status: 404 });
  await request('jobs/' + jobA + '/highlights/' + bare.id + '/note', { method: 'POST', json: {}, status: 400 });
  assert.equal((await request('papers/' + paperId + '/note')).markdown.includes('高亮批注'), false);

  await app.close();
  const stored = await openLibrary(directory);
  try {
    assert.equal(stored.get('highlights', created.id).annotation.text, draft);
    assert.equal(Object.hasOwn(stored.get('jobs', jobA), 'highlights'), false);
    assert.equal(Object.hasOwn(stored.get('highlights', bare.id), 'annotation'), false);
  } finally { stored.close(); }

  app = await createApp({ directory });
  token = (await (await fetch(app.url + '/api/session')).json()).token;
  const reloaded = (await request('jobs/' + jobA + '/highlights')).find(item => item.id === created.id);
  assert.equal(reloaded.annotation.text, draft);
  assert.equal(reloaded.annotation.updated, saved.annotation.updated);
  const edited = await request('jobs/' + jobA + '/highlights/' + created.id, { method: 'PATCH', json: { annotation: revised } });
  assert.equal(edited.annotation.text, revised);
  assert.notEqual(edited.annotation.updated, saved.annotation.updated);
  const stillPrivate = await request('papers/' + paperId + '/note');
  assert.equal(stillPrivate.markdown.includes(draft), false);
  assert.equal(stillPrivate.markdown.includes(revised), false);

  const noted = await request('jobs/' + jobA + '/highlights/' + created.id + '/note', { method: 'POST', json: {} });
  const marker = '<!-- papermaster:highlight:' + created.id + ' -->';
  const href = `/?paper=${paperId}&job=${jobA}&chapter=overview&highlight=${created.id}`;
  assert.equal(noted.markdown.includes(draft), false);
  assert.ok(noted.markdown.includes(revised));
  assert.ok(noted.markdown.includes('> ' + quote));
  assert.ok(noted.markdown.includes('[阅读位置 · 论文速览](' + href + ')'));
  assert.equal(noted.markdown.split(marker).length - 1, 1);
  assert.equal((await request('papers/' + paperId + '/note')).markdown, noted.markdown);

  const pending = await request('jobs/' + jobA + '/highlights/' + created.id, { method: 'PATCH', json: { annotation: unconfirmed } });
  assert.equal(pending.annotation.text, unconfirmed);
  const afterEdit = await request('papers/' + paperId + '/note');
  assert.equal(afterEdit.markdown.includes(unconfirmed), false);
  assert.ok(afterEdit.markdown.includes(revised));

  const cleared = await request('jobs/' + jobA + '/highlights/' + created.id, { method: 'PATCH', json: { annotation: '' } });
  assert.equal(Object.hasOwn(cleared, 'annotation'), false);
  assert.equal(cleared.quote, quote);
  const kept = await request('papers/' + paperId + '/note');
  assert.ok(kept.markdown.includes(revised));
  assert.equal(kept.markdown.includes(unconfirmed), false);
  assert.equal((await request('jobs/' + jobA + '/highlights')).some(item => item.id === cleared.id && !Object.hasOwn(item, 'annotation')), true);
  await request('jobs/' + jobB + '/highlights/' + cleared.id, { method: 'DELETE', status: 404 });
  const removed = await request('jobs/' + jobA + '/highlights/' + cleared.id, { method: 'DELETE' });
  assert.equal(removed.id, cleared.id);
  assert.equal((await request('jobs/' + jobA + '/highlights')).some(item => item.id === cleared.id), false);
  const noteAfterDelete = await request('papers/' + paperId + '/note');
  assert.ok(noteAfterDelete.markdown.includes(revised));
  assert.ok(noteAfterDelete.markdown.includes(href));
});

test('a fresh data directory has no preset papers and an existing library still opens', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-empty-'));
  const otherDirectory = await mkdtemp(join(tmpdir(), 'papermaster-empty-other-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  t.after(() => rm(otherDirectory, { recursive: true, force: true, maxRetries: 3 }));
  let paper;
  const app = await createApp({ directory });
  const other = await createApp({ directory: otherDirectory });
  try {
    const headers = await sessionHeaders(app);
    const otherHeaders = await sessionHeaders(other);
    const empty = await (await fetch(app.url + '/api/library', { headers })).json();
    assert.deepEqual(empty.papers, []);
    assert.deepEqual(empty.jobs, []);
    assert.equal(empty.firstReadingSkipped, false);
    assert.deepEqual(await readdir(join(directory, 'papers')), []);

    const skipped = await fetch(app.url + '/api/settings/first-reading', {
      method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ skipped: true }),
    });
    assert.equal(skipped.status, 200);
    assert.deepEqual(await skipped.json(), { skipped: true });
    assert.equal((await (await fetch(app.url + '/api/library', { headers })).json()).firstReadingSkipped, true);
    const separate = await (await fetch(other.url + '/api/library', { headers: otherHeaders })).json();
    assert.equal(separate.firstReadingSkipped, false);
    assert.deepEqual(separate.papers, []);
    assert.deepEqual(separate.jobs, []);

    const uploaded = await fetch(app.url + '/api/papers?name=owned.pdf', {
      method: 'POST', headers: { ...headers, 'content-type': 'application/pdf' },
      body: pdf('Owned Paper', 'A reader-owned paper explains one concrete method, the input it expects, and the result it reports.'),
    });
    assert.equal(uploaded.status, 201);
    paper = await uploaded.json();
    const current = await (await fetch(app.url + '/api/papers/' + paper.id + '/note', { headers })).json();
    const saved = await fetch(app.url + '/api/papers/' + paper.id + '/note', {
      method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ markdown: '# 主笔记\n\n已有阅读成果应当保留。', revision: current.revision }),
    });
    assert.equal(saved.status, 200);
  } finally { await app.close(); await other.close(); }

  const stored = await openLibrary(directory);
  try {
    stored.put('jobs', {
      id: randomUUID(), mode: 'skim', status: 'completed', formatVersion: 2, connectionId: 'kept',
      references: [{ id: paper.id, versionId: paper.versionId }],
      sections: [{ key: 'skim', title: '论文全貌', markdown: '已有阅读记录' }],
      created: new Date().toISOString(), updated: new Date().toISOString(),
    });
  } finally { stored.close(); }

  const reopened = await createApp({ directory });
  try {
    const headers = await sessionHeaders(reopened);
    const library = await (await fetch(reopened.url + '/api/library', { headers })).json();
    assert.equal(library.firstReadingSkipped, true);
    assert.equal(library.papers.length, 1);
    assert.equal(library.papers[0].id, paper.id);
    assert.equal(library.papers[0].title, paper.title);
    assert.equal(library.jobs.length, 1);
    assert.equal(library.jobs[0].status, 'completed');
    const job = await (await fetch(reopened.url + '/api/jobs/' + library.jobs[0].id, { headers })).json();
    assert.equal(job.sections[0].markdown, '已有阅读记录');
    const note = await (await fetch(reopened.url + '/api/papers/' + paper.id + '/note', { headers })).json();
    assert.match(note.markdown, /已有阅读成果应当保留/);
    assert.deepEqual((await readdir(join(directory, 'papers'))).filter(name => name !== paper.id), []);
  } finally { await reopened.close(); }

  const otherAgain = await createApp({ directory: otherDirectory });
  try {
    const headers = await sessionHeaders(otherAgain);
    const library = await (await fetch(otherAgain.url + '/api/library', { headers })).json();
    assert.equal(library.firstReadingSkipped, false);
    assert.deepEqual(library.papers, []);
    assert.deepEqual(library.jobs, []);
  } finally { await otherAgain.close(); }
});

async function sessionHeaders(app) {
  const { token } = await (await fetch(app.url + '/api/session')).json();
  return { 'x-papermaster-session': token };
}

test('skim reveals a resumable draft before model completion and replaces it in place', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-skim-'));
  const streams = [];
  let graphCalls = 0;
  const remoteFetch = async (url, { signal, body }) => {
    if (JSON.parse(body).input.includes('组件：graph ·')) {
      graphCalls++;
      const step = { why: 'Rank candidates', input: 'Candidates', operation: 'Apply a bounded score', output: 'Ranked candidates' };
      return fixtureStream(url, {
        intro: 'Rank candidates and select the highest score.',
        nodes: [{ ...step, id: 'rank', title: 'Rank' }, { ...step, id: 'select', title: 'Select', stage: 1 }],
        edges: [{ from: 'rank', to: 'select' }],
      });
    }
    return new Response(new ReadableStream({
      start(controller) {
        const stream = {
          send: event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n')),
          end: () => controller.close(),
          signal,
        };
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        streams.push(stream);
      },
    }));
  };
  const vault = { async set() {}, async get() { return 'fixture-key'; } };
  let app = await createApp({ directory, remoteFetch, vault });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  let headers = await sessionHeaders(app);
  async function call(path, { json, expected = 200, body = undefined, requestHeaders = {} } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method: json || body ? 'POST' : 'GET',
      headers: { ...headers, ...requestHeaders, ...(json && { 'content-type': 'application/json' }) },
      body: json ? JSON.stringify(json) : body,
    });
    const value = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(value));
    return value;
  }
  const paper = await call('papers?name=skim.pdf', {
    body: pdf('Skim paper', 'This article measures the effect of a bounded scoring algorithm on a selection task.\nThe experiment compares two scoring methods with equal compute budgets and reports accuracy.'),
    requestHeaders: { 'content-type': 'application/pdf' }, expected: 201,
  });
  const connection = await call('connections', {
    json: { provider: 'openai', model: 'fixture', key: 'fixture-key' }, expected: 201,
  });
  const started = await call('jobs', {
    json: { mode: 'skim', papers: [{ id: paper.id }], connectionId: connection.id, interactive: true }, expected: 202,
  });
  const path = 'jobs/' + started.id;
  const resume = () => call(path + '/resume', { json: {}, expected: 202 });
  async function until(read, matches) {
    for (let i = 0; i < 100; i++) {
      const value = await read();
      if (matches(value)) return value;
      await delay(20);
    }
    assert.fail('Timed out waiting for the skim snapshot');
  }
  const nextStream = index => until(() => streams[index], Boolean);
  const delta = (stream, text) => stream.send({ type: 'response.output_text.delta', delta: text });
  const snapshot = matches => until(() => call(path), matches);

  const first = await nextStream(0);
  delta(first, '```json\n{"metadata":{"markdown":"hidden"},"mark');
  delta(first, 'down":"First paragraph with a split escape: \\u');
  const initial = await snapshot(job => job.draft?.markdown.startsWith('First paragraph'));
  assert.deepEqual(initial.sections, []);
  assert.equal(initial.completedSteps, 1);
  const graph = initial.interaction.components.graph;
  assert.equal(graph.status, 'ready');
  assert.deepEqual(initial.draft, { key: 'skim', title: '论文全貌', markdown: 'First paragraph with a split escape: ' });
  assert.equal(initial.status, 'running');
  delta(first, '4e2d\\n\\nA second paragraph.\\n\\n$$\\nx');
  const progress = await snapshot(job => job.draft?.markdown.endsWith('A second paragraph.'));
  assert.equal(progress.draft.markdown, 'First paragraph with a split escape: 中\n\nA second paragraph.');
  headers = await sessionHeaders(app);
  assert.deepEqual(await call(path), progress);
  assert.equal(streams.length, 1);

  const stopped = await call(path + '/stop', { json: {} });
  assert.equal(stopped.status, 'cancelled');
  assert.deepEqual(stopped.draft, progress.draft);
  assert.deepEqual(stopped.interaction.components.graph, graph);
  assert.equal(first.signal.aborted, true);
  assert.deepEqual((await resume()).draft, stopped.draft);
  await call(path + '/resume', { json: {}, expected: 409 });
  const second = await nextStream(1);
  delta(second, '{"markdown":"Second attempt draft.');
  second.end();
  const failed = await snapshot(job => job.status === 'failed');
  assert.equal(failed.errorCode, 'model_stream');
  assert.equal(failed.draft.markdown, 'Second attempt draft.');
  assert.deepEqual(failed.interaction.components.graph, graph);

  await resume();
  const third = await nextStream(2);
  delta(third, '{"markdown":"Draft saved before service shutdown.');
  await snapshot(job => job.draft?.markdown.startsWith('Draft saved'));
  await app.close();
  app = await createApp({ directory, remoteFetch, vault });
  headers = await sessionHeaders(app);
  const interrupted = await call(path);
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(interrupted.draft.markdown, 'Draft saved before service shutdown.');
  assert.equal(streams.length, 3);

  await resume();
  const fourth = await nextStream(3);
  const opening = 'Final chapter costs $50.\n\n实验成本为 ';
  const finalMarkdown = opening + '$50。\n\n用 $\\badReadingCommand{x}$ 评分，分数越大排名越高。\n\nOne copy.';
  const simulation = {
    title: 'Distance', latex: 'r=\\sqrt{x^2+y^2}', objective: 'Measure a displacement',
    prediction: 'What changes as x grows?', explanation: 'Length is the norm of the displacement.',
    inputs: [{ id: 'x', label: 'Horizontal', min: -5, max: 5, value: 3, step: 1 }],
    steps: [{ id: 'p', expr: ['vec', 'x', 4] }, { id: 'r', expr: ['norm', 'p'] }],
    outputs: ['r'], curve: { input: 'x', output: 'r' },
  };
  const modelJson = JSON.stringify({ markdown: finalMarkdown + '\n\n| Incomplete | Table |', summary: 'Final summary', simulation });
  const amountStart = modelJson.indexOf('$50。');
  delta(fourth, modelJson.slice(0, amountStart));
  await snapshot(job => job.draft?.markdown === opening);
  delta(fourth, modelJson.slice(amountStart));
  const validated = opening + '$50。\n\n用 〔公式未能显示〕 评分，分数越大排名越高。\n\nOne copy.';
  await snapshot(job => job.draft?.markdown === validated);
  fourth.send({ type: 'response.completed' });
  fourth.end();
  const result = await snapshot(job => job.status === 'completed');
  assert.equal(result.id, started.id);
  assert.equal(result.draft, undefined);
  assert.equal(result.completedSteps, 2);
  assert.deepEqual(result.interaction.components.graph, graph);
  assert.deepEqual(result.sections.map(({ key, markdown }) => ({ key, markdown })),
    [{ key: 'skim', markdown: validated }]);
  assert.deepEqual(result.sections[0].simulation.curve, simulation.curve);
  assert.deepEqual(result.sections[0].simulation.steps.map(step => step.expr), simulation.steps.map(step => step.expr));
  assert.equal(streams.length, 4);
  assert.equal(graphCalls, 1);
});

test('related papers are generated manually from completed deep reads and retain evidence for both exact versions', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-relationships-'));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  const centerQuote = 'We prune the search tree using bounds to solve minimal route planning.';
  const mechanismQuote = 'The optimizer prunes its search tree using bounds to select a feasible design.';
  const problemQuote = 'For minimal route planning, we solve a linear program over feasible routes.';
  const keywordQuote = 'We collect route planning surveys to document which topics appear in the literature.';
  const earlierQuote = 'This earlier version searches candidate routes randomly without pruning.';
  const prose = 'The following sections describe the implementation, evaluation data and limitations of the approach.';
  let phase = 'bad-review';
  let modelCalls = 0;
  const rejected = [];
  const began = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  const codex = {
    async generate({ model, prompt }) {
      assert.equal(model, 'relationships-model');
      if (!prompt.startsWith('Task: PaperMaster related') && !prompt.startsWith('Task: PaperMaster relationship')) {
        return { text: JSON.stringify({ markdown: 'Methods and evidence for the paper.' }) };
      }
      modelCalls += 1;
      const input = JSON.parse(prompt.split('\n\n').at(-1));
      if (prompt.includes('candidate screening')) {
        return { text: JSON.stringify({ candidateIds: phase === 'retry' ? [] : null }) };
      }
      if (input.proposals) {
        if (phase === 'bad-review') return { text: '{"decisions":[]}' };
        const decisions = input.proposals.map(proposal => {
          const supported = proposal.candidate.title !== 'Keyword paper';
          if (!supported) rejected.push(proposal.candidate.paperId);
          return { id: proposal.id, supported };
        });
        return { text: JSON.stringify({ decisions }) };
      }
      if (phase === 'empty') return { text: '{"relations":[]}' };
      if (phase === 'generate') {
        began.resolve();
        await proceed.promise;
      }
      assert.equal(input.center.paper.version, '2601.12001v2');
      const side = ({ paper }, quote) => ({ paperId: paper.paperId, versionId: paper.versionId, page: 1, quote });
      const relations = input.candidates.flatMap(candidate => {
        const center = side(input.center, centerQuote);
        const relation = (kind, reason, quote) => ({ kind, reason, center, candidate: side(candidate, quote) });
        if (candidate.paper.title === 'Mechanism paper') {
          assert.equal(candidate.paper.version, '2601.12002v1');
          const valid = relation('shared_mechanism', 'Both papers prune a search tree with bounds.', mechanismQuote);
          return [
            { ...valid, reason: 'Wrong center version', center: { ...center, quote: earlierQuote } },
            { ...valid, reason: 'Wrong candidate version', candidate: { ...valid.candidate, versionId: mechanismLatest.versionId } },
            { ...valid, reason: 'Wrong candidate quote', candidate: { ...valid.candidate, quote: earlierQuote } },
            { ...valid, reason: 'Wrong candidate page', candidate: { ...valid.candidate, page: 2 } },
            { ...valid, reason: 'Missing center evidence', center: undefined },
            valid, valid,
          ];
        }
        if (candidate.paper.title === 'Problem paper') {
          return [relation('same_problem_different_methods',
            'Both solve minimal route planning, using bounded tree search and linear programming respectively.', problemQuote)];
        }
        assert.equal(candidate.paper.title, 'Keyword paper');
        return [
          relation('keyword_only', 'Both mention route planning.', keywordQuote),
          relation('shared_mechanism', 'The papers share a route planning mechanism.', keywordQuote),
        ];
      });
      return { text: JSON.stringify({ relations }) };
    },
  };
  app = await createApp({ directory, codex });
  let headers = await sessionHeaders(app);
  async function request(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method, headers: { ...headers, ...(json && { 'content-type': 'application/json' }) },
      body: json && JSON.stringify(json),
    });
    assert.equal(response.status, status, path);
    return response.json();
  }
  async function upload(title, arxiv, quote) {
    const bytes = pdf(title, (arxiv ? 'arXiv:' + arxiv + '\n' : '') + quote + '\n' + prose);
    const response = await fetch(app.url + '/api/papers?name=' + encodeURIComponent(title + '.pdf'), {
      method: 'POST', headers: { ...headers, 'content-type': 'application/pdf' }, body: bytes,
    });
    assert.equal(response.status, 201);
    return { ...await response.json(), bytes };
  }
  const centerOld = await upload('Center paper', '2601.12001v1', earlierQuote);
  const center = await upload('Center paper', '2601.12001v2', centerQuote);
  const mechanism = await upload('Mechanism paper', '2601.12002v1', mechanismQuote);
  const mechanismLatest = await upload('Mechanism paper', '2601.12002v2', earlierQuote);
  const problem = await upload('Problem paper', null, problemQuote);
  const keyword = await upload('Keyword paper', null, keywordQuote);
  const skimmed = await upload('Skimmed paper', null, mechanismQuote);
  const interrupted = await upload('Interrupted paper', null, mechanismQuote);
  const connection = await request('connections', {
    method: 'POST', status: 201, json: { provider: 'codex', model: 'relationships-model' },
  });
  const stored = await openLibrary(directory);
  try {
    const record = (paper, mode, status, day) => stored.put('jobs', {
      id: randomUUID(), mode, status, updated: '2026-11-' + day + 'T00:00:00.000Z',
      references: [{ id: paper.id, versionId: paper.versionId }],
      sections: [{ key: 'mechanism', title: 'Method', markdown: 'A paper method description.' }],
    });
    record(centerOld, 'deep', 'completed', 15);
    record(center, 'deep', 'completed', 16);
    record(mechanism, 'deep', 'completed', 17);
    record(mechanismLatest, 'deep', 'interrupted', 18);
    record(problem, 'deep', 'completed', 18);
    record(keyword, 'deep', 'completed', 19);
    record(skimmed, 'skim', 'completed', 20);
    record(interrupted, 'deep', 'interrupted', 21);
  } finally {
    stored.close();
  }
  const path = 'papers/' + center.id + '/relationships';
  const input = { connectionId: connection.id, versionId: center.versionId };
  const post = (json = input, status = 200) => request(path, { method: 'POST', json, status });
  assert.equal((await request(path)).snapshot, null);
  const ineligible = await request('papers/' + interrupted.id + '/relationships');
  assert.equal(ineligible.center, null);
  assert.equal(ineligible.snapshot, null);
  assert.equal(ineligible.generating, false);
  assert.equal((await post({ ...input, versionId: randomUUID() }, 409)).code, 'reading_version_changed');
  assert.equal(modelCalls, 0);
  assert.equal((await post(input, 502)).code, 'invalid_model_output');
  assert.equal((await request(path)).snapshot, null);
  phase = 'generate';
  const generating = post();
  try {
    await Promise.race([began.promise, generating.then(() => assert.fail('Generation finished before the model was called'))]);
    assert.equal((await request(path)).generating, true);
    assert.equal((await post(input, 409)).code, 'relationships_generating');
  } finally {
    proceed.resolve();
  }
  const graph = await generating;
  assert.equal(graph.center.versionId, center.versionId);
  assert.deepEqual(rejected, [keyword.id]);
  assert.equal(graph.edges.length, 2);
  const mechanismEdge = graph.edges.find(edge => edge.kind === 'shared_mechanism');
  const problemEdge = graph.edges.find(edge => edge.kind === 'same_problem_different_methods');
  assert.equal(mechanismEdge.reason, 'Both papers prune a search tree with bounds.');
  assert.equal(mechanismEdge.center.quote, centerQuote);
  assert.equal(mechanismEdge.candidate.quote, mechanismQuote);
  assert.equal(problemEdge.candidate.versionId, problem.versionId);
  assert.equal(problemEdge.candidate.quote, problemQuote);
  for (const [side, paper] of [[mechanismEdge.center, center], [mechanismEdge.candidate, mechanism]]) {
    assert.equal(side.paperId, paper.id);
    assert.equal(side.versionId, paper.versionId);
    assert.equal(side.page, 1);
    const response = await fetch(app.url + '/api/papers/' + side.paperId + '/pdf/' + side.versionId, { headers });
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), paper.bytes);
  }
  const completedCalls = modelCalls;
  assert.deepEqual(await post(), graph);
  assert.equal(modelCalls, completedCalls);
  phase = 'empty';
  const empty = await request('papers/' + keyword.id + '/relationships', {
    method: 'POST', json: { ...input, versionId: keyword.versionId },
  });
  assert.deepEqual(empty.edges, []);
  await app.close();
  app = await createApp({ directory, codex });
  headers = await sessionHeaders(app);
  assert.deepEqual((await request(path)).snapshot, graph);
  assert.deepEqual((await request('papers/' + keyword.id + '/relationships')).snapshot, empty);
  const keywordPath = 'papers/' + keyword.id + '/relationships';
  const beforeNewVersion = modelCalls;
  const job = await request('jobs', { method: 'POST', status: 202, json: { mode: 'deep',
    papers: [{ id: mechanismLatest.id, versionId: mechanismLatest.versionId }], connectionId: connection.id } });
  async function waitFor(path, check) {
    for (let i = 0; i < 100; i++) {
      const value = await request(path);
      if (check(value)) return value;
      await delay(20);
    }
    assert.fail('Timed out waiting for ' + path);
  }
  await waitFor('jobs/' + job.id, value => value.status === 'completed');
  const stale = await request(keywordPath);
  assert.equal(stale.autoUpdate, false);
  assert.equal(stale.status, 'pending');
  assert.deepEqual(stale.snapshot.edges, []);
  assert.equal(stale.updates.length, 1);
  assert.equal(stale.updates[0].paper.versionId, mechanismLatest.versionId);
  assert.equal(stale.neighbors.find(item => item.paper.paperId === mechanism.id).paper.versionId, mechanismLatest.versionId);
  assert.equal(modelCalls, beforeNewVersion);
  const historical = await request(keywordPath + '?peer=' + mechanism.id + ':' + mechanism.versionId);
  assert.equal(historical.status, 'ready');
  assert.deepEqual(historical.updates, []);
  const update = () => request('papers/' + mechanism.id + '/relationships/update', { method: 'POST', status: 202,
    json: { connectionId: connection.id, versionId: mechanismLatest.versionId, against: stale.center } });
  await update();
  await waitFor(keywordPath, value => value.updates.some(item => item.status === 'failed'));
  phase = 'retry';
  await update();
  const checked = await waitFor(keywordPath, value => value.status === 'ready');
  assert.deepEqual(checked.snapshot.edges, []);
  assert.deepEqual(checked.updates, []);
});

test('deep reading streams a mixed chapter and retries just its invalid card', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-deep-stream-'));
  const calls = [];
  const streams = new Map();
  const node = { why: 'Explain the score', input: 'Input', operation: 'Compute a score', output: 'Score' };
  const graph = { title: 'Scoring flow', intro: 'Compare the scores.', nodes: [
    { ...node, id: 'first', title: 'Score' }, { ...node, id: 'second', title: 'Select' },
  ], edges: [{ from: 'first', to: 'second' }] };
  function controlled(key, signal) {
    return new Response(new ReadableStream({
      start(controller) {
        const send = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
        streams.set(key, {
          delta: delta => send({ type: 'response.output_text.delta', delta }),
          finish() {
            send({ type: 'response.completed' });
            controller.close();
          },
          signal,
        });
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }));
  }
  const remoteFetch = async (url, { signal, body }) => {
    const prompt = JSON.parse(body).input;
    const component = /组件：(\w+) ·/.exec(prompt)?.[1];
    const chapter = /当前小节：([^。]+)/.exec(prompt)?.[1];
    calls.push(component || chapter);
    if (component === 'graphDetail') return controlled('card-' + calls.filter(key => key === component).length, signal);
    if (component === 'graph') return fixtureStream(url, { unavailable: 'No overview graph' });
    if (component?.startsWith('formula')) {
      const scale = component === 'formula' ? 2 : 3;
      return fixtureStream(url, {
        title: 'Score multiplier ' + scale, latex: 'y=' + scale + 'x', objective: 'Vary the score',
        prediction: 'Predict the output', explanation: 'The input is scaled.',
        inputs: [{ id: 'x', label: 'Input', min: 0, max: 2, value: 1, step: .1 }],
        steps: [{ id: 'y', expr: ['mul', 'x', scale] }], outputs: ['y'], bars: ['y'],
      });
    }
    if (chapter === '方法与关键公式') {
      return controlled('chapter-' + calls.filter(key => key === chapter).length, signal);
    }
    return fixtureStream(url, { markdown: 'A completed chapter.' });
  };
  const vault = { async set() {}, async get() { return 'fixture-key'; } };
  let app = await createApp({ directory, remoteFetch, vault });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  let headers = await sessionHeaders(app);
  async function call(path, { json, expected = 200, pdfBytes } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method: json || pdfBytes ? 'POST' : 'GET',
      headers: { ...headers, ...(json && { 'content-type': 'application/json' }),
        ...(pdfBytes && { 'content-type': 'application/pdf' }) },
      body: json ? JSON.stringify(json) : pdfBytes,
    });
    const value = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(value));
    return value;
  }
  async function until(read, matches) {
    for (let i = 0; i < 100; i++) {
      const value = await read();
      if (matches(value)) return value;
      await delay(20);
    }
    assert.fail('Timed out waiting for the deep reading snapshot');
  }
  const paper = await call('papers?name=deep.pdf', { expected: 201,
    pdfBytes: pdf('Deep stream', 'This article compares bounded scoring algorithms on a candidate selection task.\nThe experiment compares scores under a fixed budget and reports accuracy for each method.') });
  const connection = await call('connections', { json: { provider: 'openai', model: 'fixture', key: 'fixture-key' }, expected: 201 });
  const { id } = await call('jobs', { json: {
    mode: 'deep', papers: [{ id: paper.id }], connectionId: connection.id, interactive: true,
  }, expected: 202 });
  const path = 'jobs/' + id;
  const snapshot = matches => until(() => call(path), matches);
  const nextStream = key => until(() => streams.get(key), Boolean);
  const encode = text => JSON.stringify(text).slice(1, -1);
  const introduction = 'My first paragraph.\n\n';
  const opening = introduction + 'The scoring function.\n\n$$\n';
  const first = await nextStream('chapter-1');
  first.delta('{"markdown":"' + encode(opening + 'y=\\frac{'));
  const early = await snapshot(job => job.draft?.markdown.includes('The scoring function.'));
  assert.equal(early.draft.markdown, opening.split('\n\n').slice(0, 2).join('\n\n'));
  assert.deepEqual(early.sections.map(section => section.key), ['overview']);
  assert.equal(early.status, 'running');
  await app.close();
  app = await createApp({ directory, vault, remoteFetch });
  headers = await sessionHeaders(app);
  const interrupted = await call(path);
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(first.signal.aborted, true);
  assert.deepEqual(interrupted.draft, early.draft);
  assert.equal(streams.size, 1);
  await call(path + '/resume', { json: {}, expected: 202 });

  const chapter = await nextStream('chapter-2');
  const formula = '$$\ny=\\frac{1}{2}\n$$';
  const table = '| Method | Score |\n| --- | ---: |\n| Baseline | 4 |';
  const marker = '[[FIGURE:graphDetail]]';
  const following = 'Prose after the card.';
  chapter.delta('{"markdown":"' + encode(introduction + formula + '\n\n| Method | Score |\n| ---'));
  const mathReady = await snapshot(job => job.draft?.markdown.includes(formula));
  assert.equal(mathReady.draft.markdown, introduction + formula);
  chapter.delta(encode(' | ---: |\n| Baseline |'));
  assert.equal((await call(path)).draft.markdown, mathReady.draft.markdown);
  const invalidFormula = '$$\n\\unknownMacro\n$$';
  const invalidTable = '| Broken | Table |\n| --- | --- |\n| Missing cell |';
  const lastParagraph = 'The method costs $50 per run.';
  chapter.delta(encode([' 4 |', marker, following, invalidFormula, invalidTable, lastParagraph].join('\n\n')));
  const inline = await snapshot(job => job.draft?.markdown.includes(following));
  assert.equal(inline.draft.markdown, [introduction.trim(), formula, table, marker, following].join('\n\n'));
  assert.equal(inline.interaction.components.graphDetail, undefined);
  chapter.delta('"');
  await snapshot(job => job.draft?.markdown.endsWith(lastParagraph));
  chapter.delta(',"summary":"A mixed chapter"}');
  chapter.finish();

  const card = await nextStream('card-1');
  card.delta('{"title":"Partial card","nodes":');
  const pending = await snapshot(job => job.interaction.components.graphDetail?.status === 'running');
  assert.equal(pending.draft, undefined);
  assert.equal(pending.interaction.components.graphDetail.data, undefined);
  const text = pending.sections.find(section => section.key === 'mechanism').markdown;
  assert.equal(text, [inline.draft.markdown, lastParagraph].join('\n\n'));
  card.delta('[]}');
  card.finish();
  const failed = await snapshot(job => job.status === 'completed');
  assert.equal(failed.interaction.components.graphDetail.status, 'failed');
  assert.equal(failed.interaction.components.graphDetail.data, undefined);
  assert.equal(failed.interaction.components.graph.status, 'failed');
  assert.equal(failed.interaction.components.formula.status, 'ready');
  const readyCards = Object.entries(failed.interaction.components).filter(([, value]) => value.status === 'ready');
  const beforeRetry = calls.length;
  const relationshipsPath = 'papers/' + paper.id + '/relationships';
  assert.equal((await call(relationshipsPath)).center?.versionId, paper.versionId);

  await call(path + '/component/graphDetail', { json: {}, expected: 202 });
  const retry = await nextStream('card-2');
  const retrying = await snapshot(job => job.interaction.components.graphDetail?.status === 'running');
  assert.deepEqual(retrying.sections, failed.sections);
  assert.equal((await call(relationshipsPath)).center?.versionId, paper.versionId);
  retry.delta(JSON.stringify(graph));
  retry.finish();
  const completed = await snapshot(job => job.status === 'completed');
  assert.deepEqual(completed.sections, failed.sections);
  assert.equal(completed.interaction.components.graphDetail.status, 'ready');
  assert.deepEqual(calls.slice(beforeRetry), ['graphDetail']);
  for (const [key, state] of readyCards) assert.deepEqual(completed.interaction.components[key], state);
  const note = await call(path + '/note');
  assert.equal(note.markdown.split(following).length, 2);
  assert.equal(note.markdown.split('Score multiplier 2').length, 2);
});

test('guided reading streams a pinned overview and preserves exercises, progress, route changes, and reports through HTTP', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-guided-'));
  const quote = 'The bounded scoring algorithm ranks candidates before selection';
  const alternate = 'The replacement version discusses a different selection process';
  const ref = { kind: 'paper', page: 1, quote };
  const overviewData = {
    problem: 'Which candidate should the scoring algorithm select for $50?\n\n| Score | Rank |\n|---|---|\n| 8 | 1 |',
    gap: null,
    idea: 'Use bounded scores to rank candidates.\n\n$$\n\\invalidGuidedFormula\n$$',
    workflow: 'Score candidates, rank them, and select one.',
    mainEvidence: null,
    references: { problem: [ref], gap: [], idea: [ref], workflow: [ref], mainEvidence: [] },
  };
  const question = {
    prompt: { zh: '如何用有界分数确定候选项的顺序？', en: 'How do bounded scores determine candidate order?' },
    rubric: 'Trace how scores determine order.', answerLanguage: 'any',
  };
  const makeModule = (title, topics, questions = [question]) => ({
    title, topics, objective: 'Explain the selection process using the paper.', passCriteria: 'State the input and output.',
    evidence: [ref], questions,
  });
  const route = {
    modules: [
      makeModule('Selection problem', ['problem']),
      makeModule('Core idea', ['idea']),
      makeModule('Data flow', ['workflow', 'mechanism'], [question, {
        ...question, prompt: { zh: '请用英文复述排序步骤。', en: 'Restate the ranking step in English.' }, answerLanguage: 'en',
      }]),
      makeModule('Research implications', ['research']),
    ],
    missing: [{ topic: 'evidence', reason: 'No evaluation is reported.' }, { topic: 'limitations', reason: 'No limits are stated.' }],
  };
  let overviewCalls = 0;
  let planCalls = 0;
  let finishOverview;
  let streamTable;
  let feedbackFor;
  let additionFor;
  let paper;
  const remoteFetch = async (url, { body, signal }) => {
    const prompt = JSON.parse(body).input;
    const source = JSON.parse(prompt.split('\n\n').at(-1));
    if (source.question === 'Why rank the candidates?') {
      assert.equal(source.position.section, 'overview');
      assert.match(source.pages[0].text, new RegExp(quote));
      assert.doesNotMatch(prompt, new RegExp(alternate));
      assert.equal(source.commit, undefined);
      return fixtureStream(url, { answer: 'Ranking determines which candidate is selected.', evidence: [ref] });
    }
    assert.match(prompt, /^Task: PaperMaster guided /);
    assert.equal(source.paper.versionId, paper.versionId);
    assert.match(source.pages[0].text ?? source.pages[0].passages.map(item => item.text).join(' '), new RegExp(quote));
    assert.doesNotMatch(prompt, new RegExp(alternate));
    assert.equal(source.repository, undefined);
    if (prompt.startsWith('Task: PaperMaster guided exercise feedback')) return feedbackFor(source, url, signal);
    if (prompt.startsWith('Task: PaperMaster guided route addition')) return fixtureStream(url, await additionFor(source));
    if (prompt.startsWith('Task: PaperMaster guided paper overview')) {
      if (++overviewCalls === 1) return fixtureStream(url, {
        ...overviewData, references: { ...overviewData.references, problem: [{ ...ref, quote: alternate }] },
      });
      const text = JSON.stringify(overviewData);
      const initial = '{"problem":"Which candidate';
      return new Response(new ReadableStream({
        start(controller) {
          const send = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
          send({ type: 'response.output_text.delta', delta: initial });
          const cutoff = text.indexOf('8 | 1');
          streamTable = () => send({ type: 'response.output_text.delta', delta: text.slice(initial.length, cutoff) });
          finishOverview = () => {
            send({ type: 'response.output_text.delta', delta: text.slice(cutoff) });
            send({ type: 'response.completed' });
            controller.close();
          };
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      }), { headers: { 'content-type': 'text/event-stream' } });
    }
    if (++planCalls === 1) return fixtureStream(url, {
      ...route, modules: [{ ...route.modules[0], evidence: [{ ...ref, kind: 'code' }] }, ...route.modules.slice(1)],
    });
    if (planCalls === 2) return fixtureStream(url, {
      ...route, modules: [{ ...route.modules[0], questions: [{ ...question, prompt: { zh: question.prompt.zh } }] }, ...route.modules.slice(1)],
    });
    return fixtureStream(url, route);
  };
  const options = { directory, remoteFetch, vault: { async set() {}, async get() { return 'fixture-key'; } } };
  let app = await createApp(options);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  let headers = await sessionHeaders(app);
  async function call(path, { json, bytes, expected = 200, method = json || bytes ? 'POST' : 'GET' } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method,
      headers: { ...headers, ...((json || bytes) && { 'content-type': bytes ? 'application/pdf' : 'application/json' }) },
      body: json ? JSON.stringify(json) : bytes,
    });
    const value = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(value));
    return value;
  }
  paper = await call('papers?name=guided-v1.pdf', {
    bytes: pdf('Bounded candidate selection', quote + '.\nThe method uses an input list of candidate configurations and returns one ranked result.'),
    expected: 201,
  });
  const connection = await call('connections', { json: { provider: 'openai', model: 'fixture', key: 'fixture-key' }, expected: 201 });
  await app.close();
  const library = await openLibrary(directory);
  const version2 = { ...paper.versions[0], id: randomUUID(), name: 'guided-v2.pdf' };
  const repo = { id: randomUUID(), url: 'https://github.com/example/example', commit: 'a'.repeat(40) };
  library.put('papers', { ...paper, versionId: version2.id, versions: [...paper.versions, version2], repos: [repo] });
  await writeFile(library.path(paper.id, version2.id + '.json'), JSON.stringify([alternate]));
  library.close();
  app = await createApp(options);
  headers = await sessionHeaders(app);

  const started = await call('jobs', { expected: 202, json: {
    mode: 'guided', guidedVersion: 1, papers: [{ id: paper.id, versionId: paper.versionId }], connectionId: connection.id,
    repoId: repo.id, interactive: true, sendImages: true,
  } });
  const path = 'jobs/' + started.id;
  const revise = (json, expected = 200) => call(path + '/guided-route', { json, expected });
  const reportPath = path + '/guided-report';
  const resume = () => call(path + '/resume', { json: {}, expected: 202 });
  const snapshot = async matches => {
    for (let i = 0; i < 100; i++) {
      const job = await call(path);
      if (matches(job)) return job;
      await delay(20);
    }
    assert.fail('Timed out waiting for the guided reading snapshot');
  };
  assert.deepEqual(started.planned.map(item => item.key), ['overview', 'guided-plan']);
  assert.equal(started.repoId, undefined);
  assert.equal(started.interaction, undefined);
  const invalidOverview = await snapshot(job => job.status === 'failed');
  assert.equal(invalidOverview.errorCode, 'invalid_model_output');
  assert.deepEqual(invalidOverview.sections, []);
  assert.equal(planCalls, 0);

  await resume();
  const draft = await snapshot(job => job.status === 'running' && job.draft?.markdown.endsWith('Which candidate'));
  assert.deepEqual(draft.sections, []);
  assert.equal(draft.guidedPlan, undefined);
  assert.equal(draft.completedSteps, 0);
  streamTable();
  const tableDraft = await snapshot(job => job.draft?.markdown.includes('$50'));
  assert.doesNotMatch(tableDraft.draft.markdown, /\|/);
  finishOverview();
  const invalidPlan = await snapshot(job => job.status === 'failed');
  assert.equal(invalidPlan.errorCode, 'invalid_model_output');
  assert.equal(invalidPlan.completedSteps, 1);
  assert.equal(invalidPlan.draft, undefined);
  assert.equal(invalidPlan.guidedPlan, undefined);
  assert.match(invalidPlan.sections[0].markdown, /论文材料缺失/);
  assert.match(invalidPlan.sections[0].markdown, /\| 8 \| 1 \|/);
  assert.doesNotMatch(invalidPlan.sections[0].markdown, /invalidGuidedFormula/);
  assert.deepEqual(invalidPlan.sections[0].evidence, [{
    kind: 'paper', paperId: paper.id, versionId: paper.versionId, title: paper.title,
    version: paper.versions[0].name, page: 1, quote,
  }]);

  await resume();
  assert.equal((await snapshot(job => job.status === 'failed')).errorCode, 'invalid_model_output');
  await resume();
  const completed = await snapshot(job => job.status === 'completed');
  assert.equal(completed.completedSteps, 2);
  assert.deepEqual(completed.sections, invalidPlan.sections);
  assert.equal(completed.guidedPlan.paper.versionId, paper.versionId);
  assert.equal(completed.guidedPlan.model, 'fixture-openai');
  assert.equal(completed.guidedPlan.connectionId, connection.id);
  assert.deepEqual(completed.guidedPlan.missing, route.missing);
  const [first, ...rest] = completed.guidedPlan.modules;
  assert.deepEqual(completed.guidedPosition, { moduleId: first.id, questionId: first.questions[0].id });
  assert.deepEqual(first.questions[0].prompt, question.prompt);
  assert.equal(first.questions[0].rubric, question.rubric);
  const ids = [first, ...rest].flatMap(item => [item.id, ...item.questions.map(q => q.id)]);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(completed.guidedPlan.modules.map(item => item.questions.length), [1, 1, 2, 1]);
  assert.equal(overviewCalls, 2);
  assert.equal(planCalls, 3);
  assert.equal((await call(path + '/exercise', { expected: 409 })).code, 'guided_version');
  assert.equal((await call(reportPath, { expected: 404 })).code, 'guided_report_missing');

  const threadId = randomUUID();
  const turnId = randomUUID();
  const followup = await call(path + '/followups', { json: {
    threadId, turnId, question: 'Why rank the candidates?', position: { section: 'overview' },
  } });
  assert.equal(followup.turns[0].status, 'completed');
  assert.equal(followup.turns[0].evidence[0].versionId, paper.versionId);
  const note = await call(path + '/followup-note/' + threadId, { json: {
    turnId, text: 'Ranking determines selection.', saveId: randomUUID(),
  } });
  assert.match(note.markdown, /Ranking determines selection\./);

  await app.close();
  app = await createApp(options);
  headers = await sessionHeaders(app);
  assert.deepEqual(await call(path), completed);
  assert.deepEqual(await call(path + '/followups'), [followup]);

  const firstId = first.questions[0].id;
  const coveredId = rest[0].questions[0].id;
  const [deferredId, englishId] = rest[1].questions.map(item => item.id);
  const lastId = rest[2].questions[0].id;
  const position = job => job.guidedPosition?.questionId;
  const state = job => job.guidedExercise;
  const latest = job => state(job).attempts.at(-1);
  const onTarget = job => state(job)?.repairStack.at(-1)?.id ?? position(job);
  const action = (job, action, details = {}, expected = ['submit', 'retry'].includes(action) ? 202 : 200) => {
    const targetId = onTarget(job);
    const afterAttemptId = state(job)?.attempts.findLast(item => item.targetId === targetId)?.id ?? null;
    return call(path + '/guided-exercise', { json: { action, targetId, afterAttemptId, ...details }, expected });
  };
  const evaluated = () => snapshot(job => latest(job).status === 'completed');
  const invalidFeedback = () => snapshot(job => latest(job).status === 'failed');
  const assessment = (targetId, excerpt, { status = 'passed', evidence = [ref], english = null } = {}) => ({
    targetId, understanding: { status, met: excerpt ? ['Scores determine ordering'] : [],
      missing: status === 'passed' ? [] : ['Explain how the top candidate is selected'], excerpts: excerpt ? [excerpt] : [] },
    evidence, english,
  });
  const repair = {
    markdown: 'Compare two scores, 3 and 8. A candidate can rank first even if its score is below the bound.',
    prompt: { zh: '如果分数分别为 3 和 8，谁排在前面？', en: 'Which candidate ranks first with scores 3 and 8?' },
    rubric: 'Compare the two scores and explain their rank.', answerLanguage: 'any',
  };
  const example = 'With scores 4 and 7, the candidate scoring 7 takes the first position.';
  const result = (assessments, repair = null, example = null) => ({
    markdown: 'Compare how the scores determine ordering.\n\n$$\ns_i < B\n$$', assessments, repair, example,
  });
  const fixture = make => { feedbackFor = (source, url) => fixtureStream(url, make(source)); };
  function pauseFeedback(make) {
    let finish;
    const beginning = '{"markdown":"Compare how the scores determine ordering.\\n\\n$$\\ns_i < B';
    feedbackFor = (source, url, signal) => new Response(new ReadableStream({
      start(controller) {
        const send = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
        const text = JSON.stringify(make(source));
        assert.ok(text.startsWith(beginning));
        send({ type: 'response.output_text.delta', delta: beginning });
        finish = () => {
          send({ type: 'response.output_text.delta', delta: text.slice(beginning.length) });
          send({ type: 'response.completed' });
          controller.close();
        };
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }), { headers: { 'content-type': 'text/event-stream' } });
    return () => finish();
  }
  const preview = () => snapshot(job => latest(job).draft && latest(job).status === 'running');
  const submit = (job, answer) => action(job, 'submit', { answer });

  const partialAnswer = 'The scores determine candidate order.';
  const finish = pauseFeedback(({ targetId, answer }) =>
    result([assessment(targetId, answer, { status: 'partial', evidence: [{ ...ref, quote: alternate }] })], repair));
  const submitted = await submit(completed, partialAnswer);
  assert.equal(submitted.status, 'completed');
  const draftJob = await preview();
  const attemptId = latest(draftJob).id;
  assert.equal(latest(draftJob).draft, 'Compare how the scores determine ordering.');
  assert.deepEqual(state(draftJob).questions, {});
  assert.equal(draftJob.guidedProgress.verified, 0);
  assert.equal(position(draftJob), firstId);
  await action(completed, 'submit', { answer: partialAnswer }, 409);
  await action(draftJob, 'defer', {}, 409);
  assert.equal((await call('connections/' + connection.id, { method: 'DELETE', expected: 409 })).code, 'connection_in_use');
  finish();
  const badSource = await invalidFeedback();
  assert.equal(latest(badSource).errorCode, 'invalid_model_output');
  assert.match(latest(badSource).draft, /\$\$/);
  assert.deepEqual(state(badSource).questions, {});
  fixture(({ targetId }) => result([assessment(targetId, 'Made-up answer excerpt')]));
  assert.equal(latest(await action(badSource, 'retry')).draft, latest(badSource).draft);
  const badExcerpt = await invalidFeedback();
  assert.equal(latest(badExcerpt).id, attemptId);
  assert.deepEqual(state(badExcerpt).questions, {});
  fixture(({ targetId, answer }) => result([assessment(targetId, answer, { status: 'partial' })], repair));
  await action(badExcerpt, 'retry');
  const partial = await evaluated();
  assert.equal(latest(partial).result.assessments[0].understanding.status, 'partial');
  assert.equal(latest(partial).result.assessments[0].evidence[0].versionId, paper.versionId);
  assert.match(latest(partial).result.markdown, /\$\$/);
  assert.equal(state(partial).questions[firstId].verifiedAttemptId, undefined);
  const supplement = 'The largest score ranks first.';
  fixture(({ targetId, answer }) => {
    assert.equal(answer, partialAnswer + '\n\n' + supplement);
    const expanded = assessment(targetId, partialAnswer, { status: 'partial' });
    expanded.understanding.excerpts.push(supplement);
    return result([expanded], repair);
  });
  await action(partial, 'submit', { answer: supplement, supplement: true });
  const supplemented = await evaluated();
  assert.equal(latest(supplemented).supplementsAttemptId, latest(partial).id);
  assert.deepEqual(latest(supplemented).result.assessments[0].understanding.excerpts, [partialAnswer, supplement]);
  const thirdFragment = 'I am unsure how ties are handled.';
  fixture(({ targetId }) => result([assessment(targetId, repair.markdown, { status: 'partial' })], repair));
  await action(supplemented, 'submit', { answer: thirdFragment, supplement: true });
  const unsupported = await invalidFeedback();
  fixture(({ targetId, answer }) => {
    assert.equal(answer, [partialAnswer, supplement, thirdFragment].join('\n\n'));
    return result([assessment(targetId, supplement, { status: 'partial' })], repair);
  });
  await action(unsupported, 'retry');
  const retriedSupplement = await evaluated();
  const repairing = await action(retriedSupplement, 'repair');
  const repairId = onTarget(repairing);
  fixture(({ targets, targetId, answer }) => {
    assert.deepEqual(targets.map(item => item.id), [repairId]);
    return result([assessment(firstId, answer), assessment(targetId, answer)]);
  });
  await submit(repairing, 'The score of 8 ranks ahead of 3.');
  const badRepair = await invalidFeedback();
  fixture(({ targetId, answer }) => result([assessment(targetId, answer)]));
  await action(badRepair, 'retry');
  const repaired = await evaluated();
  assert.equal(latest(repaired).result.assessments[0].passed, true);
  assert.deepEqual(state(repaired).questions, state(retriedSupplement).questions);
  const returned = await action(repaired, 'return');
  assert.equal(position(returned), firstId);
  assert.deepEqual(state(returned).repairStack, []);

  const chinese = '按有界分数从高到低排序。排名第一的候选项被选中。';
  await action(returned, 'submit', { answer: chinese, supplement: true }, 409);
  fixture(({ targetId, answer, targets }) => {
    assert.equal(answer, chinese);
    assert.ok(targets.some(item => item.id === englishId));
    return result([
      assessment(targetId, answer.split('。')[0]),
      assessment(coveredId, answer.split('。')[1]),
      assessment(englishId, answer, { english: { status: 'pending', feedback: 'Restate the ranking in English.', excerpt: null } }),
    ]);
  });
  await submit(returned, chinese);
  const covered = await evaluated();
  const evidenceAttempt = latest(covered).id;
  assert.equal(latest(covered).model, 'fixture-openai');
  assert.equal(state(covered).questions[firstId].verifiedAttemptId, evidenceAttempt);
  assert.equal(state(covered).questions[coveredId].verifiedAttemptId, evidenceAttempt);
  assert.equal(latest(covered).result.assessments[1].understanding.excerpts[0], '排名第一的候选项被选中');
  assert.equal(state(covered).questions[englishId].understoodAttemptId, evidenceAttempt);
  assert.equal(state(covered).questions[englishId].verifiedAttemptId, undefined);
  assert.deepEqual(covered.guidedProgress.masteredModuleIds, [first.id, rest[0].id]);
  assert.equal(covered.guidedProgress.verified, 2);
  assert.equal(covered.guidedProgress.total, 5);
  const next = await action(covered, 'continue');
  assert.equal(position(next), deferredId);
  const deferred = await action(next, 'defer');
  assert.ok(state(deferred).questions[deferredId].deferredAt);
  assert.equal(position(deferred), englishId);

  fixture(({ targetId, answer }) => result([
    assessment(targetId, answer, { english: { status: 'pending', feedback: 'Restate the ranking in English.', excerpt: null } }),
  ], { ...repair, answerLanguage: 'en' }));
  await submit(deferred, chinese);
  const pendingEnglish = await evaluated();
  assert.equal(latest(pendingEnglish).result.assessments[0].understanding.status, 'passed');
  assert.equal(latest(pendingEnglish).result.assessments[0].english.status, 'pending');
  assert.equal(state(pendingEnglish).questions[englishId].verifiedAttemptId, undefined);
  assert.equal(pendingEnglish.guidedProgress.statuses[englishId], 'unverified');
  assert.equal(pendingEnglish.guidedProgress.statuses[deferredId], 'deferred');
  fixture(({ targetId, answer }) => result([
    assessment(targetId, null, { status: 'unverified', english: { status: 'passed', feedback: 'Clear terminology and logic.', excerpt: answer } }),
  ]));
  await submit(pendingEnglish, chinese);
  const badEnglish = await invalidFeedback();
  assert.equal(state(badEnglish).questions[englishId].englishAttemptId, undefined);
  await submit(badEnglish, 'Rank the candidates by bounded score and select the top candidate.');
  const englishDone = await evaluated();
  assert.equal(state(englishDone).questions[englishId].englishAttemptId, latest(englishDone).id);
  assert.equal(state(englishDone).questions[englishId].understoodAttemptId, evidenceAttempt);
  assert.equal(englishDone.guidedProgress.statuses[englishId], 'verified');
  assert.equal(englishDone.guidedProgress.verified, 3);
  const last = await action(englishDone, 'continue');
  assert.equal(position(last), lastId);

  const noUnderstanding = ({ targetId, depth }) => result([assessment(targetId, null, { status: 'unverified' })],
    depth === 2 ? null : repair, depth === 2 ? example : null);
  pauseFeedback(noUnderstanding);
  await submit(last, 'I understand.');
  const stopped = await action(await preview(), 'stop');
  assert.equal(latest(stopped).status, 'cancelled');
  assert.ok(latest(stopped).draft);
  pauseFeedback(noUnderstanding);
  await action(stopped, 'retry');
  await preview();
  await app.close();
  app = await createApp(options);
  headers = await sessionHeaders(app);
  const interrupted = await call(path);
  assert.equal(latest(interrupted).id, latest(stopped).id);
  assert.equal(latest(interrupted).status, 'interrupted');
  assert.equal(latest(interrupted).draft, latest(stopped).draft);
  fixture(noUnderstanding);
  await action(interrupted, 'retry');
  const levelOne = await action(await evaluated(), 'repair');
  await submit(levelOne, 'I am still unsure.');
  const levelTwo = await action(await evaluated(), 'repair');
  assert.equal(state(levelTwo).repairStack.length, 2);
  await app.close();
  app = await createApp(options);
  headers = await sessionHeaders(app);
  assert.deepEqual(await call(path), levelTwo);
  const finishedEarly = await action(levelTwo, 'finish');
  assert.deepEqual(finishedEarly.guidedPosition, levelTwo.guidedPosition);
  assert.deepEqual(state(finishedEarly), state(levelTwo));
  assert.deepEqual(finishedEarly.guidedProgress.masteredModuleIds, [first.id, rest[0].id]);
  const earlyReport = await call(reportPath);
  assert.equal(earlyReport.masteredAll, false);
  assert.deepEqual(earlyReport.groups.map(group => group.passages.map(item => item.id)),
    [[firstId, coveredId, englishId], [deferredId], [lastId]]);
  assert.match(earlyReport.markdown, /排名第一的候选项被选中/);
  assert.match(earlyReport.markdown, new RegExp(quote));
  const englishPassage = earlyReport.groups[0].passages.find(item => item.id === englishId);
  assert.equal(englishPassage.understoodAttemptId, evidenceAttempt);
  assert.equal(englishPassage.englishAttemptId, latest(englishDone).id);
  assert.ok(englishPassage.markdown.includes(chinese));
  assert.ok(englishPassage.markdown.includes(latest(englishDone).answer));
  const downloaded = await fetch(app.url + '/api/' + reportPath + '?format=markdown', { headers });
  assert.equal(downloaded.status, 200);
  assert.match(downloaded.headers.get('content-type'), /^text\/markdown/);
  assert.match(downloaded.headers.get('content-disposition'), /attachment/);
  assert.equal(await downloaded.text(), earlyReport.markdown);
  const selectedPassage = { reportId: earlyReport.id, passageIds: [coveredId] };
  await call(reportPath + '/note', { json: { ...selectedPassage, passageIds: [randomUUID()] }, expected: 400 });
  const reportNote = await call(reportPath + '/note', { json: selectedPassage });
  assert.match(reportNote.markdown, /Core idea/);
  assert.doesNotMatch(reportNote.markdown, /Research implications|Data flow/);
  assert.match(reportNote.markdown, new RegExp(quote));
  assert.ok(reportNote.markdown.includes('&job=' + started.id + '#guided-report'));
  assert.deepEqual(await call(reportPath + '/note', { json: selectedPassage }), reportNote);
  await app.close();
  app = await createApp(options);
  headers = await sessionHeaders(app);
  assert.deepEqual(await call(path), finishedEarly);
  await submit(levelTwo, 'I am still unsure.');
  const withExample = await evaluated();
  assert.equal(latest(withExample).result.example, example);
  await action(withExample, 'repair', {}, 409);
  const addedModule = {
    ...makeModule('Candidate inputs', [], [{ ...question, prompt: { zh: '候选配置如何作为输入？', en: 'How are candidate configurations used as inputs?' } }]),
    topic: null,
  };
  additionFor = source => {
    assert.deepEqual(source.prerequisite.question, question.prompt);
    assert.equal(source.prerequisite.example, example);
    return { module: addedModule };
  };
  const addedPrerequisite = await revise({ operation: 'add', reason: 'prerequisite', detail: 'Clarify the input before selecting a result.' });
  const prerequisiteModule = addedPrerequisite.guidedPlan.modules.at(-1);
  assert.equal(prerequisiteModule.model, 'fixture-openai');
  assert.equal(prerequisiteModule.connectionId, connection.id);
  assert.equal(position(addedPrerequisite), prerequisiteModule.questions[0].id);
  assert.deepEqual(state(addedPrerequisite).repairStack, []);
  assert.deepEqual(addedPrerequisite.guidedProgress.masteredModuleIds, [first.id, rest[0].id]);
  assert.deepEqual(addedPrerequisite.guidedPlan.modules.slice(0, -1), completed.guidedPlan.modules);
  assert.equal(addedPrerequisite.guidedRouteChanges[0].total, 6);
  await revise({ operation: 'remove', reason: 'reader', moduleId: first.id, detail: 'Try to remove a mastered module.' }, 409);
  const removedPrerequisite = await revise({ operation: 'remove', reason: 'reader', moduleId: prerequisiteModule.id, detail: 'Keep the original study scope.' });
  assert.equal(position(removedPrerequisite), lastId);
  assert.equal(removedPrerequisite.guidedRouteChanges.at(-1).removed[0].id, prerequisiteModule.id);
  const end = await action(removedPrerequisite, 'defer');
  assert.equal(end.guidedPosition, null);
  assert.deepEqual(state(end).repairStack, []);
  assert.equal(Object.values(state(end).questions).filter(item => item.verifiedAttemptId).length, 3);
  assert.equal(Object.values(state(end).questions).filter(item => item.deferredAt).length, 2);
  assert.equal(end.guidedProgress.deferred, 2);
  assert.equal(end.guidedProgress.masteredAll, false);
  assert.equal(end.guidedReport.id, earlyReport.id);
  await revise({ operation: 'add', reason: 'prerequisite', detail: 'Outside a repair chain.' }, 409);
  await revise({ operation: 'add', reason: 'periodic', detail: 'Unapproved reason.' }, 400);
  additionFor = () => ({ module: null });
  await revise({ operation: 'add', reason: 'omission', detail: 'An unsupported omission.' }, 422);
  additionFor = () => ({ module: { ...addedModule, evidence: [{ ...ref, quote: alternate }] } });
  await revise({ operation: 'add', reason: 'omission', detail: 'An omission grounded in the wrong version.' }, 502);
  assert.deepEqual(await call(path), end);

  const revising = Promise.withResolvers();
  const proposed = Promise.withResolvers();
  additionFor = async () => {
    revising.resolve();
    await proposed.promise;
    return { module: addedModule };
  };
  const staleRevision = revise({ operation: 'add', reason: 'reader', detail: 'Add a module on candidate inputs.' }, 409);
  let reopened;
  try {
    await revising.promise;
    reopened = await action(end, 'reopen', { questionId: deferredId });
  } finally {
    proposed.resolve();
  }
  assert.equal((await staleRevision).code, 'guided_exercise_conflict');
  assert.deepEqual(await call(path), reopened);
  assert.equal(position(reopened), deferredId);
  assert.equal(reopened.guidedProgress.deferred, 1);
  await action(reopened, 'reopen', { questionId: deferredId }, 409);
  fixture(({ targetId, answer }) => result([assessment(targetId, answer)]));
  await submit(reopened, 'The score defines the experimental ordering.');
  const beforeLast = await evaluated();
  assert.equal(beforeLast.guidedProgress.masteredAll, false);
  assert.equal(beforeLast.guidedReport.id, earlyReport.id);
  const reopenedLast = await action(beforeLast, 'reopen', { questionId: lastId });
  await submit(reopenedLast, 'Selection ranks input candidates by their bounded scores and returns the top result.');
  const mastered = await evaluated();
  assert.equal(mastered.guidedProgress.masteredAll, true);
  assert.equal(mastered.guidedProgress.verified, 5);
  assert.equal(mastered.guidedProgress.deferred, 0);
  assert.equal(mastered.guidedProgress.masteredModuleIds.length, 4);
  assert.deepEqual(mastered.guidedReport, earlyReport);
  assert.ok(mastered.guidedReportDifference);
  const refreshed = await action(mastered, 'finish');
  assert.equal(refreshed.guidedReportDifference, null);
  assert.equal(refreshed.guidedReport.masteredAll, true);
  assert.notEqual(refreshed.guidedReport.id, earlyReport.id);
  assert.match(refreshed.guidedReport.markdown, /已掌握本次学习范围/);
  await call(reportPath + '/note', { json: selectedPassage, expected: 409 });

  additionFor = ({ reason, missing }) => {
    assert.equal(reason, 'omission');
    assert.ok(missing.some(item => item.topic === 'limitations'));
    return { module: { ...addedModule, title: 'Score constraints', topic: 'limitations' } };
  };
  const expanded = await revise({ operation: 'add', reason: 'omission', detail: 'The score bound constrains the applicable inputs.' });
  const expandedModule = expanded.guidedPlan.modules.at(-1);
  assert.deepEqual(expanded.guidedPlan.modules.slice(0, -1), completed.guidedPlan.modules);
  assert.deepEqual(expanded.guidedProgress.masteredModuleIds, mastered.guidedProgress.masteredModuleIds);
  assert.equal(expanded.guidedProgress.verified, 5);
  assert.equal(expanded.guidedProgress.masteredAll, false);
  assert.equal(expanded.guidedPlan.missing.some(item => item.topic === 'limitations'), false);
  const additionPosition = await action(expanded, 'continue');
  assert.equal(position(additionPosition), expandedModule.questions[0].id);
  await submit(additionPosition, 'The bounds restrict the scores before ranking and selection.');
  const remastered = await evaluated();
  assert.equal(remastered.guidedProgress.masteredAll, true);
  assert.equal(remastered.guidedProgress.verified, 6);
  assert.deepEqual(remastered.guidedReport, refreshed.guidedReport);
  assert.ok(remastered.guidedReportDifference);
});

test('related papers update only eligible version pairs and preserve valid historical evidence through a local retry', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-relationship-updates-'));
  const quote = 'We prune the search tree using bounds to solve minimal route planning.';
  const screenings = [];
  const comparisons = [];
  const release = Promise.withResolvers();
  let failVersion;
  let app;
  t.after(async () => {
    release.resolve();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });

  const codex = {
    async generate({ prompt }) {
      if (!prompt.startsWith('Task: PaperMaster related') && !prompt.startsWith('Task: PaperMaster relationship')) {
        return { text: JSON.stringify({ summary: 'Reading summary', markdown: 'Methods and evidence for the paper.' }) };
      }
      const input = JSON.parse(prompt.split('\n\n').at(-1));
      const response = value => ({ text: JSON.stringify(value) });
      if (input.proposals) return response({
        decisions: input.proposals.map(({ id }) => ({ id, supported: true })),
      });
      const center = input.center.paper;
      const candidates = input.candidates.map(item => item.paper);
      if (prompt.includes('candidate screening')) {
        screenings.push({ center, candidates });
        if (center.title === 'New paper' && screenings.length === 1) {
          await release.promise;
        }
        return response({ candidateIds: candidates.filter(paper => paper.title !== 'Botany').map(paper => paper.paperId) });
      }
      comparisons.push({ center, candidates });
      if (center.versionId === failVersion) return response({ invalid: true });
      const source = ({ paperId, versionId }) => ({ paperId, versionId, quote, page: 1 });
      return response({ relations: candidates.filter(paper => paper.title !== 'Botany').map(candidate => ({
        kind: 'shared_mechanism', reason: 'Both papers prune a search tree using bounds.',
        center: source(center), candidate: source(candidate),
      })) });
    },
  };
  app = await createApp({ directory, codex });
  let headers = await sessionHeaders(app);
  async function request(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method, headers: { ...headers, ...(json && { 'content-type': 'application/json' }) },
      body: json && JSON.stringify(json),
    });
    const value = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
    return value;
  }
  async function upload(title, arxiv) {
    const bytes = pdf(title, [arxiv && 'arXiv:' + arxiv, quote,
      'Further passages describe the evaluation and experimental assumptions.'].filter(Boolean).join('\n'));
    const response = await fetch(app.url + '/api/papers?name=' + encodeURIComponent(title + '.pdf'), {
      method: 'POST', headers: { ...headers, 'content-type': 'application/pdf' }, body: bytes,
    });
    assert.equal(response.status, 201);
    return response.json();
  }
  async function until(read, condition) {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const result = await read();
      if (condition(result)) return result;
      await delay(20);
    }
    assert.fail('The expected API state did not arrive');
  }
  const connection = await request('connections', {
    method: 'POST', status: 201, json: { provider: 'codex', model: 'relationship-updates' },
  });
  async function read(paper, mode = 'deep') {
    const job = await request('jobs', { method: 'POST', status: 202,
      json: { mode, papers: [{ id: paper.id, versionId: paper.versionId }], connectionId: connection.id } });
    const finished = await until(() => request('jobs/' + job.id), record => !['queued', 'running'].includes(record.status));
    assert.equal(finished.status, 'completed', finished.error);
  }
  const path = paper => 'papers/' + paper.id + '/relationships';
  const graph = (paper, query = {}) => request(path(paper) + '?' + new URLSearchParams(query));
  const edges = result => result.snapshot?.edges.map(edge => edge.candidate.versionId).sort() ?? [];
  const first = await upload('Versioned paper', '2601.13001v1');
  const second = await upload('Versioned paper', '2601.13001v2');
  const peer = await upload('Peer paper', '2601.13002v1');
  const botany = await upload('Botany');
  const fresh = await upload('New paper');
  await read(first);
  await read(peer);
  await read(botany);
  assert.equal((await graph(first)).autoUpdate, false);
  assert.equal(screenings.length + comparisons.length, 0);
  await request(path(first), { method: 'POST', json: { connectionId: connection.id, versionId: first.versionId } });
  assert.deepEqual(edges(await graph(first)), [peer.versionId]);
  await request(path(first), { method: 'PATCH', json: { enabled: true, versionId: first.versionId } });
  await read(fresh, 'skim');
  assert.equal((await graph(fresh)).center, null);
  assert.equal(screenings.length, 0);

  await read(fresh);
  await until(() => graph(fresh), result => result.status === 'updating');
  assert.deepEqual(edges(await graph(peer)), [first.versionId]);
  failVersion = second.versionId;
  await read(second);
  const pending = await graph(first);
  assert.equal(pending.center.versionId, second.versionId);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.snapshot, null);
  assert.deepEqual(pending.versions.map(paper => paper.versionId), [second.versionId, first.versionId]);
  assert.deepEqual(edges(await graph(first, { version: first.versionId })), [peer.versionId]);
  release.resolve();

  await until(() => graph(first), result => result.status === 'failed');
  const preserved = await graph(peer);
  assert.deepEqual(edges(preserved), [fresh.versionId]);
  assert.equal(preserved.neighbors[0].paper.versionId, second.versionId);
  assert.equal(preserved.updates.find(update => update.paper.versionId === second.versionId).status, 'failed');
  assert.deepEqual(edges(await graph(peer, { peer: first.id + ':' + first.versionId })),
    [first.versionId, fresh.versionId].sort());
  assert.deepEqual(comparisons.find(entry => entry.center.paperId === fresh.id).candidates.map(paper => paper.paperId).sort(),
    [first.id, peer.id].sort());
  assert.ok(screenings.every(entry => [fresh.versionId, second.versionId].includes(entry.center.versionId)));

  await app.close();
  app = await createApp({ directory, codex });
  headers = await sessionHeaders(app);
  assert.equal((await graph(first)).autoUpdate, true);
  assert.equal((await graph(first)).status, 'failed');
  const beforeRetry = screenings.length;
  failVersion = undefined;
  await request(path(first) + '/update', { method: 'POST', status: 202, json: { versionId: second.versionId } });
  await until(() => graph(first), result => result.status === 'ready');
  assert.ok(screenings.slice(beforeRetry).length > 0);
  assert.ok(screenings.slice(beforeRetry).every(entry => entry.center.versionId === second.versionId));
  assert.deepEqual(edges(await graph(peer)), [second.versionId, fresh.versionId].sort());
  assert.equal((await graph(peer)).snapshot.edges.filter(edge => edge.candidate.paperId === first.id).length, 1);

  const beforeReread = screenings.length;
  await read(second);
  assert.equal((await graph(first)).status, 'ready');
  assert.equal(screenings.length, beforeReread);
  await writeFile(join(directory, 'papers', first.id, second.versionId + '.pdf'), pdf('Replaced PDF', 'Different content'));
  assert.deepEqual(edges(await graph(peer)), [fresh.versionId]);
  assert.deepEqual(edges(await graph(first)), []);
  assert.deepEqual(edges(await graph(peer, { peer: first.id + ':' + first.versionId })),
    [first.versionId, fresh.versionId].sort());
  await writeFile(join(directory, 'papers', first.id, first.versionId + '.json'), JSON.stringify(['Quote removed']));
  assert.deepEqual(edges(await graph(peer, { peer: first.id + ':' + first.versionId })), [fresh.versionId]);

  await request(path(first), { method: 'PATCH', json: { enabled: false } });
  const unreadPeer = await upload('Peer paper', '2601.13002v2');
  await read(unreadPeer);
  const unscheduled = await graph(peer);
  assert.equal(unscheduled.center.versionId, unreadPeer.versionId);
  assert.equal(unscheduled.status, 'pending');
  assert.deepEqual(edges(await graph(peer, { version: peer.versionId })), [fresh.versionId]);
  const later = await upload('Later paper');
  await read(later);
  assert.equal((await graph(later)).status, 'idle');
  assert.equal(screenings.length, beforeReread);
});

test('deep-read generation language follows the interface unless overridden', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-language-'));
  const prompts = [];
  const remoteFetch = async (url, options) => {
    const prompt = JSON.parse(options.body).input;
    prompts.push(prompt);
    if (prompt.includes('Component: ')) return fixtureStream(url, { unavailable: 'Missing source for ' + /Component: (\w+)/.exec(prompt)[1] });
    const sample = ['Input', 'Output'].map(title => ({ title, input: 'x', operation: 'copy', output: 'x' }));
    return fixtureStream(url, { summary: 'kept', takeaways: ['one'], markdown: 'stored reading body',
      sample, simulation: { inputs: [] }, evidence: { page: 'invalid' } });
  };
  const vault = { async set() {}, async get() { return 'fixture-key'; } };
  const app = await createApp({ directory, remoteFetch, vault });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  const token = (await (await fetch(app.url + '/api/session')).json()).token;
  async function call(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method,
      headers: { 'x-papermaster-session': token, ...(json !== undefined && { 'content-type': 'application/json' }) },
      ...(json !== undefined && { body: JSON.stringify(json) }),
    });
    const value = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
    return value;
  }
  async function finish(id) {
    for (let index = 0; index < 80; index += 1) {
      const job = await call('jobs/' + id);
      if (!['queued', 'running'].includes(job.status)) return job;
      await delay(20);
    }
    throw new Error('deep read did not finish');
  }
  function takePrompts() {
    const batch = prompts.splice(0, prompts.length);
    assert.equal(batch.length, 6);
    return batch;
  }

  assert.deepEqual((await call('library')).language, { interface: 'zh', generation: null, effective: 'zh' });
  const uploaded = await fetch(app.url + '/api/papers?name=language.pdf', {
    method: 'POST', headers: { 'x-papermaster-session': token, 'content-type': 'application/pdf' },
    body: pdf('Language paper', 'This article describes algorithms experiments and an attention mechanism using evaluated methods and assumptions.\nTable 1: Main results\nTable 2: Ablation results'),
  });
  assert.equal(uploaded.status, 201);
  const paper = await uploaded.json();
  const connection = await call('connections', { method: 'POST', json: { provider: 'openai', model: 'fixture', key: 'fixture-key' }, status: 201 });
  assert.equal((await call('library')).defaultConnection, connection.id);

  const chinese = await finish((await call('jobs', {
    method: 'POST', status: 202, json: { mode: 'deep', papers: [{ id: paper.id }], connectionId: connection.id },
  })).id);
  assert.equal(chinese.status, 'completed');
  assert.equal(chinese.generationLanguage, 'zh');
  assert.equal(chinese.sections[0].title, '论文速览');
  assert.equal(chinese.sections[0].markdown, 'stored reading body');
  assert.equal(chinese.sections[1].sample.length, 2);
  assert.equal(chinese.sections[1].simulation, undefined);
  assert.equal(chinese.sections[1].evidence, undefined);
  const defaultPrompts = takePrompts();
  assert.ok(defaultPrompts.every(prompt => prompt.includes('使用中文，保留关键英文术语。') && !prompt.includes('Write in English.')));
  assert.match(defaultPrompts[0], /当前小节：论文速览。/);

  const followed = await call('settings/language', { method: 'PUT', json: { interface: 'en' } });
  assert.deepEqual(followed, { interface: 'en', generation: null, effective: 'en' });
  assert.equal((await call('library')).defaultConnection, connection.id);
  const note = await call('papers/' + paper.id + '/note');
  const handwritten = await call('papers/' + paper.id + '/note', {
    method: 'PUT', json: { markdown: note.markdown + '\n\nHandwritten note stays put.', revision: note.revision },
  });
  const english = await finish((await call('jobs', {
    method: 'POST', status: 202, json: { mode: 'deep', papers: [{ id: paper.id }], connectionId: connection.id },
  })).id);
  const englishPrompts = takePrompts();
  assert.equal(english.generationLanguage, 'en');
  assert.equal(english.sections[0].title, 'Paper overview');
  assert.ok(englishPrompts.every(prompt => prompt.includes('Write in English.') && !prompt.includes('使用中文')));
  assert.match(englishPrompts[0], /Section: Paper overview\./);

  const illustrated = await finish((await call('jobs', { method: 'POST', status: 202,
    json: { mode: 'deep', interactive: true, papers: [{ id: paper.id }], connectionId: connection.id } })).id);
  const cards = prompts.splice(0).filter(prompt => prompt.includes('Component: '));
  assert.deepEqual(cards.map(prompt => /Component: (\w+)/.exec(prompt)[1]), ['graph', 'graphDetail', 'formula', 'formula2', 'main', 'ablation']);
  assert.ok(cards.every(prompt => prompt.includes('reader-facing text in English')));
  assert.match(cards[2], /angleInput/);
  const failed = illustrated.interaction.components.formula;
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Missing source for formula');
  const path = 'jobs/' + illustrated.id;
  await call(path + '/demo-supplement/mechanism/formula', { method: 'POST', json: {}, status: 409 });
  assert.equal(prompts.length, 0);
  const override = await call('settings/language', { method: 'PUT', json: { generation: 'zh' } });
  assert.deepEqual(override, { interface: 'en', generation: 'zh', effective: 'zh' });
  await call(path + '/component/formula', { method: 'POST', json: {}, status: 202 });
  assert.deepEqual((await finish(illustrated.id)).interaction.components.formula, failed);
  assert.deepEqual(prompts.splice(0), [cards[2]]);
  const chineseAgain = await finish((await call('jobs', {
    method: 'POST', status: 202, json: { mode: 'deep', papers: [{ id: paper.id }], connectionId: connection.id },
  })).id);
  const overridePrompts = takePrompts();
  assert.equal(chineseAgain.generationLanguage, 'zh');
  assert.equal(chineseAgain.sections[0].title, '论文速览');
  assert.ok(overridePrompts.every(prompt => prompt.includes('使用中文，保留关键英文术语。') && !prompt.includes('Write in English.')));
  assert.match(overridePrompts[0], /当前小节：论文速览。/);

  const preserved = await call('jobs/' + chinese.id);
  assert.equal(preserved.sections[0].markdown, 'stored reading body');
  assert.equal(preserved.sections[0].title, '论文速览');
  assert.equal((await call('papers/' + paper.id + '/note')).markdown, handwritten.markdown);
  assert.equal((await call('library')).papers.find(item => item.id === paper.id).title, paper.title);
  assert.equal((await call('settings/language', { method: 'PUT', json: { interface: 'fr' }, status: 400 })).error, '请选择界面语言。');
});

test('deleting a model connection waits for queued and running jobs', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-delete-connection-'));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  const credentials = new Map();
  const vault = {
    async set(id, key) { credentials.set(id, key); },
    async get(id) { return credentials.get(id); },
    async delete(id) { credentials.delete(id); },
  };
  let release;
  let failOnce = true;
  const remoteFetch = async (url, options) => {
    const body = JSON.parse(options.body);
    const prompt = (Array.isArray(body.input) ? body.input[0].content[0].text : body.input) ||
      body.messages?.[0]?.content || body.contents?.[0]?.parts?.[0]?.text;
    if (prompt.includes('"focus":"先卡住"')) {
      return new Promise((resolve, reject) => {
        release = () => resolve(fixtureStream(url, { markdown: '保留下来的阅读', summary: '结论仍在' }));
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    }
    if (prompt.includes('"focus":"先失败"') && failOnce) {
      failOnce = false;
      return new Response('', { status: 429 });
    }
    return fixtureStream(url, { markdown: '换连接后的阅读', summary: '续跑完成' });
  };
  app = await createApp({ directory, vault, remoteFetch });
  const token = (await (await fetch(app.url + '/api/session')).json()).token;
  const call = async (path, options = {}, expected = 200) => {
    const response = await fetch(app.url + '/api/' + path, {
      method: options.method || 'GET',
      headers: { 'x-papermaster-session': token, ...(options.json ? { 'content-type': 'application/json' } : options.headers) },
      body: options.json ? JSON.stringify(options.json) : options.body,
    });
    const type = response.headers.get('content-type') || '';
    const value = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, expected, path + ': ' + JSON.stringify(value).slice(0, 400));
    return value;
  };
  const post = (path, json, status) => call(path, { method: 'POST', json }, status ?? 200);
  const settle = async id => {
    for (let i = 0; i < 80; i++) {
      const job = await call('jobs/' + id);
      if (!['queued', 'running'].includes(job.status)) return job;
      await delay(30);
    }
    throw new Error('Job never finished');
  };
  const text = 'This article describes algorithms experiments and an attention mechanism using evaluated methods and assumptions.';
  const paper = await call('papers?name=primary.pdf', {
    method: 'POST', headers: { 'content-type': 'application/pdf' }, body: pdf('Primary paper', text),
  }, 201);
  const primary = await post('connections', { provider: 'openai', label: '阅读甲', model: 'fixture', key: 'fixture-key' }, 201);
  const spare = await post('connections', { provider: 'gemini', label: '备用', model: 'spare', key: 'fixture-key' }, 201);
  const other = await post('connections', { provider: 'claude', label: '阅读乙', model: 'fixture-claude', key: 'fixture-key' }, 201);
  assert.equal((await call('library')).defaultConnection, primary.id);
  assert.equal((await call('connections/' + spare.id, { method: 'DELETE' })).id, spare.id);
  const kept = await call('library');
  assert.equal(kept.defaultConnection, primary.id);
  assert.equal(kept.connections.some(item => item.id === spare.id), false);
  assert.equal(credentials.has(spare.id), false);
  assert.equal(credentials.has(primary.id), true);

  const held = await post('jobs', {
    mode: 'skim', papers: [{ id: paper.id }], connectionId: primary.id, focus: '先卡住',
  }, 202);
  for (let i = 0; i < 80 && !release; i++) await delay(30);
  assert.equal(typeof release, 'function');
  assert.equal((await call('jobs/' + held.id)).status, 'running');
  const queued = await post('jobs', {
    mode: 'skim', papers: [{ id: paper.id }], connectionId: primary.id, focus: '先失败',
  }, 202);
  assert.equal(queued.status, 'queued');
  await delay(40);
  assert.equal((await call('jobs/' + queued.id)).status, 'queued');
  const blocked = await call('connections/' + primary.id, { method: 'DELETE' }, 409);
  assert.equal(blocked.code, 'connection_in_use');
  assert.match(blocked.error, /排队或正在运行/);
  assert.equal((await call('jobs/' + held.id)).status, 'running');
  assert.equal((await call('jobs/' + queued.id)).status, 'queued');
  const busyLibrary = await call('library');
  assert.equal(busyLibrary.defaultConnection, primary.id);
  assert.equal(busyLibrary.connections.some(item => item.id === primary.id), true);

  release();
  const done = await settle(held.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.sections[0].model, 'fixture-openai');
  assert.equal(done.sections[0].connectionId, primary.id);
  assert.match(done.sections[0].markdown, /保留下来的阅读/);
  const failed = await settle(queued.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.errorCode, 'model_limit');

  assert.equal((await call('connections/' + primary.id, { method: 'DELETE' })).id, primary.id);
  const library = await call('library');
  assert.equal(library.defaultConnection, undefined);
  assert.equal(library.connections.some(item => item.id === primary.id), false);
  assert.equal(library.connections.some(item => item.id === other.id), true);
  assert.equal(library.jobs.some(item => item.id === held.id && item.status === 'completed'), true);
  assert.equal(credentials.has(primary.id), false);
  assert.equal(credentials.has(other.id), true);
  const archived = await call('jobs/' + held.id);
  assert.equal(archived.sections[0].model, 'fixture-openai');
  assert.equal(archived.sections[0].connectionId, primary.id);
  assert.match((await call('jobs/' + held.id + '/note')).markdown, /模型：fixture-openai/);
  assert.match((await call('jobs/' + held.id + '/note')).markdown, /保留下来的阅读/);

  const rejected = await post('jobs/' + failed.id + '/resume', { connectionId: primary.id }, 400);
  assert.match(rejected.error, /请选择模型连接/);
  const resumed = await post('jobs/' + failed.id + '/resume', { connectionId: other.id }, 202);
  const finished = await settle(resumed.id);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.sections[0].connectionId, other.id);
  assert.equal(finished.sections[0].model, 'fixture-claude');
  assert.match(finished.sections[0].markdown, /换连接后的阅读/);
  await post('jobs', { mode: 'skim', papers: [{ id: paper.id }], connectionId: primary.id }, 400);
  const explicit = await post('jobs', { mode: 'skim', papers: [{ id: paper.id }], connectionId: other.id }, 202);
  const next = await settle(explicit.id);
  assert.equal(next.status, 'completed');
  assert.equal(next.sections[0].connectionId, other.id);
  assert.equal((await call('library')).defaultConnection, undefined);
  await call('connections/00000000-0000-0000-0000-000000000099', { method: 'DELETE' }, 404);
});

test('similar mechanisms group together while each paper keeps its own result', () => {
  const mechanism = '先用局部约束生成有界候选，再做廉价验证';
  const field = text => ({ text, state: 'known', evidence: [{ kind: 'paper', page: 1, quote: text }] });
  const paper = (title, id) => ({ paperId: id, versionId: id + '-v1', title, version: 'v1' });
  const record = (id, title, { method = mechanism, conditions, outcome, effectCheck, practice, result }) => ({
    id,
    paper: paper(title, id),
    metaMethod: {
      structuralProblem: field('组合搜索空间过大，穷举不可行'),
      mechanism: field(method),
      conditions: field(conditions),
    },
    practice: field(practice),
    ...(outcome ? { experiment: {
      metric: field('成功率'), comparison: field('对照基线'), data: field(conditions),
      result: field(result), outcome,
    } } : { effectCheck }),
    fields: {
      name: field(practice), problem: field('组合搜索空间过大，穷举不可行'),
      pipeline: field(method), conditions: field(conditions),
    },
  });
  const rows = [
    record('grasp', 'Robot Grasp', { conditions: '候选可被局部约束枚举', outcome: 'effective', practice: '有界抓取生成', result: '成功率从 21 升到 42' }),
    record('protein', 'Protein Contacts', { conditions: '对照已经包含更强基线', outcome: 'no_improvement', practice: '接触排序', result: '与更强基线相比没有明显提升' }),
    record('theory', 'Theory Sketch', { conditions: '原文只解释机制', effectCheck: '原论文未验证效果', practice: '未测量的有界提议' }),
    record('keyword', 'Keyword Index', { method: '按标题关键词检索论文', conditions: '标题共享关键词', outcome: 'failure', practice: '标题关键词索引', result: '检索没有改善任务指标' }),
    record('spaced', 'Spaced Mechanism', { method: '  先用局部约束生成有界候选，再做廉价验证  ', conditions: '空白只影响书写', outcome: 'failure', practice: '同一机制的另一种写法', result: '失败仍属于这一元方法' }),
    { id: 'old', paper: paper('Robot Grasp', 'old'), idea: '旧设想', fields: {
      name: field('旧方法'), problem: field('旧问题'), pipeline: field('旧流程'), conditions: field('旧条件'),
    } },
  ];
  const groups = groupMethodRecords(rows);
  assert.deepEqual(groups.map(group => group.kind), ['meta', 'meta', 'legacy']);
  const shared = groups.find(group => group.mechanism === mechanism);
  assert.deepEqual(shared.rows.map(row => row.id), ['grasp', 'protein', 'theory', 'spaced']);
  assert.deepEqual(shared.rows.map(row => row.metaMethod.conditions.text), ['候选可被局部约束枚举', '对照已经包含更强基线', '原文只解释机制', '空白只影响书写']);
  assert.deepEqual(shared.rows.map(row => row.experiment?.outcome || row.effectCheck), ['effective', 'no_improvement', '原论文未验证效果', 'failure']);
  assert.equal(shared.rows[2].experiment, undefined);
  assert.notEqual(shared.rows[0].experiment.result.text, shared.rows[1].experiment.result.text);
  assert.equal(shared.rows[0].experiment.result.evidence[0].quote, '成功率从 21 升到 42');
  assert.equal(shared.rows[1].practice.evidence[0].quote, '接触排序');
  assert.equal(shared.rows[0].paper.title, 'Robot Grasp');
  assert.equal(shared.rows[1].paper.title, 'Protein Contacts');
  const keyword = groups.find(group => group.mechanism === '按标题关键词检索论文');
  assert.deepEqual(keyword.rows.map(row => row.id), ['keyword']);
  assert.equal(groups[2].rows[0].metaMethod, undefined);
  assert.equal(groups[2].rows[0].fields.name.text, '旧方法');
  assert.equal(groups[2].rows[0].fields.pipeline.text, '旧流程');
});

test('follow-ups and method candidates follow the generation language without rewriting stored text', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-bilingual-rest-'));
  const prompts = [];
  const quote = 'attention mechanism using evaluated methods';
  const candidateRow = {
    relevance: { kind: 'direct', reason: 'The mechanism matches the topic', evidence: [{ kind: 'paper', page: 1, quote }] },
    metaMethod: {
      structuralProblem: { text: 'Search needs a bound', state: 'known' },
      mechanism: { text: 'Generate a bounded set first', state: 'known' },
      conditions: { text: 'Inputs are bounded', state: 'known' },
    },
    practice: { text: 'Bounded generation in this paper', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
    experiment: {
      metric: { text: 'Score', state: 'known' },
      comparison: { text: 'Method A against Method B', state: 'known' },
      data: { text: 'The reported table', state: 'known' },
      result: { text: 'Method A scores 21', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
      outcome: 'effective',
    },
    fields: {
      name: { text: 'Bounded generation', state: 'known' },
      problem: { text: 'How to find candidates', state: 'known' },
      pipeline: { text: 'Point to generation to candidates', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
      conditions: { text: 'Bounded inputs', state: 'known', evidence: [{ kind: 'paper', page: 1, quote }] },
    },
  };
  const remoteFetch = async (url, options) => {
    const body = JSON.parse(options.body);
    const prompt = typeof body.input === 'string' ? body.input : '';
    prompts.push(prompt);
    if (prompt.startsWith('Task: PaperMaster reading follow-up') || prompt.startsWith('任务：PaperMaster 阅读追问')) {
      const content = JSON.parse(prompt.split('\n\n').at(-1));
      return fixtureStream(url, {
        answer: content.question === '再问一次' ? 'later answer stays separate' : 'stored follow-up answer',
        evidence: [{ kind: 'paper', page: 1, quote }],
      });
    }
    if (prompt.startsWith('Task: PaperMaster method-table candidates')) return fixtureStream(url, { rows: [candidateRow] });
    if (prompt.startsWith('任务：PaperMaster 主题方法表提炼')) return fixtureStream(url, { rows: [] });
    if (prompt.startsWith('任务：PaperMaster 主题相关性复核')) {
      const content = JSON.parse(prompt.split('\n\n').at(-1));
      return fixtureStream(url, { decisions: content.items.map(item => ({ id: item.id, direct: true })) });
    }
    const sample = ['Input', 'Output'].map(title => ({ title, input: 'x', operation: 'copy', output: 'x' }));
    return fixtureStream(url, { summary: 'kept', takeaways: ['one'], markdown: 'stored reading body',
      sample, simulation: { inputs: [] }, evidence: { page: 'invalid' } });
  };
  const vault = { async set() {}, async get() { return 'fixture-key'; } };
  const app = await createApp({ directory, remoteFetch, vault });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  const token = (await (await fetch(app.url + '/api/session')).json()).token;
  async function call(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method,
      headers: { 'x-papermaster-session': token, ...(json !== undefined && { 'content-type': 'application/json' }) },
      ...(json !== undefined && { body: JSON.stringify(json) }),
    });
    const value = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
    return value;
  }
  async function finish(id) {
    for (let index = 0; index < 80; index += 1) {
      const job = await call('jobs/' + id);
      if (!['queued', 'running'].includes(job.status)) return job;
      await delay(20);
    }
    throw new Error('deep read did not finish');
  }

  const uploaded = await fetch(app.url + '/api/papers?name=bilingual.pdf', {
    method: 'POST', headers: { 'x-papermaster-session': token, 'content-type': 'application/pdf' },
    body: pdf('Language paper', 'This article describes algorithms experiments and an attention mechanism using evaluated methods and assumptions.\nTable 1: Main results\nTable 2: Ablation results'),
  });
  assert.equal(uploaded.status, 201);
  const paper = await uploaded.json();
  const connection = await call('connections', { method: 'POST', json: { provider: 'openai', model: 'fixture', key: 'fixture-key' }, status: 201 });
  const job = await finish((await call('jobs', {
    method: 'POST', status: 202, json: { mode: 'deep', papers: [{ id: paper.id }], connectionId: connection.id },
  })).id);
  assert.equal(job.sections[0].title, '论文速览');
  assert.equal(job.sections[0].markdown, 'stored reading body');
  const existing = await call('papers/' + paper.id + '/note');
  const handwritten = await call('papers/' + paper.id + '/note', {
    method: 'PUT', json: { markdown: existing.markdown + '\n\nHandwritten note stays put.', revision: existing.revision },
  });
  prompts.length = 0;

  const followed = await call('settings/language', { method: 'PUT', json: { interface: 'en' } });
  assert.deepEqual(followed, { interface: 'en', generation: null, effective: 'en' });
  const threadId = randomUUID();
  const englishFollow = await call('jobs/' + job.id + '/followups', {
    method: 'POST',
    json: {
      threadId, turnId: randomUUID(), question: 'What does the mechanism assume?', connectionId: connection.id,
      position: { section: 'overview', text: 'stored reading body' },
    },
  });
  assert.equal(englishFollow.turns[0].answer, 'stored follow-up answer');
  assert.equal(englishFollow.turns[0].evidence[0].page, 1);
  assert.equal(englishFollow.turns[0].evidence[0].title, paper.title);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].startsWith('Task: PaperMaster reading follow-up. Write in English.'));
  assert.ok(!prompts[0].includes('使用中文'));
  const noted = await call('jobs/' + job.id + '/followup-note/' + threadId, {
    method: 'POST',
    json: {
      turnId: englishFollow.turns[0].id, text: 'Handwritten excerpt stays.', observation: 'keep this idea',
      kind: 'idea', saveId: randomUUID(),
    },
  });
  assert.match(noted.markdown, /Handwritten note stays put\./);
  assert.match(noted.markdown, /Handwritten excerpt stays\./);
  assert.match(noted.markdown, /提问位置/);
  const table = await call('method-tables', { method: 'POST', json: { title: 'Geometric reasoning' }, status: 201 });
  const draft = await call('method-tables/' + table.id + '/candidates', {
    method: 'POST', json: { papers: [{ id: paper.id, versionId: paper.versionId }], connectionId: connection.id },
  });
  assert.equal(draft.rows[0].fields.name.text, 'Bounded generation');
  const applied = await call('method-tables/' + table.id + '/apply', {
    method: 'POST', json: { token: draft.token, items: [{ id: draft.rows[0].id }] },
  });
  assert.equal(prompts.length, 3);
  assert.ok(prompts[1].startsWith('Task: PaperMaster method-table candidates. Write the candidate rows in English.'));
  assert.ok(!prompts[1].includes('用中文输出候选行'));
  assert.ok(prompts[2].startsWith('任务：PaperMaster 主题相关性复核'));
  const stored = {
    note: noted.markdown,
    follow: englishFollow,
    row: applied.rows[0],
    title: job.sections[0].title,
    markdown: job.sections[0].markdown,
    paperTitle: paper.title,
    citation: englishFollow.turns[0].evidence[0],
  };
  prompts.length = 0;

  const override = await call('settings/language', { method: 'PUT', json: { generation: 'zh' } });
  assert.deepEqual(override, { interface: 'en', generation: 'zh', effective: 'zh' });
  await call('jobs/' + job.id + '/followups', {
    method: 'POST',
    json: {
      threadId: randomUUID(), turnId: randomUUID(), question: '再问一次', connectionId: connection.id,
      position: { section: 'overview', text: 'stored reading body' },
    },
  });
  const emptyDraft = await call('method-tables/' + table.id + '/candidates', {
    method: 'POST', json: { papers: [{ id: paper.id, versionId: paper.versionId }], connectionId: connection.id },
  });
  assert.deepEqual(emptyDraft.rows, []);
  assert.equal(prompts.length, 2);
  assert.ok(prompts[0].startsWith('任务：PaperMaster 阅读追问。使用中文'));
  assert.ok(!prompts[0].includes('Write in English.'));
  assert.ok(prompts[1].startsWith('任务：PaperMaster 主题方法表提炼'));
  assert.ok(prompts[1].includes('用中文输出候选行'));
  assert.ok(!prompts[1].includes('Write the candidate rows in English.'));

  async function assertStored() {
    const threads = await call('jobs/' + job.id + '/followups');
    assert.deepEqual(threads.find(item => item.id === threadId), stored.follow);
    assert.equal((await call('papers/' + paper.id + '/note')).markdown, stored.note);
    assert.deepEqual((await call('method-tables/' + table.id)).rows[0], stored.row);
    const kept = await call('jobs/' + job.id);
    assert.equal(kept.sections[0].title, stored.title);
    assert.equal(kept.sections[0].markdown, stored.markdown);
    assert.equal((await call('library')).papers.find(item => item.id === paper.id).title, stored.paperTitle);
    assert.deepEqual(threads.find(item => item.id === threadId).turns[0].evidence[0], stored.citation);
  }
  await assertStored();
  const switched = await call('settings/language', { method: 'PUT', json: { interface: 'zh', generation: null } });
  assert.deepEqual(switched, { interface: 'zh', generation: null, effective: 'zh' });
  await assertStored();
});

test('import targets accept only the supported public hosts', () => {
  assert.equal(arxivLink('https://arxiv.org/pdf/1706.03762v7.pdf').baseId, '1706.03762');
  assert.equal(githubLink('https://github.com/tensorflow/tensor2tensor.git'), 'https://github.com/tensorflow/tensor2tensor');
  assert.throws(() => arxivLink('https://arxiv.org.example/pdf/1706.03762'));
  assert.throws(() => githubLink('https://github.com@localhost/private/repo'));
});


test('OpenCode v2 connects passively, streams reading and follow-ups, and interrupts at the tool', { timeout: 20_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-opencode-test-'));
  const model = 'fixture/reading/model';
  const rules = [{ action: '*', resource: '*', effect: 'deny' }];
  const inputs = [];
  const sessions = new Map();
  const streams = new Set();
  const interrupts = [];
  let fault;
  const emit = (type, data) => {
    for (const stream of streams) stream.write('data: ' + JSON.stringify({ type, data }) + '\n\n');
  };
  const upstream = createServer(async (req, res) => {
    const finish = (value, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    const [resource, sessionID, action] = req.url.slice('/api/'.length).split('/');
    const session = sessions.get(sessionID);
    let bytes = '';
    for await (const chunk of req) bytes += chunk;
    const body = bytes ? JSON.parse(bytes) : undefined;
    if (resource === 'model') return finish({ data: fault === 'missing-model' ? [] : [
      { providerID: 'fixture', id: 'reading/model', name: 'Reader', enabled: true, variants: [{ id: 'low' }], headers: { secret: 'private-fixture' } },
      { providerID: 'fixture', id: 'other', name: 'Other', enabled: true },
      { providerID: 'fixture', id: 'disabled', name: 'Disabled', enabled: false },
    ] });
    if (resource === 'event') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      streams.add(res);
      res.on('close', () => streams.delete(res));
      res.write('data: {"type":"server.connected"}\n\n');
      return;
    }
    if (resource === 'session' && !sessionID) {
      const id = randomUUID();
      const data = { ...body, id, permissions: fault === 'permissions' ? [] : body.permissions };
      sessions.set(id, { data });
      return finish({ data });
    }
    if (action === 'prompt') {
      inputs.push({ data: session.data, input: body });
      finish({ data: {} });
      const context = JSON.parse(body.text.split('\n\n').at(-1));
      if (fault === 'auth') {
        emit('session.execution.failed', { sessionID, error: { status: 401, message: 'secret-fixture-auth' } });
        return;
      }
      emit('session.text.delta', { sessionID: 'unrelated', delta: 'Wrong session' });
      emit('session.reasoning.delta', { sessionID, delta: 'Private reasoning' });
      const answer = context.question ? { answer: 'The sensors averaged four.\n\nEqual weights were used.', evidence: [] }
        : { markdown: 'Three toy sensors had a mean of four.\n\nThe inputs were 2, 4 and 6.', summary: 'Toy mean', takeaways: ['Equal weights'] };
      const text = JSON.stringify(answer);
      emit('session.text.delta', { sessionID, delta: text.slice(0, 55) });
      if (fault === 'hold') { session.active = true; return; }
      emit('session.text.ended', { sessionID, text });
      emit('session.execution.succeeded', { sessionID });
      return;
    }
    if (action === 'interrupt') {
      interrupts.push(Boolean(session.active));
      session.active = false;
      return finish({ interrupted: interrupts.at(-1) });
    }
    if (req.method === 'DELETE' && session) {
      sessions.delete(sessionID);
      return res.writeHead(204).end();
    }
    finish({}, 404);
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + upstream.address().port;
  const openCodeConnect = async (signal, operation) => {
    if (fault === 'missing') throw new AppError('Missing CLI', 424, 'opencode_missing');
    if (fault === 'version') throw new AppError('Unsupported CLI', 424, 'opencode_version');
    if (fault === 'offline') throw new AppError('Offline', 502, 'opencode_connection');
    return operation((path, { method, body, signal: requestSignal = signal } = {}) =>
      fetch(url + path, { method, signal: requestSignal, body: body && JSON.stringify(body) }), '2.4.1');
  };
  let app = await createApp({ directory, openCodeConnect });
  t.after(async () => {
    await app.close();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  let headers = await sessionHeaders(app);
  async function call(path, { method = 'GET', json, bytes, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, { method, headers: {
      ...headers, ...(json || bytes ? { 'Content-Type': bytes ? 'application/pdf' : 'application/json' } : {}),
    }, body: bytes ?? (json && JSON.stringify(json)) });
    const value = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
    return value;
  }
  const post = (path, json, status = 200) => call(path, { method: 'POST', json, status });
  async function waitFor(find) {
    for (let n = 0; n < 160; n++) {
      const value = await find();
      if (value) return value;
      await delay(20);
    }
    assert.fail('OpenCode fixture did not reach the expected state');
  }
  const catalogPath = 'connections/opencode/models';
  for (const [condition, status, code] of [
    ['missing', 424, 'opencode_missing'], ['version', 424, 'opencode_version'],
    ['offline', 502, 'opencode_connection'], ['missing-model', 424, 'opencode_model'],
  ]) {
    fault = condition;
    assert.equal((await call(catalogPath, { status })).code, code);
  }
  fault = undefined;
  assert.deepEqual(await call(catalogPath), { mode: 'opencode', version: '2.4.1', ready: true, models: [
    { id: model, label: 'Reader', efforts: ['low'] }, { id: 'fixture/other', label: 'Other', efforts: [] },
  ] });
  const connection = await post('connections', { provider: 'opencode', model: 'fixture/other',
    key: 'must-not-be-stored', env: 'IGNORE_API_KEY' }, 201);
  const connectionPath = 'connections/' + connection.id;
  assert.equal(connection.credential, undefined);
  assert.equal((await post(connectionPath + '/check')).model, 'fixture/other');
  const badEffort = await call(connectionPath, { method: 'PATCH', json: { model, effort: 'high' }, status: 422 });
  assert.equal(badEffort.code, 'unsupported_effort');
  assert.equal((await call(connectionPath, { method: 'PATCH', json: { model, effort: 'low' } })).model, model);
  assert.equal(sessions.size, 0);
  assert.equal(inputs.length, 0);

  const paper = await call('papers?name=synthetic.pdf', { method: 'POST', status: 201, bytes: pdf('Toy sensor mean',
    'This synthetic paper reports toy sensors with readings of two, four, and six. Their arithmetic mean was four.') });
  const queued = await post('jobs', { mode: 'skim', papers: [{ id: paper.id }], connectionId: connection.id }, 202);
  const jobPath = 'jobs/' + queued.id;
  const reading = await waitFor(async () => {
    const job = await call(jobPath);
    return ['completed', 'failed'].includes(job.status) && job;
  });
  assert.equal(reading.status, 'completed', reading.errorCode);
  assert.match(reading.sections[0].markdown, /mean of four/);
  assert.deepEqual(inputs[0].data.permissions, rules);
  assert.deepEqual(inputs[0].data.model, { providerID: 'fixture', id: 'reading/model', variant: 'low' });
  assert.deepEqual(Object.keys(inputs[0].input), ['text']);
  assert.match(inputs[0].input.text, /^Keep your answer within approximately 3400 output tokens\./);

  const path = jobPath + '/followups';
  const common = { threadId: randomUUID(), connectionId: connection.id, position: { section: reading.sections[0].key, text: '' } };
  const last = thread => thread.turns.at(-1);
  const ask = question => ({ ...common, turnId: randomUUID(), question });
  const first = await post(path, ask('What was the mean?'));
  const second = await post(path, ask('Why use equal weights?'));
  assert.deepEqual(second.turns.map(turn => turn.status), ['completed', 'completed']);
  const turnContext = JSON.parse(inputs.at(-1).input.text.split('\n\n').at(-1));
  assert.equal(turnContext.history[0].answer, last(first).answer);
  assert.doesNotMatch(last(second).answer, /Wrong session|Private reasoning/);
  assert.equal(new Set(inputs.map(item => item.data.id)).size, inputs.length);

  fault = 'hold';
  const held = ask('Continue with a longer explanation.');
  const running = await post(path + '?background=1', held, 202);
  await waitFor(() => [...sessions.values()].some(session => session.active));
  const stopped = await post(path + '/' + common.threadId + '/stop', { turnId: held.turnId, attempt: last(running).attempt });
  assert.equal(last(stopped).status, 'cancelled');
  assert.deepEqual(interrupts, [true]);
  assert.equal(sessions.size, 0);

  fault = 'permissions';
  const rejected = await post(path, { ...ask('Permission check'), threadId: randomUUID() }, 502);
  assert.equal(rejected.code, 'opencode_permissions');
  assert.equal(inputs.length, 4);
  fault = 'auth';
  const auth = await post(path, { ...ask('Authentication check'), threadId: randomUUID() }, 424);
  assert.equal(auth.code, 'opencode_auth');
  assert.doesNotMatch(auth.error, /secret-fixture-auth/);
  await app.close();
  app = await createApp({ directory, openCodeConnect });
  headers = await sessionHeaders(app);
  assert.deepEqual((await call(jobPath)).sections, reading.sections);
  const recovered = (await call(path)).find(thread => thread.id === common.threadId);
  assert.deepEqual(recovered.turns.slice(0, 2), second.turns);
  assert.equal(recovered.turns[2].status, 'cancelled');
});

test('sidebar follow-ups recover one pinned turn across disconnect, stop, failure and restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-sidebar-'));
  const quote = 'A bounded candidate set limits the search.';
  const calls = [];
  let phase = 'hold';
  const codex = {
    models: async () => ({ models: [] }),
    generate: async ({ prompt, onDelta, model, signal }) => {
      const input = JSON.parse(prompt.split('\n\n').at(-1));
      calls.push(input);
      if (phase === 'hold') {
        onDelta('{"answer":"A visible paragraph.\\n\\n$$\\nx+');
        await delay(60_000, undefined, { signal });
      }
      if (phase === 'fail') throw new Error('fixture failure');
      const value = { answer: 'Completed explanation.\n\nA second paragraph.',
        evidence: [{ kind: 'paper', page: 1, quote }, { kind: 'paper', page: 1, quote: 'Invented source' }] };
      onDelta(JSON.stringify(value));
      return { text: JSON.stringify(value), model };
    },
  };
  let app = await createApp({ directory, codex });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); });
  let headers = await sessionHeaders(app);
  async function call(path, { method = 'GET', json, status = 200 } = {}) {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { ...headers, ...(json && { 'content-type': 'application/json' }) }, body: json && JSON.stringify(json) });
    const value = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
    return value;
  }
  const upload = await fetch(app.url + '/api/papers?name=sidebar.pdf', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/pdf' },
    body: pdf('Sidebar fixture', quote + ' This study compares the methods, explains their assumptions, and reports experimental outcomes.'),
  });
  assert.equal(upload.status, 201);
  const paper = await upload.json();
  const connection = await call('connections', { method: 'POST', status: 201, json: { provider: 'codex', model: 'fixture' } });
  const job = { id: randomUUID(), mode: 'deep', status: 'completed', connectionId: connection.id,
    references: [{ id: paper.id, versionId: paper.versionId }],
    sections: [{ key: 'mechanism', title: 'Mechanism', markdown: 'A mechanism.' },
      { key: 'overview', title: 'Overview', markdown: 'An overview.' }],
    interaction: { components: { formula: { status: 'ready', source: { page: 1 } } } } };
  const oldPosition = { section: 'overview', title: 'Overview', text: '' };
  const legacy = { id: randomUUID(), jobId: job.id, origin: oldPosition, turns: [
    { id: randomUUID(), question: 'Old question', position: oldPosition, answer: 'Old answer', evidence: [] },
  ] };
  const stored = await openLibrary(directory);
  stored.put('jobs', job);
  stored.put('followups', legacy);
  stored.close();

  const path = 'jobs/' + job.id + '/followups';
  const input = { threadId: randomUUID(), turnId: randomUUID(), question: 'Why bound the candidates?',
    position: { section: 'mechanism', component: 'formula', text: 'A selected formula' } };
  const post = json => call(path + '?background=1', { method: 'POST', json, status: 202 });
  const stop = attempt => call(path + '/' + input.threadId + '/stop', {
    method: 'POST', json: { turnId: input.turnId, attempt },
  });
  const last = thread => thread.turns.at(-1);
  async function waitFor(threadId, matches) {
    for (let index = 0; index < 100; index++) {
      const thread = (await call(path)).find(item => item.id === threadId);
      if (thread && matches(last(thread))) return thread;
      await delay(20);
    }
    assert.fail('Follow-up did not reach the expected state');
  }

  const [accepted, duplicate] = await Promise.all([post(input), post(input)]);
  assert.equal(last(accepted).id, input.turnId);
  assert.equal(last(duplicate).status, 'running');
  const streaming = await waitFor(input.threadId, turn => Boolean(turn.answer));
  assert.equal(last(streaming).status, 'running');
  assert.equal(last(streaming).answer, 'A visible paragraph.');
  assert.equal(streaming.origin.page, 1);
  const disconnected = new AbortController();
  const waiting = fetch(app.url + '/api/' + path, { method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(input), signal: disconnected.signal });
  // A synchronous client may disconnect while the server continues the same turn.
  await delay(20);
  disconnected.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(last(await waitFor(input.threadId, turn => turn.status === 'running')).answer, 'A visible paragraph.');
  assert.equal(calls.length, 1);
  await call(path + '/' + input.threadId, { method: 'DELETE', status: 409 });
  const stopped = await stop(1);
  assert.deepEqual(last(stopped), { ...last(streaming), status: 'cancelled' });
  assert.equal(last(await post(input)).status, 'cancelled', 'resending a submission never restarts it');

  phase = 'fail';
  await post({ ...input, retryAttempt: 1 });
  const failed = await waitFor(input.threadId, turn => turn.status === 'failed');
  assert.equal(last(failed).answer, 'A visible paragraph.');
  await post({ ...input, retryAttempt: 1 });
  assert.equal(calls.length, 2, 'a replay of the failed retry does not invoke the provider');

  phase = 'hold';
  await post({ ...input, retryAttempt: 2 });
  await waitFor(input.threadId, turn => turn.attempt === 3 && calls.length === 3);
  assert.equal(last(await stop(1)).status, 'running', 'a delayed stop cannot interrupt the next attempt');
  await app.close();
  app = await createApp({ directory, codex });
  headers = await sessionHeaders(app);
  const interrupted = await waitFor(input.threadId, turn => turn.status === 'interrupted');
  assert.equal(last(interrupted).answer, 'A visible paragraph.');
  assert.equal(calls.length, 3);
  assert.deepEqual((await call(path)).find(item => item.id === legacy.id), legacy);

  phase = 'finish';
  await post({ ...input, retryAttempt: 3, question: 'replacement question', position: oldPosition });
  const completed = await waitFor(input.threadId, turn => turn.status === 'completed');
  assert.equal(completed.turns.length, 1);
  assert.equal(last(completed).question, input.question);
  assert.equal(last(completed).id, input.turnId);
  assert.equal(last(completed).answer, 'Completed explanation.\n\nA second paragraph.');
  assert.equal(last(completed).evidence.length, 1);

  const next = await call(path, { method: 'POST', json: { ...input, turnId: randomUUID(), question: 'And why?',
    position: oldPosition } });
  assert.deepEqual(last(next).position, completed.origin);
  assert.equal(calls.at(-1).history[0].answer, last(completed).answer);
  const separate = await call(path, { method: 'POST', json: { ...input, threadId: randomUUID(), turnId: randomUUID(),
    position: { ...oldPosition, text: 'An overview', at: 0 } } });
  assert.equal(separate.origin.section, 'overview');
  assert.equal(separate.origin.at, 0);
  assert.deepEqual(calls.at(-1).history, []);
  const save = { turnId: input.turnId, text: 'Edited excerpt', saveId: randomUUID() };
  const note = await call('jobs/' + job.id + '/followup-note/' + input.threadId, { method: 'POST', json: save });
  assert.match(note.markdown, /chapter=mechanism&thread=[^&]+&turn=[^&]+&component=formula/);
  assert.match(note.markdown, /Edited excerpt/);
  assert.ok(note.markdown.includes('pdf=' + paper.versionId));
  assert.doesNotMatch(note.markdown, /Completed explanation/);
  assert.equal((await call('jobs/' + job.id + '/followup-note/' + input.threadId, { method: 'POST', json: save })).revision, note.revision);
});
