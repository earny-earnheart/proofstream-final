import { HttpError, bad } from "./http.js";
import { appendEvent } from "./ledger.js";
import { ID_RE, policyMap, resolveTaskSpec, stuckHours } from "./policy.js";

var STEP_STATES = ["active", "waiting", "done", "blocked", "failed"];
async function updateWorkflowStatus(db, body) {
  if (typeof body.workflow_id !== "string" || !ID_RE.test(body.workflow_id)) bad("workflow_id required");
  if (typeof body.actor_identity !== "string" || !body.actor_identity.trim()) bad("actor_identity required");
  const wf = await db.prepare(`SELECT * FROM workflows WHERE workflow_id = ?`).bind(body.workflow_id).first();
  if (!wf) throw new HttpError(404, `no workflow ${body.workflow_id}`);
  const status = body.status || wf.status;
  if (!STEP_STATES.includes(status)) bad(`status must be one of ${STEP_STATES.join(", ")}`);
  const step = typeof body.step === "string" && body.step.trim() ? body.step.trim() : wf.current_step;
  const policy = await policyMap(db);
  const domainHint = ["channel", "publishing", "supply"].includes(wf.operation) ? wf.operation : null;
  const spec = step ? resolveTaskSpec(policy, step, domainHint) : null;
  if (spec && status === "done") {
    // Fail closed when the step name exists in several domains: use the
    // highest tier among them, so ambiguity cannot skip the approval gate.
    const domains = spec.ambiguous ? spec.ambiguous : [spec.domain];
    const tier = Math.max(...domains.map((d) => policy[`tier_map.${d}.${step}`]?.tier ?? 1));
    if (tier >= 3) {
      throw new HttpError(403, `step ${step} is tier ${tier} and needs a human approval before it can be marked done`, { tier });
    }
  }
  const now = (new Date()).toISOString();
  const note = body.note == null ? null : String(body.note).slice(0, 1e3);
  await db.prepare(
    `UPDATE workflows SET status = ?, current_step = ?, last_activity_at = ?, updated_at = ? WHERE workflow_id = ?`
  ).bind(status, step, now, now, wf.workflow_id).run();
  if (step) {
    const step_id = `${wf.workflow_id}:${crypto.randomUUID()}`.slice(0, 128);
    await db.prepare(
      `INSERT INTO workflow_steps (step_id, workflow_id, step, status, actor_identity, note, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(step_id, wf.workflow_id, step, status, body.actor_identity.trim(), note, now).run();
  }
  const ev = await appendEvent(db, {
    domain: spec?.domain || "core",
    event_type: "agent_status",
    subject_type: "workflow",
    subject_id: wf.workflow_id,
    actor: "agent",
    actor_identity: body.actor_identity.trim(),
    payload: { status, step, note, company: wf.company, operation: wf.operation, name: wf.name }
  });
  return {
    status: 200,
    body: { workflow_id: wf.workflow_id, status, current_step: step, seq: ev.seq, row_hash: ev.row_hash }
  };
}
function slugId(parts) {
  const raw = parts.filter(Boolean).join(":");
  const slug = raw.toLowerCase().replace(/[^a-z0-9._:-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 128);
  return slug || "workflow";
}
function markStuck(rows, hours, nowMs = Date.now()) {
  const cutoff = nowMs - hours * 36e5;
  return rows.map((w) => {
    const ts = Date.parse(w.last_activity_at || "");
    const terminal = w.status === "done";
    const stuck = !terminal && Number.isFinite(ts) && ts < cutoff;
    return { ...w, stuck, stuck_after_hours: hours };
  });
}
function groupWorkflows(rows) {
  const companies = new Map();
  for (const w of rows) {
    if (!companies.has(w.company)) companies.set(w.company, new Map());
    const ops = companies.get(w.company);
    if (!ops.has(w.operation)) ops.set(w.operation, []);
    ops.get(w.operation).push(w);
  }
  return [...companies.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([company, ops]) => ({
    company,
    operations: [...ops.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([operation, workflows]) => ({ operation, workflows }))
  }));
}
async function listWorkflows(db) {
  const policy = await policyMap(db);
  const hours = stuckHours(policy);
  const rows = (await db.prepare(
    `SELECT workflow_id, company, operation, name, owner_role, current_step, status,
            last_activity_at, created_at, updated_at
       FROM workflows
      ORDER BY company, operation, name`
  ).all()).results;
  const workflows = markStuck(rows, hours);
  return { stuck_hours: hours, workflows, grouped: groupWorkflows(workflows) };
}
async function recordWorkflowStep(db, body) {
  const company = typeof body.company === "string" ? body.company.trim() : "";
  const operation = typeof body.operation === "string" ? body.operation.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!company || company.length > 120) bad("company: 1-120 chars");
  if (!operation || operation.length > 120) bad("operation: 1-120 chars");
  if (!name || name.length > 200) bad("name: 1-200 chars");
  const step = typeof body.step === "string" ? body.step.trim() : "";
  if (!step || step.length > 200) bad("step: 1-200 chars");
  const status = body.status || "active";
  if (!STEP_STATES.includes(status)) bad(`status must be one of ${STEP_STATES.join(", ")}`);
  if (typeof body.actor_identity !== "string" || !body.actor_identity.trim()) bad("actor_identity required");
  const actor_identity = body.actor_identity.trim();
  const owner_role = typeof body.owner_role === "string" && body.owner_role.trim() ? body.owner_role.trim() : null;
  if (owner_role && !ID_RE.test(owner_role)) bad("owner_role is not a valid id");
  const policy = await policyMap(db);
  const domainHint = ["channel", "publishing", "supply"].includes(operation) ? operation : null;
  const spec = resolveTaskSpec(policy, step, domainHint);
  if (spec?.ambiguous) bad(`step "${step}" matches more than one domain`, { domains: spec.ambiguous });
  if (spec && status === "done") {
    const map = policy[`tier_map.${spec.domain}.${step}`];
    const tier = map?.tier ?? 1;
    if (tier >= 3) {
      throw new HttpError(403, `step ${step} is tier ${tier} and needs a human approval before it can be marked done`, {
        tier,
        hint: "send an approval_request instead of a done workflow_step"
      });
    }
  }
  const roleToUse = owner_role || spec?.owner_role || "principal";
  const role = await db.prepare(
    `SELECT role_id FROM roles WHERE role_id = ? AND superseded_at IS NULL`
  ).bind(roleToUse).first();
  if (!role) throw new HttpError(422, `unknown owner_role ${roleToUse}`);
  let workflow_id = body.workflow_id ? String(body.workflow_id) : slugId([company, operation, name]);
  if (!ID_RE.test(workflow_id)) bad("workflow_id: 1-128 chars of A-Z a-z 0-9 . _ : -");
  const note = body.note == null ? null : String(body.note).slice(0, 1e3);
  const now = (new Date()).toISOString();
  const existing = await db.prepare(`SELECT workflow_id, created_at FROM workflows WHERE workflow_id = ?`).bind(workflow_id).first();
  if (!existing) {
    await db.prepare(
      `INSERT INTO workflows (
         workflow_id, company, operation, name, owner_role, current_step, status,
         last_activity_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(workflow_id, company, operation, name, roleToUse, step, status, now, now, now).run();
  } else {
    await db.prepare(
      `UPDATE workflows
          SET company = ?, operation = ?, name = ?, owner_role = ?, current_step = ?,
              status = ?, last_activity_at = ?, updated_at = ?
        WHERE workflow_id = ?`
    ).bind(company, operation, name, roleToUse, step, status, now, now, workflow_id).run();
  }
  const step_id = `${workflow_id}:${crypto.randomUUID()}`.slice(0, 128);
  await db.prepare(
    `INSERT INTO workflow_steps (step_id, workflow_id, step, status, actor_identity, note, ts)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(step_id, workflow_id, step, status, actor_identity, note, now).run();
  const ev = await appendEvent(db, {
    domain: spec?.domain || "core",
    event_type: "workflow_step",
    subject_type: "workflow",
    subject_id: workflow_id,
    actor: "agent",
    actor_identity,
    payload: { company, operation, name, step, status, note, owner_role: roleToUse }
  });
  const hours = stuckHours(policy);
  return {
    status: existing ? 200 : 201,
    body: {
      workflow_id,
      step_id,
      seq: ev.seq,
      row_hash: ev.row_hash,
      status,
      current_step: step,
      owner_role: roleToUse,
      company,
      operation,
      stuck: false,
      stuck_after_hours: hours,
      tier: spec && !spec.ambiguous ? policy[`tier_map.${spec.domain}.${step}`]?.tier ?? null : null
    }
  };
}

export { listWorkflows, markStuck, recordWorkflowStep, updateWorkflowStatus };
