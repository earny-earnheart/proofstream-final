import { HttpError, bad } from "./http.js";
import { appendEvent } from "./ledger.js";
import { ID_RE, healthWindows, policyMap } from "./policy.js";

function deriveHealth(agent, nowMs, windows) {
  const checkin = Date.parse(agent.last_checkin_at || "");
  const okAt = Date.parse(agent.last_ok_at || "");
  const errAt = Date.parse(agent.last_error_at || "");
  const silentMs = windows.silentHours * 36e5;
  const idleMs = windows.idleHours * 36e5;
  const healthyMs = windows.healthyMinutes * 6e4;
  const errorFresh = Number.isFinite(errAt) && nowMs - errAt <= silentMs;
  const errorIsCurrent = errorFresh && (!Number.isFinite(okAt) || errAt >= okAt);
  if (errorIsCurrent) return "erroring";
  if (!Number.isFinite(checkin) || nowMs - checkin > silentMs) return "silent";
  const hasWork = typeof agent.current_work === "string" && agent.current_work.trim().length > 0;
  if (agent.reported_status === "idle" || !hasWork || nowMs - checkin > idleMs) return "idle";
  if (nowMs - checkin <= healthyMs) return "healthy";
  return "idle";
}
async function upsertAgent(db, fields) {
  const existing = await db.prepare(`SELECT agent_id FROM agents WHERE agent_id = ?`).bind(fields.agent_id).first();
  if (!existing) {
    await db.prepare(
      `INSERT INTO agents (
         agent_id, name, kind, company, operation, last_checkin_at, last_ok_at,
         last_error_at, last_error, current_work, reported_status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      fields.agent_id,
      fields.name,
      fields.kind,
      fields.company,
      fields.operation,
      fields.last_checkin_at,
      fields.last_ok_at,
      fields.last_error_at,
      fields.last_error,
      fields.current_work,
      fields.reported_status,
      fields.updated_at
    ).run();
    return;
  }
  await db.prepare(
    `UPDATE agents SET
       name = ?, kind = ?, company = COALESCE(?, company), operation = COALESCE(?, operation),
       last_checkin_at = ?, last_ok_at = ?, last_error_at = ?, last_error = ?,
       current_work = ?, reported_status = ?, updated_at = ?
     WHERE agent_id = ?`
  ).bind(
    fields.name,
    fields.kind,
    fields.company,
    fields.operation,
    fields.last_checkin_at,
    fields.last_ok_at,
    fields.last_error_at,
    fields.last_error,
    fields.current_work,
    fields.reported_status,
    fields.updated_at,
    fields.agent_id
  ).run();
}
function requireId(value, field) {
  if (typeof value !== "string" || !ID_RE.test(value)) bad(`${field}: 1-128 chars of A-Z a-z 0-9 . _ : -`);
  return value;
}
function requireActor(body) {
  if (typeof body.actor_identity !== "string" || !body.actor_identity.trim()) bad("actor_identity required");
  return body.actor_identity.trim();
}
async function recordHeartbeat(db, body) {
  const agent_id = requireId(body.agent_id, "agent_id");
  const actor_identity = requireActor(body);
  const now = (new Date()).toISOString();
  const prev = await db.prepare(`SELECT * FROM agents WHERE agent_id = ?`).bind(agent_id).first();
  const status = body.status || "ok";
  if (!["ok", "idle", "error"].includes(status)) bad('status must be "ok", "idle", or "error"');
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 200) : prev?.name || agent_id;
  const kind = body.kind || prev?.kind || "agent";
  if (!["agent", "bot"].includes(kind)) bad('kind must be "agent" or "bot"');
  const company = typeof body.company === "string" ? body.company.trim().slice(0, 120) : prev?.company ?? null;
  const operation = typeof body.operation === "string" ? body.operation.trim().slice(0, 120) : prev?.operation ?? null;
  let current_work = prev?.current_work ?? null;
  if (body.current_work === null) current_work = null;
  else if (typeof body.current_work === "string") current_work = body.current_work.trim().slice(0, 500) || null;
  const isError = status === "error";
  const message = typeof body.message === "string" ? body.message.slice(0, 1e3) : typeof body.note === "string" ? body.note.slice(0, 1e3) : null;
  const fields = {
    agent_id,
    name,
    kind,
    company,
    operation,
    last_checkin_at: now,
    last_ok_at: isError ? prev?.last_ok_at ?? null : now,
    last_error_at: isError ? now : prev?.last_error_at ?? null,
    last_error: isError ? message || "error" : prev?.last_error ?? null,
    current_work: isError ? current_work : current_work,
    reported_status: status,
    updated_at: now
  };
  await upsertAgent(db, fields);
  const event_type = body.type === "status" ? "agent_status" : "agent_heartbeat";
  const ev = await appendEvent(db, {
    domain: "core",
    event_type,
    subject_type: "agent",
    subject_id: agent_id,
    actor: "agent",
    actor_identity,
    payload: {
      status,
      name,
      kind,
      company,
      operation,
      current_work: fields.current_work,
      message
    }
  });
  const policy = await policyMap(db);
  const health = deriveHealth(fields, Date.now(), healthWindows(policy));
  return {
    status: 201,
    body: { agent_id, health, reported_status: status, seq: ev.seq, row_hash: ev.row_hash, current_work: fields.current_work }
  };
}
async function recordError(db, body) {
  const actor_identity = requireActor(body);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 2e3) bad("message: 1-2000 chars");
  const now = (new Date()).toISOString();
  let agent_id = null;
  if (body.agent_id != null) {
    agent_id = requireId(body.agent_id, "agent_id");
    const prev = await db.prepare(`SELECT * FROM agents WHERE agent_id = ?`).bind(agent_id).first();
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 200) : prev?.name || agent_id;
    await upsertAgent(db, {
      agent_id,
      name,
      kind: body.kind === "bot" ? "bot" : prev?.kind || "agent",
      company: typeof body.company === "string" ? body.company.trim().slice(0, 120) : prev?.company ?? null,
      operation: typeof body.operation === "string" ? body.operation.trim().slice(0, 120) : prev?.operation ?? null,
      last_checkin_at: prev?.last_checkin_at ?? null,
      last_ok_at: prev?.last_ok_at ?? null,
      last_error_at: now,
      last_error: message,
      current_work: prev?.current_work ?? null,
      reported_status: "error",
      updated_at: now
    });
  }
  let workflow_id = null;
  if (body.workflow_id != null) {
    workflow_id = requireId(body.workflow_id, "workflow_id");
    const wf = await db.prepare(`SELECT workflow_id FROM workflows WHERE workflow_id = ?`).bind(workflow_id).first();
    if (!wf) throw new HttpError(404, `no workflow ${workflow_id}`);
    await db.prepare(
      `UPDATE workflows SET status = 'failed', last_activity_at = ?, updated_at = ? WHERE workflow_id = ?`
    ).bind(now, now, workflow_id).run();
  }
  if (!agent_id && !workflow_id) bad("error events need agent_id or workflow_id");
  const ev = await appendEvent(db, {
    domain: "core",
    event_type: "error",
    subject_type: agent_id ? "agent" : "workflow",
    subject_id: agent_id || workflow_id,
    actor: "agent",
    actor_identity,
    payload: {
      message,
      agent_id,
      workflow_id,
      company: body.company ?? null,
      operation: body.operation ?? null
    }
  });
  return { status: 201, body: { seq: ev.seq, row_hash: ev.row_hash, agent_id, workflow_id, recorded: true } };
}
async function listAgents(db) {
  const policy = await policyMap(db);
  const windows = healthWindows(policy);
  const now = Date.now();
  const rows = (await db.prepare(
    `SELECT agent_id, name, kind, company, operation, last_checkin_at, last_ok_at,
            last_error_at, last_error, current_work, reported_status, updated_at
       FROM agents ORDER BY company, name`
  ).all()).results;
  return {
    windows,
    agents: rows.map((a) => ({ ...a, health: deriveHealth(a, now, windows) }))
  };
}

export { deriveHealth, listAgents, recordError, recordHeartbeat };
