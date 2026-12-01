import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cliModels } from '../server/cli-models.js';
import { createApp } from '../server/http.js';

function runFixture(script, options, args = []) {
  return spawn(process.execPath, ['--input-type=module', '--eval', script, '--', ...args], options);
}

test('model connection routes save, check and switch both headless CLI providers', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-cli-test-'));
  const credentials = new Map();
  let blockedRegion = false;
  const app = await createApp({
    directory, vault: { set: (id, key) => credentials.set(id, key), get: id => credentials.get(id) },
    cliSpawn(_binary, args, options) {
      if (args[0] === 'models') {
        return runFixture("console.log('Available models:\\ngemini-one\\tGemini One\\ngemini-two\\tGemini Two')", options);
      }
      assert.match(options.cwd, /papermaster-cli-/);
      assert.equal(options.windowsHide, true);
      assert.ok(!args.includes('fixture-key') && !args.includes('Reply with exactly: OK'));
      if (args.includes('--bare')) {
        assert.equal(options.env.ANTHROPIC_API_KEY, 'fixture-key');
        assert.equal(options.env.CLAUDE_CONFIG_DIR, options.cwd);
        assert.equal(options.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
        assert.ok(args.includes('--bare') && args.includes('--no-session-persistence'));
        assert.equal(args[args.indexOf('--tools') + 1], '');
        return runFixture(`
          let input = '';
          for await (const chunk of process.stdin) input += chunk;
          if (input !== 'Reply with exactly: OK') process.exit(1);
          console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-sonnet-fixture', tools: [], mcp_servers: [] }));
          console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'OK' }));
        `, options);
      }
      return runFixture(`
        let input = '';
        for await (const chunk of process.stdin) input += chunk;
        if (JSON.parse(input).message.content !== 'Reply with exactly: OK') process.exit(1);
        const { readFile } = await import('node:fs/promises');
        const settings = JSON.parse(await readFile(process.argv[1], 'utf8'));
        if (settings.toolPermission !== 'strict' || !settings.permissions.deny.includes('command(*)')) process.exit(1);
        console.log(JSON.stringify({ event: 'init', init: { permission_mode: 'strict' } }));
        console.log(JSON.stringify({ event: 'result', result: ${JSON.stringify(blockedRegion
          ? { status: 'ERROR', error: 'User location is not supported for the API use.' }
          : { status: 'SUCCESS', response: 'OK' })} }));
      `, options, [args[args.indexOf('--settings') + 1]]);
    },
  });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });

  const { token } = await (await fetch(app.url + '/api/session')).json();
  async function call(path, method = 'GET', data, expectedStatus = 200) {
    const response = await fetch(app.url + '/api/' + path, { method,
      headers: { 'X-PaperMaster-Session': token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const body = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(body));
    return body;
  }
  const { providers } = await call('library');
  assert.equal(providers['claude-code'].env, 'ANTHROPIC_API_KEY');
  assert.equal(providers.antigravity.label, 'Antigravity CLI');
  const catalog = await call('connections/antigravity/models');
  assert.deepEqual(catalog.models, [{ id: 'gemini-one', label: 'Gemini One' }, { id: 'gemini-two', label: 'Gemini Two' }]);
  const claude = await call('connections', 'POST', { provider: 'claude-code', model: 'sonnet', key: 'fixture-key' }, 201);
  assert.equal(claude.credential, 'vault');
  assert.ok(!JSON.stringify(claude).includes('fixture-key'));
  const agy = await call('connections', 'POST', { provider: 'antigravity', model: 'gemini-one' }, 201);
  assert.equal(agy.credential, undefined);
  assert.deepEqual(await call(`connections/${claude.id}/check`, 'POST'), { mode: 'claude-code', model: 'claude-sonnet-fixture' });
  const updated = await call(`connections/${agy.id}`, 'PATCH', { model: 'gemini-two' });
  assert.equal(updated.model, 'gemini-two');
  assert.deepEqual(await call(`connections/${agy.id}/check`, 'POST'), { mode: 'antigravity', model: 'gemini-two' });
  assert.equal((await call(`connections/${agy.id}`, 'PATCH', { model: 'unknown' }, 422)).code, 'cli_model');
  blockedRegion = true;
  assert.equal((await call(`connections/${agy.id}/check`, 'POST', undefined, 424)).code, 'antigravity_region');
});

test('CLI responses stream only text and cancellation cleans up the child and its workspace', async () => {
  const controller = new AbortController();
  let child;
  let workspace;
  const cli = cliModels((_binary, _args, options) => {
    workspace = options.cwd;
    child = runFixture(`
      console.log(JSON.stringify({ event: 'init', init: { permission_mode: 'strict' } }));
      console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'thinking', text_delta: 'private' } }));
      console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'answer' } }));
      setInterval(() => {}, 1000);
    `, options);
    return child;
  });
  const deltas = [];
  await assert.rejects(cli.generate('antigravity', { model: 'gemini-one', prompt: 'Explain the paper', signal: controller.signal,
    onDelta(value) { deltas.push(value); controller.abort(); } }), { name: 'AbortError' });
  assert.deepEqual(deltas, ['answer']);
  assert.ok(child.exitCode !== null || child.signalCode !== null);
  await assert.rejects(readFile(join(workspace, 'reading-settings.json')), { code: 'ENOENT' });
});

