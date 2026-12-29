# Fitness coach MCP server

A small bridge between a self-hosted fitness stack and Claude, read-only
unless you turn on its one write tool (see "Optional: write access").
Exposes seventeen tools over the Model Context Protocol, so Claude can pull live
training and nutrition data instead of you pasting it in:

- `get_recent_workouts`, `get_exercise_history`, `get_current_routines`,
  `get_weekly_schedule` — from [openGym](https://github.com/DuarteSantos8/openGym).
  `get_recent_workouts` includes each workout's own `id` (for
  cross-referencing `get_activity_sessions`' `matchedWorkoutId` and
  `get_exercise_history`'s `workoutId`) and real `startTime`/`endTime` clock
  times (not just the date), so it can be compared against
  `get_activity_sessions` below, plus reconstructed PR detail (type —
  weight/reps/volume/first — and the previous value each beat; openGym
  itself only exposes a bare pass/fail flag with no detail) and
  `watchStrengthDurationMin` where a same-day watch session exists.
  `get_exercise_history` tracks a single exercise's progression (top set,
  estimated 1RM, volume) across sessions without hauling every exercise in
  every workout to get it — `estimated1RM` is a derived Epley-formula index
  for tracking direction, not a measurement; trust the trend, not the
  absolute number.
- `get_weekly_schedule`, `preview_next_session`, `get_muscle_volume`,
  `get_muscle_recovery`, `get_structural_balance` — openGym's own answers, computed with openGym's
  own code: a copy of the relevant part of its frontend logic
  (`frontend/src/lib/`) is kept under `lib/vendor/opengym/`, pinned to a
  release tag. So the schedule follows the app's rotation mode (sessions
  A, B, C… done in order on whatever days you train) and one-off day
  overrides, not just the fixed weekday plan. The preview shows the
  weight and reps the app will actually open with once its progression
  policy has had its say, not the routine's stored target. Muscle volume
  is the Stats screen's "planned vs completed" effective sets per muscle,
  muscle recovery is its fatigue/recovery map (per-muscle fatigue with a
  24 to 48-hour half-life by muscle, plus retained strength for detraining), and
  structural balance is its Poliquin/Thibaudeau/ATG lift-ratio check.
  After upgrading openGym, run `npm run update-opengym-vendor` (edit
  `VENDOR_TAG` in the script first) to re-sync it. Upstream is moving that
  code to TypeScript: the script strips the types (Node 22.13 or later to
  run it) and writes plain JavaScript, so the server itself still runs on
  Node 20.
- `get_workout_photos` — photos attached to openGym workouts, and
  progress photos filed under a day without one, returned as images,
  fetched from openGym's `/api/media/` only when called. Videos come back
  as their poster frame.
- Sets ticked on openGym's Apple Watch app (v1.4.2+) carry the heart rate
  the watch measured over the set and over the rest after it, as
  `get_recent_workouts` returns them. From openGym v1.4.3, with "Heart rate
  from your watch" switched on in the app, openGym also fills in the
  heart rate of sets without one, and of the whole workout
  (`heartRateBpm` plus `heartRateSource`), from Apple Health or Health
  Connect, for any watch. It reads only while the app is open, and only
  workouts from the last day. A routine's planned backup exercises
  show in `get_current_routines` and `preview_next_session`.
