import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { AppError } from './errors.js';

const commands = {
  'claude-code': { binary: 'claude', override: 'PAPERMASTER_CLAUDE_CODE_PATH', label: 'Claude Code' },
  antigravity: { binary: 'agy', override: 'PAPERMASTER_ANTIGRAVITY_PATH', label: 'Antigravity CLI' },
};
const claudeArgs = ['--bare', '--print', '--no-session-persistence', '--strict-mcp-config',
  '--disable-slash-commands', '--output-format', 'stream-json', '--verbose', '--tools', '', '--disallowed-tools', '*'];

export const isCliModel = provider => Object.hasOwn(commands, provider);
const modelId = /^[a-z\d][a-z\d._:/-]{0,179}$/i;
const claudeModel = /^[a-z\d][a-z\d._:/@-]*(?:\[1m\])?$/i;

export function cliModelId(model, { claude = false, allowDefault = false } = {}) {
  const id = typeof model === 'string' ? model.trim() : model;
  if (allowDefault && (id == null || id === '')) return '';
  if (typeof id !== 'string' || id.length > 180 || !(claude ? claudeModel : modelId).test(id)) {
    throw new AppError('请输入有效的 CLI 模型名。', 422, 'cli_model');
  }
  return id;
}

const claudeProviderVariable = /^ANTHROPIC_(?:API_KEY|AUTH_TOKEN|BASE_URL|CUSTOM_HEADERS|MODEL|DEFAULT_MODEL|DEFAULT_(?:HAIKU|SONNET|OPUS|FABLE)_MODEL(?:_NAME|_DESCRIPTION)?)$/i;

async function localClaudeProvider() {
  const path = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json');
  let settings;
  try { settings = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new AppError('无法读取本机 Claude Code 设置。', 424, 'cli_config');
  }
  const providerVariables = entries => Object.fromEntries(Object.entries(entries ?? {})
    .filter(([name, value]) => claudeProviderVariable.test(name) && typeof value === 'string')
    .map(([name, value]) => [name.toUpperCase(), value]));
  const configured = providerVariables(settings?.env);
  // Treat the CC Switch endpoint and its credentials as a unit.
  const hasLocalEndpoint = configured.ANTHROPIC_BASE_URL || configured.ANTHROPIC_API_KEY || configured.ANTHROPIC_AUTH_TOKEN;
  const env = { ...(!hasLocalEndpoint && providerVariables(process.env)), ...configured };
  if (!env.ANTHROPIC_MODEL && typeof settings?.model === 'string') env.ANTHROPIC_MODEL = settings.model;
  if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) {
    throw new AppError('本机 Claude Code 未配置提供方密钥。请在 CC Switch 中启用提供方。', 424, 'cli_local_auth');
  }
  return env;
}

function claudeEnvironment(directory, providerEnv) {
  // Keep hooks, plugins and subscription sessions outside the temporary profile.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => (
    !/^(ANTHROPIC_.*|CLAUDE_CONFIG_DIR|CLAUDE_CODE_(?:OAUTH_TOKEN|USE_.*|SETTINGS)|CLAUDECODE)$/i.test(name)
  )));
  return { ...env, ...providerEnv, CLAUDE_CONFIG_DIR: directory };
}

function claudeCatalogModels(rows, providerEnv) {
  const models = new Map();
  const add = (id, label) => {
    if (typeof id !== 'string' || id === 'default' || id.length > 180 || !claudeModel.test(id)) return;
    const key = id.replace(/\[1m\]$/i, '[1m]');
    const previous = models.get(key);
    const name = typeof label === 'string' && label.trim() ? label.trim().slice(0, 180) : undefined;
    models.set(key, { id: previous?.id ?? id, label: name ?? previous?.label ?? id });
  };
  // The picker can collapse several pinned provider models into family aliases.
  add(providerEnv.ANTHROPIC_MODEL || providerEnv.ANTHROPIC_DEFAULT_MODEL);
  for (const family of ['SONNET', 'OPUS', 'HAIKU', 'FABLE']) {
    const name = 'ANTHROPIC_DEFAULT_' + family + '_MODEL';
    add(providerEnv[name], providerEnv[name + '_NAME']);
  }
  for (const row of rows) {
    if (providerEnv.ANTHROPIC_BASE_URL && /^(sonnet|opus|haiku|fable)(\[1m\])?$/i.test(row?.value)) {
      const family = row.value.split('[')[0].toUpperCase();
      if (!providerEnv['ANTHROPIC_DEFAULT_' + family + '_MODEL']) continue;
    }
    add(row?.value, row?.displayName);
  }
  return { models: [...models.values()] };
}

function cliError(provider, detail = '') {
  if (provider === 'antigravity' && /location is not supported|unsupported (?:country|region)/i.test(detail)) {
    return new AppError('Antigravity 不支持当前服务地区。', 424, 'antigravity_region');
  }
  if (/429|quota|rate.?limit|resource.exhausted/i.test(detail)) {
    return new AppError('模型连接达到用量或速率限制。', 429, 'model_limit');
  }
  if (/401|403|authenticat|log.?in|sign.?in|api.?key|unauthorized|permission.denied/i.test(detail)) {
    return new AppError('CLI 认证失败或无权使用该模型。', 424, 'cli_auth');
  }
  if (/unknown model|model.not.found|invalid model/i.test(detail)) {
    return new AppError('CLI 无法使用所选模型。', 422, 'cli_model');
  }
  return new AppError(commands[provider].label + ' 没有完成文本生成。', 502, 'cli_response');
}

