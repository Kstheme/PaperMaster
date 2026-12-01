import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelServices } from '../server/providers.js';

test('JSON chapters use native compatible output with a fallback for endpoints rejecting the option', async () => {
  const connection = { provider: 'compatible', model: 'fixture', credential: 'vault', base: 'http://localhost/v1' };
  const payloads = [];
  const services = modelServices(null, { get: async () => 'unused' }, async (_url, init) => {
    const body = JSON.parse(init.body);
    payloads.push(body);
    if (payloads.length === 1) return Response.json({ error: { message: 'Unsupported parameter', type: 'invalid_request_error' } }, { status: 400 });
    return new Response('data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n');
  });
  const deltas = [];
  const options = { jsonObject: true, onDelta: delta => deltas.push(delta) };
  assert.equal((await services.generate(connection, 'Return JSON', options)).text, '{}');
  assert.deepEqual(deltas, ['{}']);
  assert.deepEqual(payloads[0].response_format, { type: 'json_object' });
  const { response_format, ...plain } = payloads[0];
  assert.deepEqual(payloads[1], plain);
  assert.equal((await services.generate(connection, 'Return JSON', options)).text, '{}');
  assert.deepEqual(payloads[2], payloads[0]);
});

test('a compatible 422 naming the JSON option retries the ordinary request', async () => {
  const connection = { provider: 'compatible', model: 'fixture', credential: 'vault', base: 'http://localhost/v1' };
  let calls = 0;
  const services = modelServices(null, { get: async () => 'unused' }, async (_url, init) => {
    calls++;
    if (JSON.parse(init.body).response_format) {
      return Response.json({ detail: [{ loc: ['body', 'response_format'], type: 'extra_forbidden' }] }, { status: 422 });
    }
    return new Response('data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n');
  });
  assert.equal((await services.generate(connection, 'Return JSON', { jsonObject: true })).text, '{}');
  assert.equal(calls, 2);
});

test('compatible JSON fallback preserves genuine model errors and cancellation', async () => {
  const connection = { provider: 'compatible', model: 'fixture', credential: 'vault', base: 'http://localhost/v1' };
  const controller = new AbortController();
  for (const [status, message, code] of [[400, 'Model does not exist', 'model_response'],
    [400, 'Unsupported parameter: model', 'model_response'], [429, 'Unsupported parameter', 'model_limit'],
    [422, 'Unsupported parameter', null]]) {
    let calls = 0;
    const services = modelServices(null, { get: async () => 'unused' }, async () => {
      calls++;
      if (!code) controller.abort();
      return new Response(message, { status });
    });
    await assert.rejects(services.generate(connection, 'Return JSON', { jsonObject: true, signal: controller.signal }),
      code ? { code } : { name: 'AbortError' });
    assert.equal(calls, 1);
  }
});