- From openGym v1.4.4, `get_recent_workouts` gives each set its own note,
  when it was ticked (`tickedAt`) and openGym's comparison with the same
  set last time (`vsLast`), and each exercise the minutes it took
  (`timeMin`). A running programme shows in `get_weekly_schedule` (which
  week, and `deload` on a deload week's days) and in
  `preview_next_session` (this week's %1RM, RPE or deload; a future
  `date` previews that week). A deload week's sessions come back as
  `excludedFromProgression`, as the app keeps them out of progression.
  `get_muscle_volume` for this week adds each main muscle's weekly target
  range from the app's settings. An exercise merged into another in the
  app reads as the one it went into everywhere.
- From openGym v1.4.5, the shoulder is three muscles (front, side and rear
  delts) and the lats are their own, apart from the upper back, in
  `get_muscle_volume`, `get_muscle_recovery` and `get_structural_balance`.
  Those three now read the log as the app's Stats do: exercises kept out
  of progression are kept out of them too, though a deload routine's work
  still counts. Runs, rides and matches the app reads from Apple Health
  (or that are logged by hand) load the recovery map (`sportThisWeek`).
  Deload weeks of your own, with no programme running, show in
  `get_weekly_schedule` (`deloadWeeks`, `deload` on their days) and in
  `preview_next_session` (`deloadWeek`: fewer sets, same weight), as do
  rows a coach or planner set for one day (`sessionTarget`). Sets logged by
  distance (`metres`, `distanceKm`), a machine's `resistanceLevel`, the
  `bands` a set was done with and cluster sets come through in
  `get_recent_workouts`.
- From openGym v1.4.6, `preview_next_session` opens each set at the heaviest
  load your gym's dumbbells or weight stack can make, at or under the planned
  weight; it uses your own warm-up ramp; and it no longer restarts double or
  steady progression when a set is added or dropped. In `get_muscle_volume`, a one-arm or
  one-leg set with one side ticked counts as half a set, and with a rotation
  and "Workouts per week" set, planned sets are scaled to a week. A
  rest-pause set's first set is now part of the work set, not a warm-up. In
  `get_weekly_schedule`, a day picked for a session the rotation already did
  stays `pinned` until that day's week trains it.
- From openGym v1.4.7, `preview_next_session` runs 5/3/1 and accumulation /
  intensification on a training max (`planned` reads "3 × 5+ · TM 100 kg",
  each set opens on its own weight, the last to failure "F"), back-off sets
  at a share of the top set, sets to failure, and a hold on each rep
  ("· hold 5 s"). A date can hold several routines: `get_weekly_schedule`
  lists them all. A set's `vsLast` counts its bands when every band has a
  resistance (a heavier band for fewer reps can be up), and a rest-pause
  set's estimated 1RM is read from its first set (60 kg × 8+4+2+1+1 is 8
  reps), so such a set now has one, and its top set's reps are those 8 too.
  `get_lift_progression_summary` lists the key lifts pinned in openGym's
  Stats first (`keyLifts`, `keyLift: true`). A session run on a training max
  carries `trainingMax` (5/3/1's week 4 is its deload, not a dip), and
  `get_exercise_history` gives each estimated 1RM its range. A routine's
  note comes through, and `preview_next_session` names the date's other
  routines in `alsoPlanned`.
- `get_weekly_schedule` also gives the earlier days of this week as they were
  planned (`earlierThisWeek`, fixed weekdays only): a session swapped or rested
  in openGym for one date stays that way once the day has passed.
- Across the openGym tools, volume and top sets count work sets only:
  warm-up sets are left out, drop-set drops are included, and unilateral
  sets logged per side are read one side at a time, the same as openGym's
  own Stats. Sessions marked "Don't count for progression" are flagged,
  and `get_lift_progression_summary` leaves them out.
- `get_sleep_trend` gives each night's stages (deep, REM, light, awake)
  and overnight HRV where the source sends it;
  `get_sleep_rollup` averages every sleep figure over the last 7, 28 and 84
  nights, with the differences between windows, and passes through
  SparkyFitness's sleep need, sleep debt and chronotype (run
  **Reports → Sleep → Sleep Science → Recalculate** in SparkyFitness once,
  or the need stays at its 8.25 h default).
