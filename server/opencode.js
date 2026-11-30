import { spawn } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { AppError } from './errors.js';

const denyTools = { action: '*', resource: '*', effect: 'deny' };
const missing = () => new AppError('未找到 OpenCode CLI。请在本机安装 OpenCode。', 424, 'opencode_missing');
const versionError = () => new AppError('此连接需要 OpenCode 2.4.1 或更新的 v2 版本。', 424, 'opencode_version');
const unavailable = () => new AppError('无法连接本机 OpenCode 服务。请检查安装并重试。', 502, 'opencode_connection');
const noModel = () => new AppError('OpenCode 中没有所选模型。请在 OpenCode 配置提供方，再刷新模型列表。', 424, 'opencode_model');
const streamError = () => new AppError('OpenCode 未完成文本生成。请检查连接并重试。', 502, 'opencode_stream');

async function executable() {
  if (process.env.PAPERMASTER_OPENCODE_PATH) return process.env.PAPERMASTER_OPENCODE_PATH;
  if (process.platform !== 'win32') return 'opencode';
  for (const directory of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    // The official npm distribution puts its native binary behind a .cmd shim.
    for (const file of [join(directory, 'opencode.exe'), join(directory, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe')]) {
      if (await access(file).then(() => true, () => false)) return file;
    }
  }
  throw missing();
}

function launch(command, args, directory, signal, lineValue) {
  signal.throwIfAborted();
  const child = spawn(command, args, { cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  const closed = new Promise(resolve => child.once('close', resolve));
  const ready = new Promise((resolve, reject) => {
    child.once('error', error => reject(error.code === 'ENOENT' ? missing() : unavailable()));
    child.once('close', () => reject(unavailable()));
    lines.on('line', line => {
      const value = lineValue(line);
      if (value) resolve(value);
    });
  });
  return { child, ready, async stop() { child.kill(); await closed; lines.close(); } };
}

async function whileStarting(process, signal) {
  const abort = () => process.child.kill();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try { return await process.ready; }
  catch (error) {
    if (signal.aborted) throw unavailable();
    throw error;
  } finally { signal.removeEventListener('abort', abort); }
}

async function localOpenCode(signal, operation) {
  const startup = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
  const command = await executable();
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-opencode-'));
  let server;
  try {
    const probe = launch(command, ['--version'], directory, startup, line => line.trim());
    let version;
    try {
      const reported = await whileStarting(probe, startup);
      const match = /^(?:opencode\s+)?v?(2)\.(\d+)\.(\d+)$/.exec(reported);
      if (!match || Number(match[2]) < 4 || (Number(match[2]) === 4 && Number(match[3]) < 1)) throw versionError();
      version = match.slice(1).join('.');
    } finally { await probe.stop(); }

    let url, password;
    server = launch(command, ['serve', '--hostname', '127.0.0.1', '--port', '0'], directory, startup, line => {
      url ||= /^server listening on (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1];
      password ||= /^server password (\S+)$/.exec(line)?.[1];
      if (url && password) return url;
    });
    await whileStarting(server, startup);
    const headers = { Authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') };
    const request = async (path, { method = 'GET', body, signal = startup } = {}) => {
      let response;
      try {
        response = await fetch(url + path, { method, signal, redirect: 'error', headers: {
          ...headers, ...(body !== undefined && { 'Content-Type': 'application/json' }),
        }, body: body === undefined ? undefined : JSON.stringify(body) });
      } catch {
        signal.throwIfAborted();
        throw unavailable();
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw responseError(response.status);
      }
      return response;
    };
    const info = await json(await request('/api/info'));
    if (info.version?.replace(/^v/, '') !== version) throw versionError();
    return await operation(request, version);
  } catch (error) {
    signal.throwIfAborted();
    if (startup.aborted && !(error instanceof AppError)) throw unavailable();
    throw error;
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

function responseError(status) {
  if ([401, 403].includes(status)) return new AppError('OpenCode 模型认证失败。请在 OpenCode 重新认证。', 424, 'opencode_auth');
  if (status === 429) return new AppError('OpenCode 模型达到用量或速率限制。', 429, 'model_limit');
  return unavailable();
}

async function json(response) {
  try { return await response.json(); }
  catch { throw unavailable(); }
}

async function catalog(request, version, signal, selected) {
  // A fresh v2 server can return an empty snapshot while its provider plugins load.
  // Give the full picker snapshot time to include providers that register after built-ins.
  for (const wait of [0, 1000, 750, 2000]) {
    if (wait) await delay(wait, undefined, { signal });
    const { data } = await json(await request('/api/model'));
    if (!Array.isArray(data)) throw unavailable();
    const models = data.filter(item => item.enabled && item.providerID && item.id).map(item => ({
      id: item.providerID + '/' + item.id,
      label: item.name || item.id,
      efforts: (item.variants || []).map(variant => variant.id).filter(id => id && !['default', 'connection'].includes(id)),
    }));
    if (selected ? models.some(item => item.id === selected) : wait && models.length) {
      return { mode: 'opencode', version, ready: true, models };
    }
  }
  throw noModel();
}

export function openCode({ connect = localOpenCode, events }) {
  return {
    catalog(signal, selected) { return connect(signal, (request, version) => catalog(request, version, signal, selected)); },
    generate({ model, prompt, signal, onDelta, effort, maxTokens }) {
      return connect(signal, async (request, version) => {
        const modelEntry = (await catalog(request, version, signal, model)).models.find(item => item.id === model);
        if (!modelEntry) throw noModel();
        if (effort && effort !== 'default' && !modelEntry.efforts.includes(effort)) {
          throw new AppError('此 OpenCode 模型不支持所选思考强度。', 422, 'unsupported_effort');
        }
        const slash = model.indexOf('/');
        const modelRef = { providerID: model.slice(0, slash), id: model.slice(slash + 1),
          ...(effort && effort !== 'default' && { variant: effort }) };
        signal.throwIfAborted();
        const { data: session } = await json(await request('/api/session', {
          method: 'POST', signal: AbortSignal.timeout(10_000),
          body: { title: 'PaperMaster', model: modelRef, permissions: [denyTools] },
        }));
        if (!session?.id) throw unavailable();
        const path = '/api/session/' + encodeURIComponent(session.id);
        let dispatched = false;
        let finished = false;
        const stream = new AbortController();
        try {
          if (session.permissions?.length !== 1 || Object.entries(denyTools).some(([key, value]) => session.permissions[0]?.[key] !== value)) {
            throw new AppError('OpenCode 未应用文本任务权限，已停止。', 502, 'opencode_permissions');
          }
          const streamSignal = AbortSignal.any([stream.signal, signal]);
          const response = await request('/api/event', { signal: streamSignal });
          if (!response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) throw streamError();
          const incoming = events(response.body);
          const connected = await incoming.next();
          if (connected.done || JSON.parse(connected.value).type !== 'server.connected') throw streamError();
          signal.throwIfAborted();
          dispatched = true;
          // Let dispatch settle before interrupting so that Stop cannot race ahead of the prompt.
          await json(await request(path + '/prompt', { method: 'POST', signal: AbortSignal.timeout(10_000),
            body: { text: 'Keep your answer within approximately ' + maxTokens + ' output tokens.\n\n' + prompt } }));
          const parts = new Map();
          for await (const event of incoming) {
            signal.throwIfAborted();
            const { type, data } = JSON.parse(event);
            if (data?.sessionID !== session.id) continue;
            if (type === 'session.text.delta' || type === 'session.text.ended') {
              const key = data.assistantMessageID + ':' + data.ordinal;
              const previous = parts.get(key) || '';
              if (type === 'session.text.delta' && typeof data.delta === 'string') {
                parts.set(key, previous + data.delta);
                onDelta?.(data.delta);
              }
              if (type === 'session.text.ended' && typeof data.text === 'string') {
                parts.set(key, data.text);
                if (data.text.startsWith(previous) && data.text.length > previous.length) onDelta?.(data.text.slice(previous.length));
              }
            }
            if (type === 'session.execution.succeeded') {
              finished = true;
              const text = [...parts.values()].join('');
              if (!text.trim()) throw streamError();
              return { text, model, ...(effort && { effort }) };
            }
            if (type === 'session.execution.failed') {
              finished = true;
              if ([401, 403, 429].includes(data.error?.status)) throw responseError(data.error.status);
              if (/auth|credential/i.test(data.error?.type || '')) throw responseError(401);
              throw streamError();
            }
            if (type === 'session.execution.interrupted' || type === 'permission.asked' || type === 'session.tool.called') throw streamError();
          }
          throw streamError();
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof AppError) throw error;
          throw streamError();
        } finally {
          if (dispatched && !finished) {
            await request(path + '/interrupt', { method: 'POST', signal: AbortSignal.timeout(3000) })
              .then(json).catch(() => {});
          }
          stream.abort();
          await request(path, { method: 'DELETE', signal: AbortSignal.timeout(3000) }).catch(() => {});
        }
      });
    },
  };
}
