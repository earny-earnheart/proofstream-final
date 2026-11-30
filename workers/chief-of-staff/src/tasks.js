import { HttpError, bad } from "./http.js";
import { appendEvent } from "./ledger.js";
import { ID_RE } from "./policy.js";

var OPEN_FOR_PROGRESS = ["claimed", "in_progress"];
function requireActor(body, fallback) {
  const actor = body.actor_identity || fallback;
  if (typeof actor !== "string" || !actor.trim()) bad("actor_identity required");
  return actor.trim();
}
function clip(value, max, field) {
  if (typeof value !== "string" || !value.trim()) bad(`${field} required`);
  if (value.length > max) bad(`${field} over ${max} chars`);
  return value.trim();
}
async function writeTaskEvent(db, task, event_type, actor, actor_identity, extra = {}) {
  return appendEvent(db, {
    domain: "core",
    event_type,
    subject_type: "agent_task",
    subject_id: task.task_id,
    actor,
    actor_identity,
    payload: {
      status: task.status,
      title: task.title,
      agent_id: task.agent_id,
      company: task.company,
      operation: task.operation,
      ...extra
    }
  });
}
async function createAgentTask(db, body, { actor = "human" } = {}) {
  const title = clip(body.title, 500, "title");
  const actor_identity = requireActor(body, actor === "human" ? "dashboard" : null);
  let agent_id = null;
  if (body.agent_id != null && body.agent_id !== "") {
    if (typeof body.agent_id !== "string" || !ID_RE.test(body.agent_id)) bad("agent_id: 1-128 chars of A-Z a-z 0-9 . _ : -");
    agent_id = body.agent_id;
  }
  const company = typeof body.company === "string" && body.company.trim() ? body.company.trim().slice(0, 120) : null;
  const operation = typeof body.operation === "string" && body.operation.trim() ? body.operation.trim().slice(0, 120) : null;
  const detail = body.detail ?? body.payload ?? null;
  if (detail != null && (typeof detail !== "object" || Array.isArray(detail))) bad("detail must be an object");
  const detail_json = detail ? JSON.stringify(detail) : null;
  if (detail_json && detail_json.length > 16384) bad("detail over 16 KB");
  const task_id = body.task_id || `task:${crypto.randomUUID()}`;
  if (!ID_RE.test(task_id)) bad("task_id: 1-128 chars of A-Z a-z 0-9 . _ : -");
  const now = (new Date()).toISOString();
  const existing = await db.prepare(`SELECT task_id, status FROM agent_tasks WHERE task_id = ?`).bind(task_id).first();
  if (existing) return { status: 200, body: { duplicate: true, ...await getTask(db, task_id) } };
  const task = {
    task_id,
    agent_id,
    company,
    operation,
    title,
    status: "pending"
  };
  const ev = await writeTaskEvent(db, task, "task_created", actor, actor_identity, { detail });
  await db.prepare(
    `INSERT INTO agent_tasks (
       task_id, agent_id, company, operation, title, detail_json, status,
       created_by, claimed_by, progress_note, error, created_at, updated_at, completed_at, last_seq
     ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL, NULL, ?, ?, NULL, ?)`
  ).bind(
    task_id,
    agent_id,
    company,
    operation,
    title,
    detail_json,
    actor_identity,
    now,
    now,
    ev.seq
  ).run();
  return {
    status: 201,
    body: { task_id, status: "pending", seq: ev.seq, row_hash: ev.row_hash, duplicate: false, agent_id, title }
  };
}
async function getTask(db, task_id) {
  return db.prepare(
    `SELECT task_id, agent_id, company, operation, title, status, created_by, claimed_by,
            progress_note, error, created_at, updated_at, completed_at, last_seq
       FROM agent_tasks WHERE task_id = ?`
  ).bind(task_id).first();
}
async function listAgentTasks(db, { agent_id, status = "pending" } = {}) {
  if (!agent_id || !ID_RE.test(agent_id)) bad("agent_id required");
  const allowed = ["pending", "claimed", "in_progress", "done", "failed", "open"];
  if (!allowed.includes(status)) bad(`status must be one of ${allowed.join(", ")}`);
  let sql;
  let binds;
  if (status === "pending") {
    sql = `SELECT * FROM agent_tasks
            WHERE status = 'pending' AND (agent_id IS NULL OR agent_id = ?)
            ORDER BY created_at ASC LIMIT 100`;
    binds = [agent_id];
  } else if (status === "open") {
    sql = `SELECT * FROM agent_tasks
            WHERE status IN ('pending', 'claimed', 'in_progress')
              AND (agent_id IS NULL OR agent_id = ? OR claimed_by = ?)
            ORDER BY updated_at DESC LIMIT 100`;
    binds = [agent_id, agent_id];
  } else {
    sql = `SELECT * FROM agent_tasks
            WHERE status = ? AND (agent_id IS NULL OR agent_id = ? OR claimed_by = ?)
            ORDER BY updated_at DESC LIMIT 100`;
    binds = [status, agent_id, agent_id];
  }
  const rows = (await db.prepare(sql).bind(...binds).all()).results;
  return { agent_id, status, tasks: rows };
}
async function listAllTasks(db) {
  const rows = (await db.prepare(
    `SELECT task_id, agent_id, company, operation, title, status, created_by, claimed_by,
            progress_note, error, created_at, updated_at, completed_at, last_seq
       FROM agent_tasks
      ORDER BY CASE status
        WHEN 'in_progress' THEN 0
        WHEN 'claimed' THEN 1
        WHEN 'pending' THEN 2
        WHEN 'failed' THEN 3
        ELSE 4 END, updated_at DESC
      LIMIT 200`
  ).all()).results;
  return rows;
}
async function loadMutable(db, task_id, agent_id) {
  if (!ID_RE.test(task_id)) bad("task_id required");
  if (!agent_id || !ID_RE.test(agent_id)) bad("agent_id required");
  const task = await db.prepare(`SELECT * FROM agent_tasks WHERE task_id = ?`).bind(task_id).first();
  if (!task) throw new HttpError(404, `no task ${task_id}`);
  return task;
}
async function claimTask(db, task_id, body) {
  const agent_id = body.agent_id;
  const task = await loadMutable(db, task_id, agent_id);
  const actor_identity = requireActor(body, agent_id);
  if (task.status === "claimed" || task.status === "in_progress") {
    if (task.claimed_by === agent_id) return { status: 200, body: { duplicate: true, ...await publicTask(task) } };
    throw new HttpError(409, `task is already ${task.status} by ${task.claimed_by}`);
  }
  if (task.status !== "pending") throw new HttpError(409, `task is ${task.status} and cannot be claimed`);
  if (task.agent_id && task.agent_id !== agent_id) throw new HttpError(403, "task is assigned to a different agent");
  const now = (new Date()).toISOString();
  const next = { ...task, status: "claimed", agent_id: task.agent_id || agent_id, claimed_by: agent_id };
  const ev = await writeTaskEvent(db, next, "task_claimed", "agent", actor_identity);
  await db.prepare(
    `UPDATE agent_tasks
        SET status = 'claimed', claimed_by = ?, agent_id = COALESCE(agent_id, ?), updated_at = ?, last_seq = ?
      WHERE task_id = ? AND status = 'pending'`
  ).bind(agent_id, agent_id, now, ev.seq, task_id).run();
  return { status: 200, body: { duplicate: false, seq: ev.seq, row_hash: ev.row_hash, task_id, status: "claimed", claimed_by: agent_id } };
}
async function progressTask(db, task_id, body) {
  const agent_id = body.agent_id;
  const task = await loadMutable(db, task_id, agent_id);
  const actor_identity = requireActor(body, agent_id);
  if (!OPEN_FOR_PROGRESS.includes(task.status)) throw new HttpError(409, `task is ${task.status}; claim it before posting progress`);
  if (task.claimed_by !== agent_id) throw new HttpError(403, "only the claiming agent can post progress");
  const note = typeof body.note === "string" ? body.note.slice(0, 1e3) : "";
  if (!note.trim()) bad("note required");
  const now = (new Date()).toISOString();
  const current_work = typeof body.current_work === "string" ? body.current_work.slice(0, 500) : note.slice(0, 500);
  const next = { ...task, status: "in_progress" };
  const ev = await writeTaskEvent(db, next, "task_progress", "agent", actor_identity, { note });
  await db.prepare(
    `UPDATE agent_tasks SET status = 'in_progress', progress_note = ?, updated_at = ?, last_seq = ? WHERE task_id = ?`
  ).bind(note, now, ev.seq, task_id).run();
  await db.prepare(
    `UPDATE agents SET current_work = ?, updated_at = ? WHERE agent_id = ?`
  ).bind(current_work, now, agent_id).run();
  return { status: 200, body: { seq: ev.seq, row_hash: ev.row_hash, task_id, status: "in_progress", note } };
}
async function completeTask(db, task_id, body) {
  return finishTask(db, task_id, body, "done");
}
async function failTask(db, task_id, body) {
  return finishTask(db, task_id, body, "failed");
}
async function finishTask(db, task_id, body, status) {
  const agent_id = body.agent_id;
  const task = await loadMutable(db, task_id, agent_id);
  const actor_identity = requireActor(body, agent_id);
  if (task.status === status && task.claimed_by === agent_id) {
    return { status: 200, body: { duplicate: true, ...await publicTask(task) } };
  }
  if (!OPEN_FOR_PROGRESS.includes(task.status)) throw new HttpError(409, `task is ${task.status} and cannot be ${status === "done" ? "completed" : "failed"}`);
  if (task.claimed_by !== agent_id) throw new HttpError(403, "only the claiming agent can finish this task");
  const note = body.note == null ? null : String(body.note).slice(0, 1e3);
  const error = status === "failed" ? clip(body.error || body.message || note || "", 1e3, "error") : null;
  const now = (new Date()).toISOString();
  const next = { ...task, status };
  const event_type = status === "done" ? "task_completed" : "task_failed";
  const ev = await writeTaskEvent(db, next, event_type, "agent", actor_identity, { note, error });
  await db.prepare(
    `UPDATE agent_tasks
        SET status = ?, progress_note = COALESCE(?, progress_note), error = ?, updated_at = ?, completed_at = ?, last_seq = ?
      WHERE task_id = ?`
  ).bind(status, note, error, now, now, ev.seq, task_id).run();
  if (status === "failed") {
    await db.prepare(
      `UPDATE agents SET last_error_at = ?, last_error = ?, reported_status = 'error', current_work = NULL, updated_at = ? WHERE agent_id = ?`
    ).bind(now, error, now, agent_id).run();
  } else {
    await db.prepare(
      `UPDATE agents SET current_work = NULL, updated_at = ? WHERE agent_id = ? AND current_work IS NOT NULL`
    ).bind(now, agent_id).run();
  }
  return { status: 200, body: { duplicate: false, seq: ev.seq, row_hash: ev.row_hash, task_id, status, completed_at: now, error } };
}
function publicTask(task) {
  return {
    task_id: task.task_id,
    status: task.status,
    title: task.title,
    agent_id: task.agent_id,
    claimed_by: task.claimed_by
  };
}

export { claimTask, completeTask, createAgentTask, failTask, listAgentTasks, listAllTasks, progressTask };