- `get_nutrition_day`, `get_nutrition_trend`, `get_bodyweight_trend`,
  `get_sleep_trend`, `get_sleep_rollup`, `get_vitals_trend`, `get_activity_sessions` — from
  [SparkyFitness](https://github.com/CodeWithCJ/SparkyFitness) (treated as
  the authoritative source for body measurements here — openGym does log a
  bodyweight figure per workout too, but it's manually re-typed rather than
  synced from a scale, so SparkyFitness's Apple Health/smart-scale sync is
  preferred instead). `get_nutrition_trend` gives per-day calorie/macro/water
  totals across a window instead of calling `get_nutrition_day` once per
  day — unlogged days return `null` macros rather than `0` (absent isn't
  the same as a fast), and today is excluded from the averages
  (`partial: true`) since a day in progress otherwise skews every macro
  low. `get_bodyweight_trend` and `get_vitals_trend` both pull some fields
  from SparkyFitness's "custom measurement categories" — a separate data
  path for Apple Health metrics with no dedicated column (lean body mass,
  heart rate, VO2 max, HRV, etc.) — not just its fixed check-in schema. See
  `lib/tools/vitals.js`'s `VITALS_CATEGORIES` if you want to track more of what's
  syncing (SparkyFitness can auto-create dozens of these; check
  `GET /measurements/custom-categories` on your own instance to see what's
  actually available — walking-gait and running-form metrics are commonly
  synced too but deliberately left out here). `get_bodyweight_trend`'s
  `appleBasalEnergyKcal` is Apple Health's accumulated basal-energy figure,
  NOT basal metabolic rate — see its in-code note for why its daily swing
  is a documented Apple sync bug, not a usable wear-time signal (an earlier
  version of this connector tried to derive one from it and that was
  removed as unsound). `get_vitals_trend` doesn't flag or filter values for
  plausibility either, for the same reason: judging what's a "real" reading
  needs context (schedule, diary, history) this connector doesn't have.
  HRV (SDNN) is in `get_vitals_trend` and `get_daily_summary` as a daily
  min/max/average — what the SparkyFitness iOS app syncs from Apple Health
  once its Heart Rate Variability metric is switched on.
  `get_activity_sessions` surfaces Apple Watch activity (a run, a bike ride)
  that openGym has no visibility into at all, with a server-side
  `matchedWorkoutId` linking a session to the same-date openGym workout when
  one exists — since a single gym visit can appear as several adjacent
  watch-detected segments (e.g. cardio warm-up, then strength, then cardio
  cool-down) rather than one combined session, it's a same-date link, not a
  claim that segments were merged.

It never writes to either service. It holds one openGym bearer token and one
SparkyFitness API key server-side, and gates access behind a
password-protected OAuth login that only you complete once (in a browser,
when you add the connector in Claude).

## Prerequisites — and what's out of scope

This project assumes you already have a working openGym instance and a
working SparkyFitness instance, both reachable from wherever this server
runs. **Installing and configuring those two apps is out of scope here** —
they're both actively developed, self-hosted apps with their own install
docs, and duplicating that documentation would just go stale. Use their own
instructions:

