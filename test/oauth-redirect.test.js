import test from 'node:test';
import assert from 'node:assert/strict';

// config.js validates the deployment environment at import time and is also
// imported by every tool test. Keep this focused on the pure redirect rule.
process.env.PUBLIC_URL ??= 'https://gym.example.test/mcp';
process.env.OPENGYM_BASE_URL ??= 'https://gym.example.test';
process.env.OPENGYM_BEARER_TOKEN ??= 'test-token';
process.env.SPARKYFITNESS_BASE_URL ??= 'https://sparky.example.test/api';
process.env.SPARKYFITNESS_API_KEY ??= 'test-key';
process.env.MCP_PASSWORD ??= 'test-password';
process.env.TOKEN_SECRET ??= 'test-secret';
const { isAllowedRedirect } = await import('../lib/config.js');

const DSH_HASH = 'a'.repeat(64);

test('accepts the existing hosted and loopback OAuth callbacks', () => {
  assert.equal(isAllowedRedirect('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(isAllowedRedirect('http://127.0.0.1:43123/callback'), true);
  assert.equal(isAllowedRedirect('http://localhost:6274/oauth/callback'), true);
});

test('accepts DeepSeek Harness loopback callbacks with a sha256 credential-key suffix', () => {
  assert.equal(isAllowedRedirect(`http://127.0.0.1:3080/mcp/oauth/callback/${DSH_HASH}`), true);
  assert.equal(isAllowedRedirect(`http://localhost:3080/mcp/oauth/callback/${DSH_HASH}`), true);
});

test('refuses malformed or arbitrary DeepSeek Harness callback paths', () => {
  assert.equal(isAllowedRedirect('http://127.0.0.1:3080/mcp/oauth/callback/'), false);
  assert.equal(isAllowedRedirect('http://127.0.0.1:3080/mcp/oauth/callback/abc123'), false);
  assert.equal(isAllowedRedirect(`http://127.0.0.1:3080/mcp/oauth/callback/${'A'.repeat(64)}`), false);
  assert.equal(isAllowedRedirect(`http://127.0.0.1:3080/mcp/oauth/callback/${DSH_HASH}/extra`), false);
  assert.equal(isAllowedRedirect(`http://127.0.0.1:3080/other/${DSH_HASH}`), false);
});

test('refuses the DeepSeek Harness callback path on a non-loopback host', () => {
  assert.equal(isAllowedRedirect(`https://example.com/mcp/oauth/callback/${DSH_HASH}`), false);
});
