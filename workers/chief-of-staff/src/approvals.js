import { HttpError, bad } from "./http.js";
import { appendEvent } from "./ledger.js";
import { projectOne } from "./nightly.js";
import { ID_RE, policyMap } from "./policy.js";

var OPEN_STATES = ["open", "escalated"];
var TERMINAL_EVENTS = ["item_resolved", "item_failed_closed"];
async function listApprovals(db) {
  const rows = (await db.prepare(
    `SELECT q.item_id, q.domain, q.task, q.tier, q.tier_reason, q.owner_role,
            q.created_at, q.deadline, q.state, q.last_seq
       FROM queue q
      WHERE q.state IN ('open', 'escalated')
        AND q.tier >= 3
        AND NOT EXISTS (
          SELECT 1 FROM quarantine z
           WHERE z.subject_type = 'queue_item'
             AND z.subject_id = q.item_id
             AND z.released_at IS NULL
        )
      ORDER BY q.deadline ASC`
  ).all()).results;
  const now = Date.now();
  const out = [];
  for (const q of rows) {
    const verdicts = (await db.prepare(
      `SELECT gate, verdict, dimension, tier_implied FROM gate_verdicts WHERE item_id = ? ORDER BY gate`
    ).bind(q.item_id).all()).results;
    const opened = await db.prepare(
      `SELECT payload_json FROM ledger
        WHERE subject_type = 'queue_item' AND subject_id = ? AND event_type = 'item_opened'
        ORDER BY seq ASC LIMIT 1`
    ).bind(q.item_id).first();
    let task_type = null;
    let detail = null;
    if (opened) {
      try {
        const p = JSON.parse(opened.payload_json);
        task_type = p.task_type ?? null;
        detail = p.detail ?? null;
      } catch {
      }
    }
    const rev = await db.prepare(
      `SELECT reversal_id, window_closes_at, state FROM reversals WHERE item_id = ? AND state = 'open'`
    ).bind(q.item_id).first();
    const dl = Date.parse(q.deadline);
    out.push({
      ...q,
      task_type,
      detail,
      verdicts,
      overdue: Number.isFinite(dl) && dl < now,
      hoursLeft: Number.isFinite(dl) ? Math.round((dl - now) / 36e5) : null,
      reversal: rev || null
    });
  }
  return out;
}
async function decideApproval(db, body) {
  const { item_id, decision } = body;
  if (typeof item_id !== "string" || !ID_RE.test(item_id)) bad("item_id required");
  if (decision !== "approve" && decision !== "reject") bad('decision must be "approve" or "reject"');
  const note = body.note == null || body.note === "" ? null : String(body.note).slice(0, 1e3);
  // The dashboard token is single-holder (the principal), so the approver is
  // derived on the server from the roles table. approver_role and
  // approver_identity in the request body are ignored: trusting them let any
  // token holder claim another role and step around separation of duties.
  const principal = await db.prepare(
    `SELECT holder_identity FROM roles WHERE role_id = 'principal' AND superseded_at IS NULL`
  ).first();
  if (!principal?.holder_identity) throw new HttpError(500, "principal role has no current holder");
  const approver_role = "principal";
  const approver_identity = principal.holder_identity;
  const q = await db.prepare(`SELECT * FROM queue WHERE item_id = ?`).bind(item_id).first();
  if (!q) throw new HttpError(404, `no queue item ${item_id}`);
  if (!OPEN_STATES.includes(q.state)) {
    const current2 = await db.prepare(
      `SELECT item_id, task, tier, state, resolved_at, last_seq FROM queue WHERE item_id = ?`
    ).bind(item_id).first();
    return { status: 200, body: { duplicate: true, ...current2 } };
  }
  if (q.tier < 3) {
    throw new HttpError(403, "this item does not require human approval");
  }
  const quar = await db.prepare(
    `SELECT reason FROM quarantine
      WHERE subject_type = 'queue_item' AND subject_id = ? AND released_at IS NULL`
  ).bind(item_id).first();
  if (quar) throw new HttpError(403, "item is quarantined", { reason: quar.reason });
  const opened = await db.prepare(
    `SELECT payload_json FROM ledger
      WHERE subject_type = 'queue_item' AND subject_id = ? AND event_type = 'item_opened'
      ORDER BY seq ASC LIMIT 1`
  ).bind(item_id).first();
  let task_type = null;
  if (opened) {
    try {
      task_type = JSON.parse(opened.payload_json).task_type ?? null;
    } catch {
    }
  }
  const policy = await policyMap(db);
  const map = task_type ? policy[`tier_map.${q.domain}.${task_type}`] : null;
  if (map?.sod === "not_channel_lead") {
    // Checked against the authenticated identity, not a request field.
    const lead = await db.prepare(
      `SELECT holder_identity, alternate_identity FROM roles
        WHERE role_id = 'channel_lead' AND superseded_at IS NULL`
    ).first();
    if (lead && [lead.holder_identity, lead.alternate_identity].includes(approver_identity)) {
      throw new HttpError(403, "separation of duties: channel_lead cannot approve this item");
    }
  }
  const reversal = await db.prepare(
    `SELECT reversal_id, item_id, window_closes_at, state FROM reversals
      WHERE item_id = ? AND state = 'open'`
  ).bind(item_id).first();
  const resolved_at = (new Date()).toISOString();
  const state = decision === "approve" ? "done" : "rejected";
  const ev = await appendEvent(db, {
    domain: q.domain,
    event_type: "item_resolved",
    subject_type: "queue_item",
    subject_id: item_id,
    actor: "human",
    actor_identity: approver_identity,
    payload: {
      state,
      resolved_at,
      note,
      decision,
      approver_role,
      approver_identity,
      task_type
    }
  }, { event_types: TERMINAL_EVENTS });
  if (ev.duplicate) {
    const current2 = await db.prepare(
      `SELECT item_id, task, tier, state, resolved_at, last_seq FROM queue WHERE item_id = ?`
    ).bind(item_id).first();
    return { status: 200, body: { duplicate: true, ...current2, reversal: reversal || null } };
  }
  await db.prepare(
    `INSERT INTO approvals (
       approval_id, item_id, payload_sha256, approver_role, approver_identity, signature, ts, revoked_seq
     ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL)`
  ).bind(`appr:${item_id}:${ev.seq}`, item_id, ev.row_hash, approver_role, approver_identity, resolved_at).run();
  const proj = await projectOne(db, item_id);
  if (proj) await proj.stmt.run();
  const reversalAfter = await db.prepare(
    `SELECT reversal_id, item_id, window_closes_at, state FROM reversals WHERE item_id = ?`
  ).bind(item_id).first();
  return {
    status: 200,
    body: {
      item_id,
      decision,
      state: proj?.row.state || state,
      seq: ev.seq,
      row_hash: ev.row_hash,
      duplicate: false,
      resolved_at,
      note,
      approver_role,
      approver_identity,
      reversal: reversalAfter && reversalAfter.state === "open" ? reversalAfter : null
    }
  };
}

export { decideApproval, listApprovals };
