# Chief of Staff dashboard (`chief-of-staff-dash`)

A single Cloudflare Worker + D1 database (Websites-Workers account,
`7914583bf80f67154ca9364681c0af85`; pinned in `wrangler.toml`). It pulls the
day's work from your sources every morning, shows what needs you, runs the
agent task queue and workflows, and records everything in an append-only,
hash-chained ledger.

Source history: the live code was never in a repo. On 2026-11-28 the 2026-11-06
production bundle (agents, workflows, tasks, briefing, approvals, `chain_event`
ingest for pst-watcher) was split back into `src/` modules (re-bundling them
reproduces the deployed code), and the daily-ops sync from 2026-11-03 (Morning
Brief, site health, Jira, `/api/sync`) was merged on top. `src/ledger.js` is
byte-compatible with production: the test suite re-hashes two real production
rows.

## Endpoints

| Path | Auth | What |
|---|---|---|
| `POST /api/events` | ingest token | `action: open/resolve/chain_event`, or typed `type: task/status/heartbeat/approval_request/workflow_step/error` |
| `/api/agent/tasks…` | ingest token | agents list, claim, progress, complete, fail tasks |
| `GET /api/summary, /api/verify, /api/policy, /api/briefing, /api/approvals, /api/workflows, /api/agents, /api/tasks` | dashboard token | dashboard reads |
| `POST /api/approvals, /api/tasks, /api/briefing/regenerate, /api/sync` | dashboard token, JSON body, same origin | dashboard writes |

## What fills the dashboard

| Source | How | Org | Closes items when |
|---|---|---|---|
| ☀️ Morning Brief (Notion) | Worker reads today's page at 08:30 Chicago | `[org]` tag on the bullet, else keywords, else `pantheon` | today's brief no longer lists it |
| Site health | proofstreamapp.com, earnheart.org, edge-items-api `/health` | per target (`HEALTH_TARGETS`) | the next check passes |
| Jira (optional) | REST, `assignee = currentUser() AND statusCategory != Done` | issue label `proofstream`/`earnheart`/`pantheon`, else keywords | the issue leaves the JQL result |
| Deploys / anything else | `POST /api/events` with the ingest token | required field | the caller resolves it |

Tiers:

- **Tier 3 – Your decision** (red): Morning Brief "🗳 Decisions" bullets, Jira issues labelled `decision`. Closed only by **Approve / Reject** on the dashboard.
- **Tier 2 – Attention** (amber): top priority, needs-a-reply, 🔴 overdue, sites down or Access-protected.
- **Tier 1 – Routine** (green): everything else.

## Data rules (QC)

- Every new item must have `org` ∈ `proofstream | earnheart | pantheon`, a `source` ∈ `morning_brief | jira | health | deploy | manual`, an https `ref_url` if any, and the gate verdicts its task type requires. Anything else is rejected with a 422 that names the problem.
- Item ids are deterministic (`brief:<hash of title>`, `jira:<KEY>`, `health:<site>:<episode>`), so re-running a sync never duplicates.
- A source closes items **only** after a successful read. A failed, missing or not-configured source closes nothing.
- Tier 3 is never closed automatically, nor by an ingest token. Approve/Reject (`POST /api/approvals`) needs the dashboard token and the holder or alternate of the named role. Each decision writes an `item_resolved` ledger event plus an `approvals` row bound to that event's hash. A second click cannot flip it, and a quarantined item cannot be decided until it is released.
- Policy for the new task types is added by the Worker itself, together with a `policy_changed` ledger event, as the genesis record requires.
- Nightly (01:00 Chicago): verify the chain, then rebuild the queue from the ledger.

## Deploy (from your Mac, about 5 minutes)

```bash
cd workers/chief-of-staff
npx wrangler@latest login                 # account with the Websites-Workers access
npx wrangler@latest d1 migrations apply chief-of-staff --remote   # adds org/source/ref_url columns
npx wrangler@latest deploy
```

Secrets (`npx wrangler@latest secret put NAME`):

| Secret | Needed for | How to get it |
|---|---|---|
| `DASH_TOKEN` | login, Approve/Reject, Sync now | `openssl rand -hex 32` (may already be set) |
| `INGEST_TOKEN` | `POST /api/events` | `openssl rand -hex 32` (may already be set) |
| `NOTION_TOKEN` | Morning Brief | notion.so/profile/integrations → New internal integration (read content). Then open the ☀️ Morning Brief database → ••• → Connections → add it |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | Jira (optional) | id.atlassian.com/manage-profile/security/api-tokens; base URL like `https://<site>.atlassian.net` |

Then open `https://chief-of-staff-dash.<subdomain>.workers.dev/?t=<DASH_TOKEN>` once and press **Sync now**.

Keep in mind:

- `wrangler.toml` has no `routes`. If the Worker has a custom domain in the Cloudflare dashboard, check it is still attached after the first deploy.
- If `DASH_TOKEN` is not set, dashboard reads (the HTML page, `/api/summary`, `/api/policy`, and `/api/verify`) return `503` `{"error":"dashboard_not_configured"}`. Approve/Reject/Sync still refuse to run. `POST /api/events` still uses `INGEST_TOKEN`, and a valid ingest bearer can still call `/api/verify`.
- Rollback: `npx wrangler@latest rollback`. The migration only adds nullable columns, so the old code keeps working.

## Sending deploys from CI

```bash
curl -fsS -X POST "$COS_URL/api/events" \
  -H "authorization: Bearer $COS_INGEST_TOKEN" -H "content-type: application/json" \
  -d '{"action":"open","task":"deploy_record","org":"proofstream","source":"deploy",
       "item_id":"deploy:proofstream-web:'"$GITHUB_SHA"'","title":"proofstream-web deployed '"${GITHUB_SHA:0:7}"'",
       "ref_url":"'"$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"'",
       "actor_identity":"ci:github","verdicts":[{"gate":"gate.ops.health","verdict":"pass"}]}'
```

Use `"verdict":"fail"` when the post-deploy check fails (Tier 2). Close it later with `{"action":"resolve","item_id":"…","state":"done","actor_identity":"ci:github"}`.

## Tests

```bash
npm test     # Node 22.5+, no dependencies; real code against SQLite with the production schema
```