- openGym: [github.com/DuarteSantos8/openGym](https://github.com/DuarteSantos8/openGym)
- SparkyFitness: [github.com/CodeWithCJ/SparkyFitness](https://github.com/CodeWithCJ/SparkyFitness)
  ([install docs](https://codewithcj.github.io/SparkyFitness/))

`examples/opengym/` and `examples/sparkyfitness/` each hold a **trimmed**
`docker-compose.yml` and `.env.example` — not the authoritative install
method, just enough to show the shape of a working setup and, specifically,
to flag the one thing in each that has a knock-on effect on *this* server:
whichever host port each app's frontend ends up published on is what you
point this server's `OPENGYM_BASE_URL` / `SPARKYFITNESS_BASE_URL` at. Both
example files link back to the real upstream files for the full,
current, fully-featured version.

`examples/nginx/` holds three example vhosts (openGym, SparkyFitness, this
MCP server) showing a "dedicated subdomain + optional trusted-network
allowlist" pattern — again, illustrative, adapt to your own setup.

Once both are up and you know their reachable URLs, continue below.

## 1. Get an openGym bearer token

From a browser tab where you're already signed in to openGym, open DevTools
and run this in the Console (a plain visit to the URL sends a GET and will
404 — this needs to be a POST, fired with your session cookie attached):

```js
fetch('/api/pair/create', { method: 'POST', credentials: 'include' })
  .then(r => r.json())
  .then(console.log)
```

Returns `{ "code": "K7WQ2MZP" }`. Within 5 minutes, redeem it (curl is fine,
this doesn't need a browser):

```bash
curl -X POST https://gym.example.com/api/pair/redeem \
  -H 'Content-Type: application/json' \
  -d '{"code":"K7WQ2MZP"}'
```

Returns `{ "token": "...", "user": {...} }`. That token is valid 90 days
(openGym's default `SESSION_DAYS`) — put it in `.env` as `OPENGYM_BEARER_TOKEN`.

**Renewal is automatic** with openGym v1.4.0 or later: once the token is past
half its life, openGym hands a fresh one to this server on its next check-in
(at most twice a day, whenever the tools are used), and the server keeps it in
`data/opengym-token.json`. So this step is one-time, unless the server goes
unused for more than ~45 days or you "sign out everywhere" in openGym — then
tool calls fail with a clear error telling you to redo it. On older openGym
versions, re-pair before the 90 days are up.

## 2. Get a SparkyFitness API key

In the SparkyFitness web UI: **Settings → Developer & Integrations → API Key
Management** → create a new key (any name, e.g. "mcp-server"; no expiry
needed unless you want one). Put it in `.env` as `SPARKYFITNESS_API_KEY`.
It's sent as `Authorization: Bearer <key>` — SparkyFitness distinguishes API
keys from session tokens by format, so no other header is needed.

## 3. Configure

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"  # run twice
```

Use the two generated values for `MCP_PASSWORD` and `TOKEN_SECRET`. Fill in
`OPENGYM_BASE_URL`, `OPENGYM_BEARER_TOKEN`, `SPARKYFITNESS_BASE_URL`,
`SPARKYFITNESS_API_KEY`, and `PUBLIC_URL` (the externally reachable HTTPS
URL you'll serve `/mcp` at — see step 5). Also set `TIMEZONE` to your own
IANA zone (e.g. `Europe/London`) — it defaults to UTC, and every tool that
resolves "today" (`get_nutrition_day` with no date given, the lookback
window on the trend tools) will resolve the wrong calendar date near your
local midnight if left unset in any timezone ahead of UTC.

**The knock-on-effect note, in full:** if this server runs on the same host
as openGym and/or SparkyFitness, point `OPENGYM_BASE_URL` /
`SPARKYFITNESS_BASE_URL` at each app's internal backend port (e.g.
`http://127.0.0.1:8080`, `http://127.0.0.1:3004/api` — whatever they're
actually listening on, see `examples/`) rather than their public HTTPS
URLs. Going out through the public hostname means routing back in through
your own reverse proxy, which can be unreliable (some providers don't
support this "hairpin" routing) and will trip any IP allowlist you've put
on that app's own proxy config (see `examples/nginx/`). Going straight to
the backend port skips both problems, needs no TLS since it never leaves
the box, and needs no changes to the target app's proxy config either.

Also worth checking `PORT` (default `8787`) isn't already taken by
something else on the box before you settle on it:

```bash
sudo ss -ltnp | grep :8787
```

The server listens on `127.0.0.1` only, for a reverse proxy on the same
machine, so nothing can reach it without going through the proxy. If your
proxy runs elsewhere (another container or host), set `HOST=0.0.0.0` and
`TRUST_PROXY` to the proxy's address or subnet: the login lockout counts
attempts by the client address the proxy forwards, and believes it only
from the proxy it trusts.

## 4. Install and run

```bash
npm ci
npm test
npm start
```

`npm ci` installs exactly the versions in `package-lock.json`. `npm test`
runs every tool against a fake openGym and SparkyFitness (`test/`), so it
needs neither; run it after any change, and after
`npm run update-opengym-vendor` especially.

Sanity-check it's alive: `curl http://localhost:8787/healthz` → `{"ok":true}`.

Before pointing Claude at it, it's worth testing the MCP endpoint itself with
the [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
(`npx @modelcontextprotocol/inspector`, run on your own machine — it opens a
local browser UI) — it can drive the OAuth flow and list your tools, and
it's a much faster feedback loop than debugging through Claude's connector
UI. Point it at your `PUBLIC_URL` with transport type "Streamable HTTP" and
hit Connect; it'll walk through discovery, registration, and the
`/authorize` login page (enter your `MCP_PASSWORD`) automatically. The
loopback OAuth callback conventions used by Claude Code (`/callback`),
MCP Inspector (`/oauth/callback`), and DeepSeek Harness
(`/mcp/oauth/callback/<sha256>`) are allowlisted in `lib/config.js`, so
these work without config changes. The DeepSeek Harness path is matched
exactly: a loopback host plus `/mcp/oauth/callback/` and 64 lowercase hex
characters, the SHA-256 of its credential key. For example,
`http://127.0.0.1:3080/mcp/oauth/callback/<64-hex-digits>` is accepted.
A different MCP client using another loopback path would need adding
there — see `isAllowedRedirect` in `lib/config.js`; the accepted callback
forms are covered by `test/oauth-redirect.test.js`.

## Optional: local extensions

If you track a fitness-relevant data source this template doesn't cover —
a journal app, a second tracker, whatever — you can add it as a tool
without forking this repo. Any file you drop in `lib/tools/local/` that
exports a `registerSomethingTools(server)` function is picked up
automatically at startup, the same convention every built-in domain module
under `lib/tools/` already follows.

That whole directory (except its own README) is gitignored, on purpose: a
local extension's source lives elsewhere (a private repo, or just the file
on your server), never in a commit to this public template, and `git pull`
here never conflicts with it. See `lib/tools/local/README.md` for the
pattern and a minimal example.

## Optional: write access

Set `ENABLE_WRITE_TOOLS=true` and the connector gains one tool that writes,
`set_day_plan`: Claude can change openGym's plan for up to 14 dates at once
(today or later), the same per-date change openGym's day sheet makes. A date
gets one or more routines, becomes a rest day, or goes back to the weekly
plan. The weekly template itself, routines and logged workouts are never
touched. It's meant for rearranging a holiday week in conversation.

- **One write per call.** Every date in a call is saved together, so moving
  a session (one date rest, another the routine) never ends half done. The
  answer shows each date's plan before and after, so Claude can undo it.
- **Backups.** Before each write the whole openGym state is saved to
  `data/opengym-backups/` (the newest 50 are kept). Nothing restores from
  them automatically: they're there for you.
- **No lost edits.** openGym refuses a write based on an older copy than it
  holds. The connector then puts its change on top of openGym's newer copy
  and tries once more. openGym records the change per date, so a phone that
  syncs an older copy later doesn't undo it.

Only the server itself offers it: anything that imports `buildServer()`
in-process gets the read-only tools, whatever the environment says.

## 5. Put it behind a reverse proxy

Two common patterns, depending on whether you're sharing a domain with
openGym/SparkyFitness or using a separate one — pick whichever matches your
setup. Full example files are in `examples/nginx/mcp-server.conf`.

### Pattern A: shared domain, `/mcp` path prefix

Example nginx location block, assuming the other app is on `/` and this
server gets the `/mcp` prefix (adjust to taste — just make sure `PUBLIC_URL`
in `.env` matches whatever path you choose exactly):

```nginx
location /mcp {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
location ~ ^/(\.well-known/oauth-(authorization-server|protected-resource)|register|authorize|token)$ {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

The OAuth endpoints have to live at the *origin* (not under `/mcp`) because
that's where the OAuth spec expects `/.well-known/*` to be — that's already
how `lib/config.js` builds the metadata, so no code changes needed, just the
proxy routing above.

### Pattern B: dedicated subdomain

If you'd rather give this server its own subdomain (e.g.
`mcp.example.com`, separate from the other apps' domains), the whole vhost
belongs to it, so a single catch-all location covers `/mcp` and every OAuth
path — no need to carve anything out:

```nginx
server {
    listen 443 ssl;
    server_name mcp.example.com;
    # ssl_certificate / ssl_certificate_key — managed by certbot or your ACME client

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

Set `PUBLIC_URL=https://mcp.example.com/mcp` in `.env` to match.

### Optional: restricting access with an IP allowlist

If the other apps' vhosts already restrict inbound traffic to an allowlist
(e.g. a VPN CIDR — see `examples/nginx/opengym.conf` and
`sparkyfitness.conf`), you may want the same for this server. There's a
wrinkle: traffic to this server comes from two different places, so a
single allowlist covering just one of them will break the other.

- `/mcp`, `/register`, and `/token` are called by Claude's backend
  infrastructure. Anthropic publishes a stable outbound IPv4 range for this
  — `160.79.104.0/21` as of writing, see
  [their IP address docs](https://platform.claude.com/docs/en/api/ip-addresses)
  for the current value — so this is the range to allowlist for these paths.
- `/authorize` — the login page — is loaded by **your own browser** the
  first time you connect the connector (and again if you ever
  disconnect/reconnect). It is not called by Anthropic's servers, so
  restricting it to Anthropic's range instead of your own network will lock
  you out of logging in.

Split them accordingly, matching `/authorize` before the catch-all — full
example in `examples/nginx/mcp-server.conf`:

```nginx
location /authorize {
    allow 203.0.113.0/24;   # your trusted network/VPN CIDR
    deny all;
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}

location / {
    allow 160.79.104.0/21;  # Anthropic's outbound range
    allow 203.0.113.0/24;   # your trusted network/VPN CIDR, for manual testing
    allow 127.0.0.1;
    deny all;
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

### Optional: exposing the connector's icon

This server serves a favicon/icon (`/favicon.ico`, `/icon.svg`,
`/icon-512.png`, `/apple-touch-icon.png` — see `public/`) unauthenticated,
on purpose. Claude currently resolves a custom connector's icon via a
favicon lookup against this server's domain, done by infrastructure that
isn't Anthropic's own backend and isn't your browser — so if you restricted
`/` above, these specific paths need their own open location carved out
ahead of it, the same way `/authorize` does:

```nginx
location ~ ^/(favicon\.ico|icon\.svg|icon-512\.png|apple-touch-icon\.png)$ {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

These are static branding images only — nothing in `public/` ever contains
account data — so leaving them world-readable isn't a meaningful exposure.
If you don't care about the connector icon showing correctly, skip this;
everything else works identically either way.

## 6. Run it under a process supervisor

Run it under whatever process supervisor you already use for the rest of
your stack (systemd, pm2, docker) — a minimal systemd unit:

```ini
[Unit]
Description=Fitness coach MCP server
After=network.target

[Service]
WorkingDirectory=/path/to/fitness-coach-mcp
ExecStart=/usr/bin/node server.js
Restart=on-failure
EnvironmentFile=/path/to/fitness-coach-mcp/.env

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now fitness-coach-mcp
```

## 7. Connect it in Claude

Settings → Connectors → Add custom connector → paste your `PUBLIC_URL`
(the full `/mcp` URL). Claude will open a browser tab to the login page this
server serves — enter the `MCP_PASSWORD` you generated. After that, Claude
holds a signed access/refresh token pair and won't ask again unless you
disconnect, or ~30 days pass without use (the refresh token is good for a
year, refreshed automatically).

These tokens are signed, not stored, so none can be revoked one at a time.
To sign every client out (a lost device, a token you think has leaked),
change `TOKEN_SECRET` and restart: every existing token stops working, and
each client asks for the password again.

## 8. Set up a Claude Project (recommended)

The connector alone gives Claude live numbers, but nothing that lives
outside either API — injury history, standing goals, coaching judgment
calls. A [Claude Project](https://support.claude.com/en/articles/9517075-what-are-projects)
with custom instructions and a knowledge file fills that gap.
`examples/claude-project/` has two loose templates to start from:

- `instructions.md` — a project custom-instructions template: splits what's
  live (connector tools) from what's background (knowledge file), and
  says explicitly which tool covers which data.
- `fitness-context.md` — a **very** loose structural example of a knowledge
  file, with every value replaced by a placeholder — the point is the
  shape (what belongs in "standing constraints" vs. "current status" vs.
  what should just be a live connector call instead of a hardcoded
  number), not the content.

(An earlier version of this project resolved built-in exercise IDs via a
lookup table kept in Claude's project knowledge. That's no longer
necessary — the server resolves them itself from openGym's own exercise
catalogue (vendored under `lib/vendor/opengym/`), at no ongoing context
cost to Claude. After an openGym upgrade adds exercises, re-run
`npm run update-opengym-vendor` if a raw ID ever shows up unresolved.)

Neither template is meant to be used verbatim — replace every placeholder
with your own actual context.

## What's deliberately left out

- **Almost no write access.** The only write is the opt-in `set_day_plan`
  (see "Optional: write access"). There's no `log_workout` or food-logging
  tool for either service, and no editing routines or logged workouts.
- **No SparkyFitness measurement data other than body/food/water.** No
  SparkyFitness progress photos (openGym's workout photos are exposed, via
  `get_workout_photos`, and only when that tool is called) and no exercise sessions
  (openGym already covers workouts; SparkyFitness's own exercise entries
  would just be a second, redundant source).
- **Almost no persistence.** Access/refresh tokens are self-contained signed
  strings, so a restart doesn't log you out. Registered OAuth clients and the
  renewed openGym token are saved to `data/` (or `DATA_DIR`), so a restart
  never needs the connector re-added either — include that directory in your
  backups. In-flight authorization codes live in memory only.
- **One password, no per-request MFA.** Proportionate for a single-user
  personal server behind your own domain — not something to reuse for
  anything with other users.

## Troubleshooting

- **"unknown client_id" on the login page** — the server lost its saved client
  registrations (`data/oauth-clients.json` deleted or unwritable — check the
  log for `[oauth] could not save`). Remove and re-add the connector in
  Claude's settings.
- **Tool calls fail with an openGym 401** — the openGym token expired (the
  server went unused past its renewal window) or was signed out; redo step 1
  and restart the server. The server log shows the token's expiry at start-up
  and each renewal.
- **Tool calls fail with a SparkyFitness 401** — your
  `SPARKYFITNESS_API_KEY` was revoked or disabled; generate a new one
  (step 2), update `.env`, and restart the server.
- **Claude says it can't reach the server** — check the reverse proxy is
  forwarding the `/.well-known/*`, `/register`, `/authorize`, and `/token`
  routes (step 5), not just `/mcp`. A common failure mode is only proxying
  `/mcp` and leaving OAuth discovery 404ing at the origin.
- **`invalid_redirect_uri` (400) on `/register`** — the client's loopback
  callback path isn't allowlisted in `lib/config.js`. Claude Code
  (`/callback`), MCP Inspector (`/oauth/callback`), and DeepSeek Harness
  (`/mcp/oauth/callback/<64 lowercase hex>`) are allowlisted already; a
  different client may use a different path and need adding there. Run
  `node --test test/oauth-redirect.test.js` after changing the allowlist.
- **openGym or SparkyFitness tool calls fail even though the credential is
  valid** — if this server is co-located with the target service and its
  `*_BASE_URL` points at that service's public HTTPS URL, check whether the
  target's own reverse proxy has an IP allowlist blocking this server's
  outbound request. Point the URL at the internal backend port instead
  (step 3).

## License

AGPL-3.0-or-later (see `LICENSE`). `lib/vendor/opengym/` is copied from
[openGym](https://github.com/DuarteSantos8/openGym), which is AGPL-3.0-or-later,
so this repo is licensed the same way.
