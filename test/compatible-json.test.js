import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelServices } from '../server/providers.js';

test('JSON chapters use native compatible output with a fallback for endpoints rejecting the option', async () => {
  const connection = { provider: 'compatible', model: 'fixture', credential: 'vault', base: 'http://localhost/v1' };
  const payloads = [];
  const services = modelServices(null, { get: async () => 'unused' }, async (_url, init) => {
    const body = JSON.parse(init.body);
    payloads.push(body);
    if (payloads.length === 1) return new Response('unsupported response_format', { status: 400 });
    return new Response('data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n');
  });
  const options = { jsonObject: true };
  assert.equal((await services.generate(connection, 'Return JSON', options)).text, '{}');
  assert.deepEqual(payloads[0].response_format, { type: 'json_object' });
  const { response_format, ...plain } = payloads[0];
  assert.deepEqual(payloads[1], plain);
  assert.equal((await services.generate(connection, 'Return JSON', options)).text, '{}');
  assert.deepEqual(payloads[2], payloads[0]);
});
