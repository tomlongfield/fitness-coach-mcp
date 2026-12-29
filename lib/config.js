import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing required env var: ${name} (copy .env.example to .env and fill it in)`);
    process.exit(1);
  }
  return v;
}

const publicUrl = new URL(required('PUBLIC_URL'));

// Our own date code resolves "today" through config.timezone explicitly
// (lib/date-utils.js), but the openGym logic vendored under lib/vendor/opengym/
// is written for a browser and reads plain local Date getters — todayISO(),
// getDay(), new Date(y, m, d). Pinning the process zone to the same value
// keeps both sides agreeing on what "today" and "this weekday" are. Set here
// because config.js is imported before any of those modules run.
process.env.TZ = process.env.TIMEZONE || 'UTC';

export const config = {
  port: Number(process.env.PORT || 8787),
  // Loopback by default: the reverse proxy on the same machine is the only
  // way in, so nginx's allowlist can't be gone around by reaching the port
  // directly. Set HOST (e.g. 0.0.0.0) when the proxy runs elsewhere, such as
  // in a container, and TRUST_PROXY to match.
  host: process.env.HOST || '127.0.0.1',
  // Which proxy's X-Forwarded-For to believe for req.ip, which the login
  // lockout counts by. Any value Express's "trust proxy" takes.
  trustProxy: process.env.TRUST_PROXY || 'loopback',
  openGymBaseUrl: required('OPENGYM_BASE_URL').replace(/\/+$/, ''),
  openGymToken: required('OPENGYM_BEARER_TOKEN'),
  // Where this server keeps its own small state files (lib/store.js): OAuth
  // client registrations and a renewed openGym token. Defaults to ./data in
  // the install directory, which the service user already owns.
  dataDir: path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')),
  sparkyFitnessBaseUrl: required('SPARKYFITNESS_BASE_URL').replace(/\/+$/, ''),
  sparkyFitnessApiKey: required('SPARKYFITNESS_API_KEY'),
  mcpPassword: required('MCP_PASSWORD'),
  tokenSecret: required('TOKEN_SECRET'),
  // IANA zone used to resolve "today"/"N days ago" (see lib/date-utils.js).
  // Defaults to UTC rather than the host machine's TZ so behavior doesn't
  // depend on how the deployment environment happens to be configured.
  timezone: process.env.TIMEZONE || 'UTC',
  // Opt-in: server.js registers the one tool that writes (set_day_plan,
  // lib/tools/schedule-write.js). Off unless exactly "true". In-process
  // callers of buildServer() never get it, whatever this says.
  enableWriteTools: process.env.ENABLE_WRITE_TOOLS === 'true',
  // Origin (scheme + host) — where OAuth metadata and endpoints are served.
  issuer: publicUrl.origin,
  // Path the MCP endpoint itself lives at, e.g. "/mcp".
  mcpPath: publicUrl.pathname,
  // Full MCP URL, must match exactly what's typed into Claude's connector form.
  mcpUrl: publicUrl.toString(),
};

// Redirect URIs Claude's hosted surfaces and Claude Code use. Anything else
// is refused at registration time — this is a personal single-user server,
// there's no reason to accept an arbitrary redirect target.
export const ALLOWED_REDIRECT_URIS = [
  'https://claude.ai/api/mcp/auth_callback',
];
// Loopback callback paths accepted on top of ALLOWED_REDIRECT_URIS, per
// client: Claude Code (RFC 8252 loopback) uses /callback, MCP Inspector
// uses /oauth/callback, and DeepSeek Harness uses
// /mcp/oauth/callback/<sha256 of its credential key>.
const ALLOWED_LOOPBACK_PATHS = ['/callback', '/oauth/callback'];
const DSH_LOOPBACK_PATH = /^\/mcp\/oauth\/callback\/[0-9a-f]{64}$/;
export function isAllowedRedirect(uri) {
  if (ALLOWED_REDIRECT_URIS.includes(uri)) return true;
  try {
    const u = new URL(uri);
    const isLoopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return isLoopback && (ALLOWED_LOOPBACK_PATHS.includes(u.pathname) || DSH_LOOPBACK_PATH.test(u.pathname));
  } catch {
    return false;
  }
}
