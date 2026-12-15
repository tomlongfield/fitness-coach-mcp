// Test harness: a fake openGym and SparkyFitness on one local port, and the
// real tools behind an in-memory MCP client. Nothing here reaches a real
// server; local plugins (lib/tools/local) are left out.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const hash = (c) => c.repeat(64);
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
export const photo = (h, at) => ({ kind: 'image', hash: h, mime: 'image/jpeg', size: JPEG.length, width: 1, height: 1, at });

// A small account in openGym 1.4.2's shapes, dated from today so the
// windows the tools default to always cover it.
export function fixtureState() {
  const today = new Date().toISOString().slice(0, 10);
  const t0 = Date.now() - 3600e3;
  return {
    unit: 'kg',
    startFrom: 'last',                                // "Planned sessions start from: Your last session"
    routines: [{
      id: 'r1', name: 'Upper A', emoji: 'figureStrength',
      ex: [
        { id: '0577', sets: 3, mode: 'reps', reps: 12, weight: 30, _ts: 1, subs: ['0596', '0577', '0596', '0294', 'nope-unknown'] },
        { id: '0334', sets: 3, mode: 'reps', reps: 20, weight: 4 },
        { id: '0276', sets: 2, mode: 'reps', reps: 10, weight: 0, side: true },
      ],
    }, {
      id: 'r2', name: 'Upper B',
      ex: [{ id: '0577', sets: 3, mode: 'reps', reps: 10, weight: 25, prog: 'off' }],
    }],
    workouts: [{
      id: 'watch-ABC', d: today, name: 'Upper A', routineId: 'r1', start: t0, end: t0 + 1800e3,
      hr: { avg: 112.4, max: 141, src: 'ah', n: 412 },             // read back from Apple Health (1.4.3)
      media: [photo(hash('a'), t0 + 60e3)],
      entries: [
        { id: '0577', sets: [
          { w: 30, r: 12, done: true, hr: { avg: 118, max: 131 }, restHr: { avg: 102, max: 120 } },
          { w: 30, r: 12, done: true },                                 // ticked on the phone
          { w: 30, r: 11, done: true, hr: { avg: 140, max: 120 } },     // max below avg: not a reading
        ] },
        { id: '0276', sets: [
          { w: 0, r: 10, done: true, hr: { avg: 96, max: 104 }, sides: { L: { w: 0, r: 5, done: true }, R: { w: 0, r: 5, done: true } } },
        ] },
      ],
    }],
    dayPhotos: {
      [hash('b')]: { d: '2026-10-20', m: photo(hash('b'), t0 + 120e3), _ts: 1 },  // the newest photo
      [hash('c')]: { _ts: 2 },                                                    // removed
      [hash('d')]: { d: '2026-10-19', m: photo(hash('e'), t0), _ts: 3 },         // filed under the wrong key
    },
  };
}

// Today's Apple Health workouts as SparkyFitness returns them: a strength
// session from Apple's Workout app, and openGym's own copy of the logged
// workout, which openGym wrote to Apple Health with no energy or heart rate
// before 1.4.5.
function fixtureExerciseEntries() {
  const today = new Date().toISOString().slice(0, 10);
  const entry = (id, minutes, kcal, bundle, hr) => ({
    id, entry_date: today, name: 'Traditional Strength Training', duration_minutes: minutes, calories_burned: kcal,
    ...(hr ? { avg_heart_rate: hr } : {}),
    exercise_snapshot: { category: 'Strength' },
    activity_details: [{ detail_data: { sourceBundleId: bundle } }],
  });
  return [entry('apple', 25, 200, 'com.apple.health.1234', 118), entry('copy', 30, 0, 'ch.opengym.app')];
}

