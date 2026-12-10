import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { AppError, requiredText } from './errors.js';
import { codexGenerate, codexModels, codexStatus } from './codex.js';
import { openCode } from './opencode.js';
import { cliModelId, cliModels, isCliModel, supportsCliImages } from './cli-models.js';

export const providers = {
  codex: { label: 'Codex 订阅' },
  opencode: { label: 'OpenCode' },
  'claude-code': { label: 'Claude Code', env: 'ANTHROPIC_API_KEY' },
  antigravity: { label: 'Antigravity CLI' },
  openai: { label: 'OpenAI API', api: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY' },
  compatible: { label: 'OpenAI 兼容端点', env: 'PAPERMASTER_COMPATIBLE_API_KEY' },
  claude: { label: 'Claude 原生 API', api: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY' },
  gemini: { label: 'Gemini 原生 API', api: 'https://generativelanguage.googleapis.com/v1beta', env: 'GEMINI_API_KEY' },
};

function rejectsJsonFormat(body) {
  // Some compatible endpoints report only the kind of validation error.
  const generic = /^(?:(?:unsupported|unknown|unrecognized|unexpected|rejected)[ _-]+(?:parameter|option|field)|(?:parameter|option|field) (?:is )?(?:not supported|rejected))[.!]?$/i;
  const option = /\b(?:response_format|json_object)\b/i;
  const reason = /unsupported|not supported|does not support|unknown|unrecognized|unexpected|rejected|invalid|not allowed|not permitted|unavailable|extra[ _]input|extra_forbidden/i;
  let details = body;
  try {
    const parsed = JSON.parse(body);
    details = parsed?.error ?? parsed;
  } catch { /* A compatible endpoint may use plain text. */ }
  if (Array.isArray(details?.detail) && details.detail.length) {
    return details.detail.every(entry => Array.isArray(entry?.loc) && entry.loc.some(part => typeof part === 'string' && option.test(part)) &&
      [entry.msg, entry.type].some(value => typeof value === 'string' && reason.test(value)));
  }
  const parameter = details?.param || details?.parameter || details?.field;
  if (parameter) return option.test(parameter);
  const messages = typeof details === 'string' ? [details] : [details?.message, details?.code];
  return messages.some(message => typeof message === 'string' &&
    (generic.test(message.trim()) || (option.test(message) && reason.test(message))));
}

export function modelServices(library, vault, remoteFetch = fetch, codex = { generate: codexGenerate, models: codexModels, status: codexStatus }, openCodeConnect, cliSpawn) {
  const opencode = openCode({ connect: openCodeConnect, events: sseEvents });
  const cli = cliModels(cliSpawn);
  let catalog;
  let loadedAt = 0;
  let loading;
  async function listCodexModels(refresh = false) {
    if (!refresh && catalog && Date.now() - loadedAt < 60_000) return catalog;
    loading ??= Promise.resolve().then(() => codex.models(AbortSignal.timeout(25_000))).then(result => {
      catalog = result;
      loadedAt = Date.now();
      return result;
    }).finally(() => { loading = undefined; });
    return loading;
  }

  async function resolveEffort(connection, selected) {
    const effort = selected === undefined || selected === 'connection' ? connection.effort || 'default' : selected;
    if (connection.provider === 'opencode') {
      if (effort !== 'default' && effort !== connection.effort) {
        validateOpenCodeModel(await listOpenCodeModels(undefined, connection.model), connection.model, effort);
      }
      return effort;
    }
    if (connection.provider !== 'codex') {
      if (effort !== 'default') throw new AppError('此模型连接没有可选择的思考强度。', 422, 'unsupported_effort');
      return undefined;
    }
    if (effort === 'default') return effort;
    const models = await listCodexModels();
    const model = connection.model ? models.find(item => item.id === connection.model) : models.find(item => item.isDefault);
    if (!model?.efforts?.includes(effort)) throw new AppError('所选模型不支持此思考强度。请重新选档或沿用模型默认。', 422, 'unsupported_effort');
    return effort;
  }
  async function save(input) {
    const provider = requiredText(input.provider, '服务商', 40);
    if (!Object.hasOwn(providers, provider)) throw new AppError('未知的模型服务商。');
    const definition = providers[provider];
    const id = randomUUID();
    const label = input.label ? requiredText(input.label, '连接名称', 80) : definition.label;
    const useLocalClaude = provider === 'claude-code' && (input.credentialSource === 'local' || (!input.key && !input.env));
    const model = provider === 'codex' && !input.model ? '' : isCliModel(provider)
      ? cliModelId(input.model, { claude: provider === 'claude-code', allowDefault: useLocalClaude }) : requiredText(input.model, '模型名', 180);
    if (isCliModel(provider)) await resolveEffort({ provider }, input.effort);
    if (provider === 'antigravity') await validateAntigravityModel(model);
    let base = definition.api;
    let credential;
    if (provider === 'compatible') {
      let url;
      try { url = new URL(requiredText(input.base, 'Base URL', 300)); } catch { throw new AppError('请输入有效的 Base URL。'); }
      if (url.username || url.password || url.search || url.hash ||
          !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
        throw new AppError('Base URL 必须使用 HTTPS。本机端点可使用 HTTP。');
      }
      base = url.href.replace(/\/+$/, '');
    }
    if (useLocalClaude) {
      credential = 'local';
    } else if (definition.env) {
      if (input.key) {
        const key = requiredText(input.key, 'API Key', 4096);
        if (/[^\x21-\x7e]/.test(key)) throw new AppError('API Key 含无效字符。');
        await vault.set(id, key);
        credential = 'vault';
      } else {
        const env = input.env || definition.env;
        if (typeof env !== 'string' || !/^[A-Z][A-Z0-9_]{2,99}$/.test(env) || !/API_KEY$/.test(env)) throw new AppError('请输入以 API_KEY 结尾的环境变量名。');
        credential = env;
      }
    }
    const entry = { id, provider, label, model, base, credential };
    let effort;
    if (provider === 'opencode') {
      effort = input.effort ?? 'default';
      validateOpenCodeModel(await listOpenCodeModels(undefined, model), model, effort);
    } else if (provider === 'codex') {
      effort = await resolveEffort(entry, input.effort);
    }
    const connection = library.put('connections', { ...entry, effort });
    if (!library.get('settings', 'default')) library.put('settings', { id: 'default', connectionId: id });
    return connection;
  }

  async function remove(id) {
    const connection = library.get('connections', id);
    if (!connection) throw new AppError('请求的记录不存在。', 404);
    library.remove('connections', id);
    if (library.get('settings', 'default')?.connectionId === id) library.remove('settings', 'default');
    if (connection.credential === 'vault') {
      try { await vault.delete?.(id); } catch { /* The connection row is already gone. */ }
    }
    return { id };
  }

  async function generate(connection, prompt, { signal, onDelta, maxTokens = 3000, images = [], jsonObject = false, effort = connection.effort } = {}) {
    const timeout = AbortSignal.timeout(240_000);
    signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    if (connection.provider === 'codex') {
      const result = await codex.generate({ model: connection.model, prompt, signal, onDelta, images,
        effort: effort === 'default' ? undefined : effort });
      return { ...result, ...(effort && { effort }) };
    }
    if (connection.provider === 'opencode') {
      if (images.length) throw new AppError('OpenCode 阅读连接仅支持文本输入。', 422, 'model_image_input');
      return opencode.generate({ model: connection.model, prompt, signal, onDelta, effort, maxTokens });
    }
    if (isCliModel(connection.provider)) {
      if (images.length && !supportsCliImages(connection.provider)) {
        throw new AppError('此 CLI 阅读连接仅支持文本输入。', 422, 'model_image_input');
      }
      const useLocalClaude = connection.provider === 'claude-code' && connection.credential === 'local';
      const key = connection.provider === 'claude-code' && !useLocalClaude ? await connectionKey(connection) : undefined;
      return cli.generate(connection.provider, { model: connection.model, prompt, signal, onDelta, key, useLocalClaude, images });
    }
    const key = await connectionKey(connection);
    const png = await Promise.all(images.map(path => readFile(path).then(contents => contents.toString('base64'))));
    const { path, body, headers, delta, done } = requestFor(connection.provider, connection.model, prompt, key, maxTokens, png);
    const url = connection.base + path;
    const send = payload => remoteFetch(url, { method: 'POST', signal, redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) });
    let response;
    try {
      signal.throwIfAborted();
      if (jsonObject && connection.provider === 'compatible') {
        response = await send({ ...body, response_format: { type: 'json_object' } });
        if ([400, 422].includes(response.status)) {
          const rejection = await response.text();
          signal.throwIfAborted();
          if (rejectsJsonFormat(rejection)) response = await send(body);
        }
      } else response = await send(body);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new AppError('模型端点连接失败。请检查地址与网络。', 502, 'model_network');
    }
    signal.throwIfAborted();
    if (!response.ok) {
      if (!response.bodyUsed) await response.body?.cancel();
      if (response.status === 429) throw new AppError('模型连接达到用量或速率限制。可稍后重试或手动切换。', 429, 'model_limit');
      if ([401, 403].includes(response.status)) throw new AppError('模型连接认证失败或无权使用该模型。', 424, 'model_auth');
      if (png.length && [400, 415, 422].includes(response.status)) {
        throw new AppError('连接未接受图片输入。', 422, 'model_image_input');
      }
      throw new AppError(`模型服务返回 HTTP ${response.status}。请检查模型名和端点。`, 502, 'model_response');
    }
    let text = '';
    let model = connection.model;
    let finished = false;
    for await (const event of sseEvents(response.body)) {
      if (event === '[DONE]') { finished = true; break; }
      let data;
      try { data = JSON.parse(event); } catch { throw new AppError('模型服务返回了无法识别的流式结果。', 502, 'model_stream'); }
      if (data.error || ['error', 'response.failed', 'response.incomplete'].includes(data.type)) {
        throw new AppError('模型服务未完成生成。请检查连接并重试。', 502, 'model_stream');
      }
      const part = delta(data);
      if (typeof part === 'string' && part) { text += part; onDelta?.(part); }
      model = data.response?.model || data.model || data.message?.model || data.modelVersion || model;
      if (done(data)) { finished = true; break; }
    }
    signal.throwIfAborted();
    if (!finished || !text.trim()) throw new AppError('模型回复为空或在完成前断开。', 502, 'model_stream');
    return { text, model };
  }

  function listOpenCodeModels(signal = AbortSignal.timeout(30_000), selected) {
    return opencode.catalog(signal, selected);
  }

  async function connectionKey(connection) {
    const key = connection.credential === 'vault' ? await vault.get(connection.id) : process.env[connection.credential];
    if (!key) throw new AppError('此连接找不到 API Key。请检查本机凭证或环境变量。', 424, 'missing_key');
    return key;
  }

  async function validateAntigravityModel(model) {
    const { models } = await cli.catalog();
    if (!models.some(entry => entry.id === model)) throw new AppError('Antigravity 无法使用所选模型。', 422, 'cli_model');
  }

  async function changeModel(connection, { model, effort }) {
    if (connection.provider === 'opencode') {
      const nextModel = requiredText(model, '模型名', 180);
      const nextEffort = effort ?? connection.effort ?? 'default';
      validateOpenCodeModel(await listOpenCodeModels(undefined, nextModel), nextModel, nextEffort);
      return library.put('connections', { ...connection, model: nextModel, effort: nextEffort });
    }
    if (isCliModel(connection.provider)) {
      const claude = connection.provider === 'claude-code';
      const nextModel = cliModelId(model, { claude, allowDefault: claude && connection.credential === 'local' });
      await resolveEffort(connection, effort);
      if (connection.provider === 'antigravity') await validateAntigravityModel(nextModel);
      return library.put('connections', { ...connection, model: nextModel });
    }
    if (connection.provider !== 'codex') throw new AppError('此入口仅支持切换本机工具的模型。');
    const next = { ...connection, model: model === '' ? '' : requiredText(model, '模型名', 180) };
    return library.put('connections', { ...next, effort: await resolveEffort(next, effort) });
  }

  return {
    save, remove, generate, resolveEffort, listCodexModels, listOpenCodeModels, listAntigravityModels: cli.catalog,
    listClaudeCodeModels: cli.claudeCatalog, changeModel,
    async check(connection, signal) {
      if (connection.provider === 'codex') return codex.status(AbortSignal.timeout(25_000));
      if (connection.provider === 'opencode') {
        const report = await listOpenCodeModels(signal, connection.model);
        validateOpenCodeModel(report, connection.model, connection.effort);
        return { ...report, model: connection.model };
      }
      const result = await generate(connection, 'Reply with exactly: OK', { signal, maxTokens: 256 });
      return { model: result.model, mode: isCliModel(connection.provider) ? connection.provider : 'api' };
    },
  };
}

function validateOpenCodeModel({ models }, model, effort) {
  const entry = models.find(item => item.id === model);
  if (!entry) throw new AppError('OpenCode 中没有所选模型。请刷新模型列表。', 424, 'opencode_model');
  if (effort !== undefined && effort !== 'default' && !entry.efforts.includes(effort)) {
    throw new AppError('此 OpenCode 模型不支持所选思考强度。', 422, 'unsupported_effort');
  }
}

function requestFor(provider, model, prompt, key, maxTokens, png) {
  const imageUrl = data => 'data:image/png;base64,' + data;
  if (provider === 'openai') return {
    path: '/responses', headers: { Authorization: 'Bearer ' + key },
    body: { model, input: png.length ? [{ role: 'user', content: [{ type: 'input_text', text: prompt },
      ...png.map(data => ({ type: 'input_image', image_url: imageUrl(data) }))] }] : prompt, stream: true, store: false, max_output_tokens: maxTokens },
    delta: data => data.type === 'response.output_text.delta' && data.delta,
    done: data => data.type === 'response.completed',
  };
  if (provider === 'claude') return {
    path: '/messages', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: { model, messages: [{ role: 'user', content: png.length ? [{ type: 'text', text: prompt },
      ...png.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }))] : prompt }],
      max_tokens: maxTokens, stream: true },
    delta: data => data.type === 'content_block_delta' && data.delta?.text,
    done: data => data.type === 'message_stop',
  };
  if (provider === 'gemini') return {
    path: '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':streamGenerateContent?alt=sse',
    headers: { 'x-goog-api-key': key },
    body: { contents: [{ role: 'user', parts: [{ text: prompt }, ...png.map(data => ({ inlineData: { mimeType: 'image/png', data } }))] }],
      generationConfig: { maxOutputTokens: maxTokens } },
    delta: data => data.candidates?.[0]?.content?.parts?.filter(item => !item.thought).map(item => item.text || '').join(''),
    done: data => Boolean(data.candidates?.[0]?.finishReason),
  };
  return {
    path: '/chat/completions', headers: { Authorization: 'Bearer ' + key },
    body: { model, messages: [{ role: 'user', content: png.length ? [{ type: 'text', text: prompt },
      ...png.map(data => ({ type: 'image_url', image_url: { url: imageUrl(data) } }))] : prompt }], stream: true, max_tokens: maxTokens },
    delta: data => data.choices?.[0]?.delta?.content,
    done: data => Boolean(data.choices?.[0]?.finish_reason),
  };
}

export async function* sseEvents(body) {
  let buffer = '';
  let data = [];
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end).replace(/\r$/, '');
      buffer = buffer.slice(end + 1);
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      else if (!line && data.length) { yield data.join('\n'); data = []; }
    }
    if (buffer.length > 1_000_000) throw new AppError('模型流式事件过大。', 502);
  }
  if (buffer.startsWith('data:')) data.push(buffer.slice(5).trimStart());
  if (data.length) yield data.join('\n');
}
