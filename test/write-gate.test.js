// Write tools stay off unless ENABLE_WRITE_TOOLS=true: the public template
// is read-only by default, and fatviz's in-process server never writes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness } from './helpers.js';

delete process.env.ENABLE_WRITE_TOOLS;

let h;
before(async () => { h = await startHarness(); });
after(async () => { await h.close(); });

test('set_day_plan is not offered without ENABLE_WRITE_TOOLS', async () => {
  const { tools } = await h.client.listTools();
  assert.ok(!tools.some((t) => t.name === 'set_day_plan'));
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
});