// Starts the fake upstream, points the server's config at it, and returns
// an MCP client connected to a fresh buildServer(). `hits` counts requests
// per path, for checking what the server actually asked for. `failNext`
// maps a path to how many of its next requests answer 500, as SparkyFitness
// does when its database pool is exhausted. `sparky` slows SparkyFitness's
// answers (delayMs), records the most requests it had open at once (peak),
// and holds the heart-rate zones of the Watch session (zones). `routes`
// answers chosen paths with a test's own body: a key ending in "/" matches
// every path under it, a function is called with the request URL, and null
// answers 404 (an endpoint this SparkyFitness version doesn't have).
// `puts` collects every PUT /api/data body; a PUT replaces the served state
// and moves `rev` on, unless `conflictNext.n` is above 0, when it answers 409
// with the current state and rev (openGym's stale-write answer). A
// `conflictNext.state`/`.rev` set as well stands for another device's write:
// it becomes the stored state the 409 answers with. A PUT puts back the
// top-level keys it left out, as openGym does for a writer that doesn't
// stamp; `dropNextPut.n` stores the write and then drops the connection
// unanswered. `stored()` is the state as the fake openGym now holds it.
// `writeTools` is passed to buildServer().
export async function startHarness({ state = fixtureState(), routes = {}, writeTools = false } = {}) {
  const hits = new Map();
  const failNext = new Map();
  const sparky = { delayMs: 0, open: 0, peak: 0, zones: [] };
  const puts = [];
  const conflictNext = { n: 0 };
  const dropNextPut = { n: 0 };
  let rev = 1;
  const upstream = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    hits.set(pathname, (hits.get(pathname) || 0) + 1);
    if (pathname.startsWith('/sparky/')) {
      sparky.peak = Math.max(sparky.peak, ++sparky.open);
      res.on('finish', () => sparky.open--);
      if (sparky.delayMs) await new Promise((resolve) => setTimeout(resolve, sparky.delayMs));
    }
    if (failNext.get(pathname) > 0) {
      failNext.set(pathname, failNext.get(pathname) - 1);
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end('{"error":"timeout exceeded when trying to connect"}');
    }
    const json = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const route = pathname in routes ? pathname : Object.keys(routes).find((k) => k.endsWith('/') && pathname.startsWith(k));
    if (route !== undefined) {
      const body = routes[route];
      if (body === null) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"Not found"}'); }
      return json(typeof body === 'function' ? body(new URL(req.url, 'http://x')) : body);
    }
    if (pathname === '/api/data' && req.method === 'PUT') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      puts.push(body);
      if (conflictNext.n > 0) {
        conflictNext.n--;
        if (conflictNext.state) state = conflictNext.state;
        if (conflictNext.rev) rev = conflictNext.rev;
        res.writeHead(409, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'conflict', rev, state }));
      }
      // openGym's keepUnknown (api/sync-stamps.js): for a writer that sends
      // no `stamped`, a top-level key it left out is put back from the
      // stored copy, since it can't have removed what it never knew.
      if (body.stamped !== true) for (const k of Object.keys(state)) if (!(k in body.state)) body.state[k] = state[k];
      state = body.state;
      rev++;
      if (dropNextPut.n > 0) { dropNextPut.n--; return res.socket.destroy(); }
      return json({ ok: true, ts: null, rev });
    }
    if (pathname === '/api/data') return json({ state, rev });
    if (pathname === '/api/me') return json({});
    if (pathname.startsWith('/api/media/')) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(JPEG); }
    if (pathname === '/sparky/exercise-entries/by-date') {
      const date = new URL(req.url, 'http://x').searchParams.get('selectedDate');
      return json(date === new Date().toISOString().slice(0, 10) ? fixtureExerciseEntries() : []);
    }
    if (pathname === '/sparky/generic-health/workout-hr-zones/apple') return json({ data: sparky.zones });
    // A day with nothing logged: SparkyFitness reports water as 0, not absent.
    if (pathname === '/sparky/daily-summary') return json({ foodEntries: [], waterIntake: 0, goals: {} });
    if (pathname.startsWith('/sparky/')) return json([]);
    res.writeHead(404).end();
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${upstream.address().port}`;

  Object.assign(process.env, {
    PUBLIC_URL: 'http://localhost:9/mcp',
    OPENGYM_BASE_URL: base,
    OPENGYM_BEARER_TOKEN: 'u:9999999999999:1.x',
    SPARKYFITNESS_BASE_URL: `${base}/sparky`,
    SPARKYFITNESS_API_KEY: 'k',
    MCP_PASSWORD: 'p',
    TOKEN_SECRET: 's',
    TIMEZONE: 'UTC',
    DATA_DIR: path.join(os.tmpdir(), `fitness-coach-test-${process.pid}`),
    SKIP_LOCAL_TOOLS: '1',
  });

  const { buildServer } = await import('../lib/tools.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildServer({ writeTools }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);

  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const callJson = async (name, args = {}) => {
    const r = await call(name, args);
    if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
    return JSON.parse(r.content[0].text);
  };
  const close = async () => {
    await client.close();
    await new Promise((resolve) => upstream.close(resolve));
  };
  // Serves `next` as openGym's stored state from now on, at `nextRev`.
  const setState = (next, nextRev = 1) => { state = next; rev = nextRev; };
  const stored = () => state;
  return { client, call, callJson, hits, failNext, sparky, puts, conflictNext, dropNextPut, setState, stored, close };
}