export function cliModels(spawnProcess = spawn) {
  async function run(provider, directory, args, { signal, input = '', env = process.env, onLine }) {
    signal.throwIfAborted();
    const { binary, override, label } = commands[provider];
    const executable = process.env[override] || binary + (process.platform === 'win32' ? '.exe' : '');
    const child = spawnProcess(executable, args, { cwd: directory, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let diagnostic = '';
    let launchFailure;
    let bytes = 0;
    child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-6000); });
    child.on('error', error => { launchFailure = error; });
    const exited = new Promise(resolve => child.once('close', resolve));
    const abort = () => child.kill();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    child.stdin.on('error', () => { /* An early exit is reported by its status. */ });
    child.stdin.end(input);
    try {
      for await (const line of lines) {
        signal.throwIfAborted();
        bytes += Buffer.byteLength(line) + 1;
        if (bytes > 4_000_000) throw cliError(provider);
        onLine(line);
      }
      const code = await exited;
      signal.throwIfAborted();
      if (launchFailure?.code === 'ENOENT') throw new AppError('未找到本机 ' + label + '。', 424, 'cli_missing');
      if (launchFailure || code !== 0) throw cliError(provider, diagnostic);
    } finally {
      signal.removeEventListener('abort', abort);
      lines.close();
      child.kill();
      await exited;
    }
  }

  async function workspace(operation) {
    const directory = await mkdtemp(join(tmpdir(), 'papermaster-cli-'));
    try { return await operation(directory); }
    finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
  }

  async function catalog(signal = AbortSignal.timeout(25_000)) {
    return workspace(async directory => {
      const models = new Map();
      await run('antigravity', directory, ['models'], { signal, onLine(line) {
        const [id, ...label] = line.trim().split(/\t+| {2,}/);
        if (modelId.test(id) && label.join('').trim()) models.set(id, { id, label: label.join(' ').trim() });
      } });
      return { models: [...models.values()] };
    });
  }

  async function claudeCatalog(signal) {
    const providerEnv = await localClaudeProvider();
    return workspace(async directory => {
      const env = claudeEnvironment(directory, { ...providerEnv, CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1' });
      const args = [...claudeArgs, '--input-format', 'stream-json'];
      const request = { type: 'control_request', request_id: 'papermaster-models', request: { subtype: 'initialize' } };
      let rows;
      await run('claude-code', directory, args, { signal, env, input: JSON.stringify(request) + '\n', onLine(line) {
        if (!line.trim()) return;
        let data;
        try { data = JSON.parse(line); } catch { return; }
        if (data.type === 'control_response' && data.response?.request_id === request.request_id) {
          if (data.response.subtype !== 'success') throw cliError('claude-code', String(data.response.error ?? ''));
          rows = data.response.response?.models;
        }
      } });
      if (!Array.isArray(rows)) throw new AppError('Claude Code 没有返回模型列表。', 502, 'claude_catalog');
      return claudeCatalogModels(rows, providerEnv);
    });
  }

  async function generate(provider, { model, prompt, signal, onDelta, key, useLocalClaude }) {
    return workspace(async directory => {
      const claude = provider === 'claude-code';
      const args = claude ? [...claudeArgs, '--include-partial-messages']
        : ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands',
          '--print-timeout', '230s', '--model', cliModelId(model)];
      let input = prompt;
      let env = process.env;
      if (claude) {
        const selectedModel = cliModelId(model, { claude: true, allowDefault: useLocalClaude });
        if (selectedModel) args.push('--model', selectedModel);
        const providerEnv = useLocalClaude ? await localClaudeProvider() : { ANTHROPIC_API_KEY: key };
        env = claudeEnvironment(directory, providerEnv);
      } else {
        env = { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
        const settings = join(directory, 'reading-settings.json');
        await writeFile(settings, JSON.stringify({ agentMode: '', toolPermission: 'strict', allowNonWorkspaceAccess: false,
          useG1Credits: false, permissions: { deny: ['command(*)', 'read_file(*)', 'write_file(*)',
            'read_url(*)', 'execute_url(*)', 'mcp(*)'] } }));
        args.push('--settings', settings);
        input = JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n';
      }

      let text = '';
      let final;
      let ready = false;
      let actualModel = model;
      await run(provider, directory, args, { signal, input, env, onLine(line) {
        if (!line.trim() || final !== undefined) return;
        let message;
        try { message = JSON.parse(line); } catch { throw cliError(provider); }
        let delta;
        if (claude) {
          if (message.type === 'system' && message.subtype === 'init') {
            if (message.tools?.length || message.mcp_servers?.length) throw new AppError('Claude Code 未禁用工具。', 502, 'cli_permissions');
            actualModel = message.model || model;
            ready = true;
          }
          if (message.type === 'stream_event' && !message.parent_tool_use_id && message.event?.delta?.type === 'text_delta') {
            delta = message.event.delta.text;
          }
          if (message.type === 'result') {
            if (message.is_error || message.subtype !== 'success') throw cliError(provider, String(message.result ?? ''));
            final = message.result ?? '';
          }
        } else {
          if (message.event === 'init') {
            if (message.init?.permission_mode !== 'strict') throw new AppError('Antigravity 未启用严格工具权限。', 502, 'cli_permissions');
            ready = true;
          }
          if (message.event === 'step_update' && message.step_update?.step_type === 'agent_response') delta = message.step_update.text_delta;
          if (message.event === 'result') {
            if (message.result?.status !== 'SUCCESS') throw cliError(provider, String(message.result?.error ?? ''));
            final = message.result.response ?? '';
          }
        }
        if (ready && typeof delta === 'string' && delta) { text += delta; onDelta?.(delta); }
      } });
      if (!ready || typeof final !== 'string' || !(final || text).trim()) throw cliError(provider);
      if (final.startsWith(text) && final.length > text.length) onDelta?.(final.slice(text.length));
      return { text: final || text, model: actualModel };
    });
  }

  return { catalog, claudeCatalog, generate };
}
