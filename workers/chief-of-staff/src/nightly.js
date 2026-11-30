import { generateBriefing } from "./briefing.js";
import { appendEvent, verifyChain } from "./ledger.js";

var QUEUE_COLS = [
  "item_id",
  "domain",
  "task",
  "tier",
  "tier_reason",
  "owner_role",
  "created_at",
  "deadline",
  "escalation_path",
  "escalation_idx",
  "state",
  "resolved_at",
  "last_seq",
  // Daily-ops projection columns (migration 0001). NULL for older items.
  "org",
  "source",
  "ref_url"
];
function projectQueue(events) {
  const items = new Map();
  for (const e of events) {
    const p = JSON.parse(e.payload_json);
    const id = e.subject_id;
    if (e.event_type === "item_opened") {
      items.set(id, {
        item_id: id,
        domain: p.domain ?? e.domain,
        task: p.task,
        tier: p.tier,
        tier_reason: p.tier_reason,
        owner_role: p.owner_role,
        created_at: p.created_at ?? e.ts,
        deadline: p.deadline,
        escalation_path: typeof p.escalation_path === "string" ? p.escalation_path : JSON.stringify(p.escalation_path ?? []),
        escalation_idx: 0,
        state: "open",
        resolved_at: null,
        last_seq: e.seq,
        org: p.org ?? null,
        source: p.source ?? null,
        ref_url: p.ref_url ?? null
      });
      continue;
    }
    const it = items.get(id);
    if (!it)
      continue;
    if (e.event_type === "item_escalated") {
      it.escalation_idx = p.escalation_idx ?? it.escalation_idx + 1;
      it.state = "escalated";
    } else if (e.event_type === "item_resolved") {
      it.state = p.state;
      it.resolved_at = p.resolved_at ?? e.ts;
    } else if (e.event_type === "item_failed_closed") {
      it.state = "failed_closed";
      it.resolved_at = p.resolved_at ?? e.ts;
    } else {
      continue;
    }
    it.last_seq = e.seq;
  }
  return items;
}
var same = (a, b) => QUEUE_COLS.every((c) => (a[c] ?? null) === (b[c] ?? null));
async function rebuildQueue(db) {
  const events = (await db.prepare(
    `SELECT seq, ts, domain, event_type, subject_id, payload_json
       FROM ledger WHERE subject_type = 'queue_item' ORDER BY seq ASC`
  ).all()).results;
  const projected = projectQueue(events);
  const current2 = new Map((await db.prepare(
    `SELECT ${QUEUE_COLS.join(", ")} FROM queue`
  ).all()).results.map((r) => [r.item_id, r]));
  const repaired = [];
  const stmts = [];
  for (const [id, want] of projected) {
    const have = current2.get(id);
    if (have && same(have, want))
      continue;
    repaired.push(id);
    stmts.push(db.prepare(
      `INSERT INTO queue (${QUEUE_COLS.join(", ")})
       VALUES (${QUEUE_COLS.map(() => "?").join(", ")})
       ON CONFLICT(item_id) DO UPDATE SET ${QUEUE_COLS.slice(1).map((c) => `${c} = excluded.${c}`).join(", ")}`
    ).bind(...QUEUE_COLS.map((c) => want[c] ?? null)));
  }
  if (stmts.length)
    await db.batch(stmts);
  const orphans = [...current2.keys()].filter((id) => !projected.has(id));
  return { events: events.length, projected: projected.size, repaired, orphans };
}
async function projectOne(db, itemId) {
  const events = (await db.prepare(
    `SELECT seq, ts, domain, event_type, subject_id, payload_json
       FROM ledger WHERE subject_type = 'queue_item' AND subject_id = ? ORDER BY seq ASC`
  ).bind(itemId).all()).results;
  const it = projectQueue(events).get(itemId);
  if (!it) return null;
  return {
    row: it,
    stmt: db.prepare(
      `INSERT INTO queue (${QUEUE_COLS.join(", ")})
       VALUES (${QUEUE_COLS.map(() => "?").join(", ")})
       ON CONFLICT(item_id) DO UPDATE SET
       ${QUEUE_COLS.slice(1).map((c) => `${c} = excluded.${c}`).join(", ")}`
    ).bind(...QUEUE_COLS.map((c) => it[c] ?? null))
  };
}
async function runNightly(env, { cron = "manual" } = {}) {
  const chain = await verifyChain(env.DB);
  const queue = chain.ok ? await rebuildQueue(env.DB) : { skipped: "chain verification failed" };
  let briefing = null;
  let briefing_error = null;
  try {
    briefing = await generateBriefing(env, { reason: `nightly:${cron}`, chain });
  } catch (err) {
    briefing_error = err?.message || String(err);
    console.error("briefing generation failed", err?.stack || err);
  }
  if (chain.rows === 0) {
    return { chain, queue, recorded: false, briefing: briefing?.briefing_id ?? null, briefing_error };
  }
  const ok = chain.ok && !queue.orphans?.length && !briefing_error;
  const rec = await appendEvent(env.DB, {
    domain: "core",
    event_type: chain.ok ? "nightly_check" : "chain_broken",
    subject_type: "system",
    subject_id: "chief-of-staff",
    actor: "system",
    actor_identity: `scheduler:${cron}`,
    payload: { ok, chain, queue, briefing_id: briefing?.briefing_id ?? null, briefing_error }
  });
  if (briefing?.briefing_id && rec.seq) {
    await env.DB.prepare(
      `UPDATE briefings SET ledger_seq = ? WHERE briefing_id = ?`
    ).bind(rec.seq, briefing.briefing_id).run();
  }
  return { chain, queue, recorded: rec.seq, briefing: briefing?.briefing_id ?? null, briefing_error };
}

export { QUEUE_COLS, projectOne, projectQueue, rebuildQueue, runNightly };
