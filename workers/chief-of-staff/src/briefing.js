import { deriveHealth } from "./agents.js";
import { verifyChain } from "./ledger.js";
import { healthWindows, policyMap, stuckHours } from "./policy.js";
import { CHI, dayWindow } from "./time.js";
import { markStuck } from "./workflows.js";

async function generateBriefing(env, { reason = "manual", chain = null } = {}) {
  const db = env.DB;
  const now = new Date();
  const window = dayWindow(now);
  const policy = await policyMap(db);
  const hours = stuckHours(policy);
  const windows = healthWindows(policy);
  const chainResult = chain || await verifyChain(db);
  const finishedQueue = (await db.prepare(
    `SELECT item_id, domain, task, tier, owner_role, state, resolved_at
       FROM queue
      WHERE resolved_at >= ? AND resolved_at < ?
      ORDER BY resolved_at`
  ).bind(window.start, window.end).all()).results;
  const finishedTasks = (await db.prepare(
    `SELECT task_id, title, agent_id, company, operation, status, completed_at
       FROM agent_tasks
      WHERE status = 'done' AND completed_at >= ? AND completed_at < ?
      ORDER BY completed_at`
  ).bind(window.start, window.end).all()).results;
  const finishedSteps = (await db.prepare(
    `SELECT s.step_id, s.workflow_id, s.step, s.status, s.actor_identity, s.ts,
            w.company, w.operation, w.name
       FROM workflow_steps s
       JOIN workflows w ON w.workflow_id = s.workflow_id
      WHERE s.status = 'done' AND s.ts >= ? AND s.ts < ?
      ORDER BY s.ts`
  ).bind(window.start, window.end).all()).results;
  const openQueue = (await db.prepare(
    `SELECT item_id, domain, task, tier, owner_role, state, deadline
       FROM queue
      WHERE state IN ('open', 'escalated')
      ORDER BY tier DESC, deadline ASC
      LIMIT 100`
  ).all()).results;
  const openTasks = (await db.prepare(
    `SELECT task_id, title, agent_id, company, operation, status, claimed_by, updated_at
       FROM agent_tasks
      WHERE status IN ('pending', 'claimed', 'in_progress')
      ORDER BY updated_at DESC
      LIMIT 100`
  ).all()).results;
  const workflowRows = (await db.prepare(
    `SELECT workflow_id, company, operation, name, owner_role, current_step, status, last_activity_at
       FROM workflows ORDER BY company, operation, name`
  ).all()).results;
  const workflows = markStuck(workflowRows, hours, now.getTime());
  const agentRows = (await db.prepare(
    `SELECT agent_id, name, kind, company, operation, last_checkin_at, last_ok_at,
            last_error_at, last_error, current_work, reported_status
       FROM agents ORDER BY company, name`
  ).all()).results;
  const agents = agentRows.map((a) => ({
    agent_id: a.agent_id,
    name: a.name,
    kind: a.kind,
    company: a.company,
    operation: a.operation,
    last_checkin_at: a.last_checkin_at,
    current_work: a.current_work,
    last_error: a.last_error,
    health: deriveHealth(a, now.getTime(), windows)
  }));
  const waiting = (await db.prepare(
    `SELECT q.item_id, q.domain, q.task, q.tier, q.tier_reason, q.owner_role, q.deadline, q.state
       FROM queue q
      WHERE q.state IN ('open', 'escalated')
        AND q.tier >= 3
        AND NOT EXISTS (
          SELECT 1 FROM quarantine z
           WHERE z.subject_type = 'queue_item' AND z.subject_id = q.item_id AND z.released_at IS NULL
        )
      ORDER BY q.deadline ASC`
  ).all()).results;
  const errorEvents = (await db.prepare(
    `SELECT seq, ts, event_type, subject_type, subject_id, actor_identity, payload_json
       FROM ledger
      WHERE event_type IN ('error', 'task_failed', 'chain_broken', 'item_failed_closed')
        AND ts >= ?
      ORDER BY ts ASC`
  ).bind(window.overnightStart).all()).results;
  const failedTasks = (await db.prepare(
    `SELECT task_id, title, agent_id, error, completed_at
       FROM agent_tasks
      WHERE status = 'failed' AND completed_at >= ?
      ORDER BY completed_at`
  ).bind(window.overnightStart).all()).results;
  const overnight = [];
  for (const e of errorEvents) {
    let message = e.event_type;
    try {
      const p = JSON.parse(e.payload_json);
      message = p.message || p.error || p.note || p.reason || e.event_type;
    } catch {
    }
    overnight.push({
      ts: e.ts,
      source: e.event_type,
      subject_type: e.subject_type,
      subject_id: e.subject_id,
      actor_identity: e.actor_identity,
      message
    });
  }
  for (const t of failedTasks) {
    if (overnight.some((o) => o.subject_id === t.task_id && o.source === "task_failed")) continue;
    overnight.push({
      ts: t.completed_at,
      source: "task_failed",
      subject_type: "agent_task",
      subject_id: t.task_id,
      actor_identity: t.agent_id,
      message: t.error || t.title
    });
  }
  if (!chainResult.ok) {
    overnight.unshift({
      ts: now.toISOString(),
      source: "chain_broken",
      subject_type: "system",
      subject_id: "chief-of-staff",
      actor_identity: "briefing",
      message: `Ledger chain does not verify${chainResult.broken_at_seq ? ` (broken at seq ${chainResult.broken_at_seq}: ${chainResult.reason})` : ""}`
    });
  }
  const stuck = workflows.filter((w) => w.stuck);
  const headline = buildHeadline({
    finished: finishedQueue.length + finishedTasks.length + finishedSteps.length,
    waiting: waiting.length,
    open: openQueue.length,
    stuck: stuck.length,
    erroring: agents.filter((a) => a.health === "erroring" || a.health === "silent").length,
    failures: overnight.length,
    chainOk: !!chainResult.ok
  });
  const body = {
    headline,
    reason,
    tz: CHI,
    yesterday: window.yesterday,
    stuck_hours: hours,
    finished_yesterday: {
      queue: finishedQueue,
      tasks: finishedTasks,
      steps: finishedSteps
    },
    open: {
      queue: openQueue,
      workflows: workflows.filter((w) => w.status !== "done"),
      tasks: openTasks
    },
    left_off: { workflows, agents },
    waiting_on_owner: waiting,
    overnight_failures: overnight,
    chain: chainResult
  };
  const generated_at = now.toISOString();
  await db.prepare(
    `INSERT INTO briefings (briefing_id, generated_at, tz, window_start, window_end, body_json, ledger_seq)
     VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(briefing_id) DO UPDATE SET
       generated_at = excluded.generated_at,
       tz = excluded.tz,
       window_start = excluded.window_start,
       window_end = excluded.window_end,
       body_json = excluded.body_json`
  ).bind(
    window.briefing_id,
    generated_at,
    CHI,
    window.start,
    window.end,
    JSON.stringify(body)
  ).run();
  return {
    briefing_id: window.briefing_id,
    generated_at,
    tz: CHI,
    window_start: window.start,
    window_end: window.end,
    body
  };
}
function buildHeadline({ finished, waiting, open, stuck, erroring, failures, chainOk }) {
  const bits = [];
  bits.push(finished === 0 ? "Nothing was marked finished yesterday." : `${finished} thing${finished === 1 ? "" : "s"} finished yesterday.`);
  bits.push(waiting === 0 ? "Nothing is waiting on you." : `${waiting} item${waiting === 1 ? " is" : "s are"} waiting on you.`);
  if (open) bits.push(`${open} policy item${open === 1 ? " is" : "s are"} still open.`);
  if (stuck) bits.push(`${stuck} workflow${stuck === 1 ? " looks" : "s look"} stuck.`);
  if (erroring) bits.push(`${erroring} agent${erroring === 1 ? " is" : "s are"} erroring or silent.`);
  if (failures) bits.push(`${failures} overnight failure${failures === 1 ? "" : "s"}.`);
  if (!chainOk) bits.push("The ledger chain does not verify.");
  return bits.join(" ");
}
async function latestBriefing(db) {
  const row = await db.prepare(
    `SELECT briefing_id, generated_at, tz, window_start, window_end, body_json, ledger_seq
       FROM briefings ORDER BY generated_at DESC LIMIT 1`
  ).first();
  if (!row) return null;
  let body = null;
  try {
    body = JSON.parse(row.body_json);
  } catch {
    body = { _raw: row.body_json };
  }
  return {
    briefing_id: row.briefing_id,
    generated_at: row.generated_at,
    tz: row.tz,
    window_start: row.window_start,
    window_end: row.window_end,
    ledger_seq: row.ledger_seq,
    body
  };
}

export { generateBriefing, latestBriefing };
