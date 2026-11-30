import { listAgents } from "./agents.js";
import { decideApproval, listApprovals } from "./approvals.js";
import { ingestAuthorized, requireAuth, tokenCookieHeaders, writeGuard } from "./auth.js";
import { generateBriefing, latestBriefing } from "./briefing.js";
import { PAGE } from "./dashboard.js";
import { HttpError, json, sqlError } from "./http.js";
import { handleIngest } from "./ingest.js";
import { verifyChain } from "./ledger.js";
import { runNightly } from "./nightly.js";
import { loadPolicy, stuckHours } from "./policy.js";
import { claimTask, completeTask, createAgentTask, failTask, listAgentTasks, listAllTasks, progressTask } from "./tasks.js";
import { CHI } from "./time.js";
import { listWorkflows } from "./workflows.js";
import { runDailySync } from "./sync.js";

export const CRON_NIGHTLY = "0 7 * * *"; // 01:00 Chicago (CST): chain verify, queue rebuild, briefing
export const CRON_SYNC = "30 14 * * *"; // 08:30 Chicago (CST): after the 08:00 Morning Brief

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > 65536) throw new HttpError(413, "body over 64 KB");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "body must be JSON");
  }
}
async function getSummary(env) {
  const policy = await loadPolicy(env.DB);
  const queue = (await env.DB.prepare(
    `SELECT item_id, domain, task, tier, tier_reason, owner_role,
            created_at, deadline, escalation_idx, state, org, source, ref_url
       FROM queue
      WHERE state IN ('open','escalated')
      ORDER BY tier DESC, deadline ASC
      LIMIT 200`
  ).all()).results;
  const now = Date.now();
  const withAge = queue.map((q) => {
    const dl = Date.parse(q.deadline);
    const overdue = Number.isFinite(dl) && dl < now;
    const hoursLeft = Number.isFinite(dl) ? Math.round((dl - now) / 36e5) : null;
    return { ...q, overdue, hoursLeft };
  });
  const roles = (await env.DB.prepare(
    `SELECT role_id, domain, holder_identity, alternate_identity, conflicts_with
       FROM roles WHERE superseded_at IS NULL ORDER BY role_id`
  ).all()).results;
  const quarantine = (await env.DB.prepare(
    `SELECT q_id, domain, subject_type, subject_id, reason, entered_at
       FROM quarantine WHERE released_at IS NULL ORDER BY entered_at ASC LIMIT 50`
  ).all()).results;
  const reversals = (await env.DB.prepare(
    `SELECT reversal_id, item_id, window_closes_at, state
       FROM reversals WHERE state = 'open' ORDER BY window_closes_at ASC LIMIT 50`
  ).all()).results;
  const ledgerRecent = (await env.DB.prepare(
    `SELECT seq, ts, domain, event_type, subject_type, subject_id, actor, actor_identity
       FROM ledger ORDER BY seq DESC LIMIT 40`
  ).all()).results;
  const ledgerCount = await env.DB.prepare(
    `SELECT COUNT(*) AS n, MAX(seq) AS max_seq FROM ledger`
  ).first() || { n: 0, max_seq: 0 };
  // Latest daily-sync run per day (most recent first, 14 days).
  const syncRows = (await env.DB.prepare(
    `SELECT seq, ts, payload_json FROM ledger WHERE event_type = 'source_sync'
      ORDER BY seq DESC LIMIT 60`
  ).all()).results;
  const syncHistory = [];
  const seenDates = new Set();
  for (const r of syncRows) {
    let p;
    try {
      p = JSON.parse(r.payload_json);
    } catch {
      continue;
    }
    if (seenDates.has(p.date)) continue;
    seenDates.add(p.date);
    syncHistory.push({ ts: r.ts, ...p });
    if (syncHistory.length === 14) break;
  }
  const quarantinedIds = new Set(quarantine.filter((z) => z.subject_type === "queue_item").map((z) => z.subject_id));
  for (const q of withAge) q.quarantined = quarantinedIds.has(q.item_id);
  const locked = Object.entries(policy).filter(([, v]) => v._locked).map(([k, v]) => ({ key: k, version: v._version }));
  const counts = {
    tier3: withAge.filter((q) => q.tier === 3).length,
    tier2: withAge.filter((q) => q.tier === 2).length,
    tier1: withAge.filter((q) => q.tier === 1).length,
    overdue: withAge.filter((q) => q.overdue).length,
    escalated: withAge.filter((q) => q.state === "escalated").length,
    quarantine: quarantine.length,
    openReversals: reversals.length
  };
  const [briefing, approvals, workflows, agents, tasks] = await Promise.all([
    latestBriefing(env.DB),
    listApprovals(env.DB),
    listWorkflows(env.DB),
    listAgents(env.DB),
    listAllTasks(env.DB)
  ]);
  return {
    generated_at: (new Date()).toISOString(),
    tz: CHI,
    counts,
    queue: withAge,
    roles,
    quarantine,
    reversals,
    ledger: { total: ledgerCount.n, max_seq: ledgerCount.max_seq, recent: ledgerRecent },
    policy: {
      cycle: policy["core.daily_cycle"] || null,
      timeouts: policy["core.escalation_timeouts"] || null,
      reversalWindow: policy["core.reversal_window"] || null,
      sequencingHold: policy["core.sequencing_hold"] || null,
      stuckHours: stuckHours(policy),
      lockedKeys: locked,
      totalKeys: Object.keys(policy).length
    },
    briefing,
    approvals,
    workflows,
    agents,
    tasks,
    latest_sync: syncHistory[0] || null,
    sync_history: syncHistory
  };
}
async function handleAgentRoutes(request, env, url) {
  if (!env.INGEST_TOKEN) return json({ error: "ingest disabled: INGEST_TOKEN not set" }, 503);
  if (!ingestAuthorized(request, env)) return json({ error: "unauthorized" }, 401);
  const path = url.pathname;
  try {
    if (path === "/api/agent/tasks" && request.method === "GET") {
      return json(await listAgentTasks(env.DB, {
        agent_id: url.searchParams.get("agent_id") || "",
        status: url.searchParams.get("status") || "pending"
      }));
    }
    const match = path.match(/^\/api\/agent\/tasks\/([^/]+)\/(claim|progress|complete|fail)$/);
    if (match && request.method === "POST") {
      const task_id = decodeURIComponent(match[1]);
      const body = await readJson(request);
      const op = match[2];
      const fn = op === "claim" ? claimTask : op === "progress" ? progressTask : op === "complete" ? completeTask : failTask;
      const result = await fn(env.DB, task_id, body);
      return json(result.body, result.status);
    }
    if (request.method !== "GET" && request.method !== "POST") return json({ error: "method not allowed" }, 405);
    return json({ error: "not found" }, 404);
  } catch (err) {
    return sqlError(err);
  }
}
var worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/favicon.ico") return new Response(null, { status: 204 });
      if (path === "/api/events") return handleIngest(request, env);
      if (path === "/api/verify" && ingestAuthorized(request, env)) return json(await verifyChain(env.DB));
      if (path.startsWith("/api/agent/")) return handleAgentRoutes(request, env, url);
      const unauth = requireAuth(request, env);
      if (unauth) return unauth;
      const extra = tokenCookieHeaders(request, env);
      if (extra["set-cookie"] && request.method === "GET") {
        url.searchParams.delete("t");
        const search = url.searchParams.toString();
        return new Response(null, {
          status: 302,
          headers: {
            location: url.pathname + (search ? `?${search}` : ""),
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            ...extra
          }
        });
      }
      if (path === "/api/summary" && request.method === "GET") {
        return json(await getSummary(env), 200, extra);
      }
      if (path === "/api/verify" && request.method === "GET") return json(await verifyChain(env.DB), 200, extra);
      if (path === "/api/policy" && request.method === "GET") return json(await loadPolicy(env.DB), 200, extra);
      if (path === "/api/briefing" && request.method === "GET") {
        return json({ briefing: await latestBriefing(env.DB) }, 200, extra);
      }
      if (request.method === "POST") {
        const blocked = writeGuard(request);
        if (blocked) return blocked;
      }
      if (path === "/api/briefing/regenerate" && request.method === "POST") {
        return json(await generateBriefing(env, { reason: "manual" }), 200, extra);
      }
      if (path === "/api/approvals" && request.method === "GET") return json(await listApprovals(env.DB), 200, extra);
      if (path === "/api/approvals" && request.method === "POST") {
        const result = await decideApproval(env.DB, await readJson(request));
        return json(result.body, result.status, extra);
      }
      if (path === "/api/sync" && request.method === "POST") {
        return json(await runDailySync(env, { trigger: "dashboard" }), 200, extra);
      }
      if (path === "/api/workflows" && request.method === "GET") return json(await listWorkflows(env.DB), 200, extra);
      if (path === "/api/agents" && request.method === "GET") return json(await listAgents(env.DB), 200, extra);
      if (path === "/api/tasks" && request.method === "GET") return json({ tasks: await listAllTasks(env.DB) }, 200, extra);
      if (path === "/api/tasks" && request.method === "POST") {
        const result = await createAgentTask(env.DB, await readJson(request), { actor: "human" });
        return json(result.body, result.status, extra);
      }
      if ((path === "/" || path === "/index.html") && request.method === "GET") {
        return new Response(PAGE, {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...extra }
        });
      }
      return new Response("Not found", { status: 404 });
    } catch (err) {
      return sqlError(err);
    }
  },
  async scheduled(event, env, ctx) {
    const job = event.cron === CRON_SYNC ? runDailySync(env, { trigger: `scheduler:${event.cron}` }) : runNightly(env, { cron: event.cron });
    ctx.waitUntil(job.then((r) => console.log(JSON.stringify(r))).catch((e) => console.error(e?.stack || e)));
  }
};
export default worker;