test('local Claude connections follow provider switches and keep hooks and credentials out of saved records', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-claude-test-'));
  const previousProfile = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = directory;
  const settings = join(directory, 'settings.json');
  let selected = 'first';
  let requestedModel;
  const app = await createApp({
    directory: join(directory, 'library'),
    vault: { set() { assert.fail('The local provider should not save a key'); } },
    cliSpawn(_binary, args, options) {
      assert.notEqual(options.env.CLAUDE_CONFIG_DIR, directory);
      assert.ok(args.includes('--bare'));
      assert.equal(options.env.ANTHROPIC_BASE_URL, 'https://' + selected + '.invalid');
      assert.equal(options.env.ANTHROPIC_AUTH_TOKEN, selected + '-fixture-token');
      assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
      assert.equal(options.env.ANTHROPIC_MODEL, selected + '[1m]');
      assert.notEqual(options.env.CLAUDE_CODE_OAUTH_TOKEN, 'never-forward-this');
      assert.notEqual(options.env.PAPERMASTER_TEST_HOOK, 'never-forward-this');
      if (args.includes('--input-format')) {
        assert.equal(options.env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY, '1');
        return runFixture(`
          let input = '';
          for await (const chunk of process.stdin) input += chunk;
          const request = JSON.parse(input);
          if (request.type !== 'control_request' || request.request?.subtype !== 'initialize') process.exit(1);
          const models = [
            { value: 'default' }, { value: 'fable' }, { value: 'sonnet', displayName: 'Sonnet alias' },
            { value: 'gateway/discovered', displayName: 'Discovered Model' },
            { value: ${JSON.stringify(selected + '[1M]')} },
          ];
          console.log(JSON.stringify({ type: 'control_response', response: { request_id: request.request_id,
            subtype: 'success', response: { models, account: { key: 'private-fixture-value' } } } }));
        `, options);
      }
      assert.equal(args.includes('--model') ? args.at(-1) : undefined, requestedModel);
      return runFixture(`
        console.log(JSON.stringify({ type: 'system', subtype: 'init', model: ${JSON.stringify(requestedModel ?? selected + '[1m]')}, tools: [] }));
        console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'OK' }));
      `, options);
    },
  });
  t.after(async () => {
    if (previousProfile === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousProfile;
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { token } = await (await fetch(app.url + '/api/session')).json();
  async function call(path, method, data, status = 200) {
    const response = await fetch(app.url + '/api/connections' + path, { method,
      headers: { 'X-PaperMaster-Session': token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  async function switchProvider() {
    await writeFile(settings, JSON.stringify({
      model: selected + '[1m]',
      env: { ANTHROPIC_BASE_URL: 'https://' + selected + '.invalid', ANTHROPIC_AUTH_TOKEN: selected + '-fixture-token',
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'gateway/' + selected, ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: 'Pinned Model',
        PAPERMASTER_TEST_HOOK: 'never-forward-this', CLAUDE_CODE_OAUTH_TOKEN: 'never-forward-this' },
    }));
  }
  await switchProvider();
  const connection = await call('', 'POST', { provider: 'claude-code', credentialSource: 'local', model: '' }, 201);
  assert.equal(connection.credential, 'local');
  assert.equal(connection.model, '');
  assert.ok(!JSON.stringify(connection).includes('fixture-token'));
  const path = '/' + connection.id;
  assert.equal((await call(path + '/check', 'POST')).model, 'first[1m]');
  assert.deepEqual(await call('/claude-code/models', 'GET'), { models: [
    { id: 'first[1m]', label: 'first[1m]' }, { id: 'gateway/first', label: 'Pinned Model' },
    { id: 'sonnet', label: 'Sonnet alias' }, { id: 'gateway/discovered', label: 'Discovered Model' },
  ] });
  selected = 'second';
  await switchProvider();
  assert.equal((await call(path + '/check', 'POST')).model, 'second[1m]');
  const { models } = await call('/claude-code/models?refresh', 'GET');
  assert.ok(models.some(model => model.id === 'gateway/second') && !models.some(model => model.id === 'gateway/first'));
  requestedModel = 'fixed-model[1m]';
  await call(path, 'PATCH', { model: requestedModel });
  assert.equal((await call(path + '/check', 'POST')).model, requestedModel);
  await writeFile(settings, '{ invalid');
  assert.equal((await call(path + '/check', 'POST', undefined, 424)).code, 'cli_config');
});
