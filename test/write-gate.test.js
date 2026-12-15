// Write tools are only for the server itself (server.js passes
// ENABLE_WRITE_TOOLS through): buildServer() with no options is read-only
// whatever the environment says, because fatviz imports it in-process and
// its service loads the connector's own .env.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness } from './helpers.js';

process.env.ENABLE_WRITE_TOOLS = 'true';

let h;
before(async () => { h = await startHarness(); });
after(async () => { await h.close(); });

test('buildServer() leaves set_day_plan out even with ENABLE_WRITE_TOOLS set', async () => {
  const { tools } = await h.client.listTools();
  assert.ok(!tools.some((t) => t.name === 'set_day_plan'));
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
});

test('without the write tool the instructions say nothing about it', () => {
  assert.doesNotMatch(h.client.getInstructions(), /set_day_plan/);
});
