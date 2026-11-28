import { appendEvent, sha256hex } from "./ledger.js";

var ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

// Daily-ops wiring: the three businesses an ops item can belong to.
var ORGS = ["proofstream", "earnheart", "pantheon"];
async function policyMap(db) {
  const { results } = await db.prepare(
    `SELECT key, value_json FROM policy WHERE superseded_at IS NULL`
  ).all();
  const map = {};
  for (const r of results) map[r.key] = JSON.parse(r.value_json);
  return map;
}
async function loadPolicy(db) {
  const { results } = await db.prepare(
    `SELECT key, value_json, locked, version
       FROM policy
      WHERE superseded_at IS NULL`
  ).all();
  const map = {};
  for (const r of results) {
    try {
      map[r.key] = { ...JSON.parse(r.value_json), _locked: !!r.locked, _version: r.version };
    } catch {
      map[r.key] = { _raw: r.value_json, _locked: !!r.locked, _version: r.version };
    }
  }
  return map;
}
function positive(n) {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}
function stuckHours(policy) {
  const raw = policy["core.stuck_hours"];
  if (positive(raw)) return raw;
  if (raw && positive(raw.hours)) return raw.hours;
  const fallback = positive(policy["core.escalation_timeouts"]?.tier3_first_hours);
  return fallback ?? 24;
}
function healthWindows(policy) {
  const raw = policy["core.agent_health"] || {};
  return {
    healthyMinutes: positive(raw.healthy_minutes) ?? 30,
    idleHours: positive(raw.idle_hours) ?? 6,
    silentHours: positive(raw.silent_hours) ?? 24
  };
}
function listTierMaps(policy) {
  const out = [];
  for (const key of Object.keys(policy)) {
    if (!key.startsWith("tier_map.")) continue;
    const rest = key.slice("tier_map.".length);
    const dot = rest.indexOf(".");
    if (dot < 1) continue;
    out.push({
      key,
      domain: rest.slice(0, dot),
      task: rest.slice(dot + 1),
      map: policy[key]
    });
  }
  return out;
}
var DOMAIN_OWNER = {
  channel: "channel_lead",
  publishing: "operator",
  supply: "supply_fulfillment"
};
function resolveTaskSpec(policy, task, domainHint) {
  if (task === "lead_discover") {
    return {
      domain: "channel",
      owner_role: "channel_lead",
      required: [
        "gate.channel.source_compliance",
        "gate.channel.pii_scope",
        "gate.shared.restricted_molecule"
      ]
    };
  }
  let matches = listTierMaps(policy).filter((m2) => m2.task === task);
  if (domainHint) matches = matches.filter((m2) => m2.domain === domainHint);
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    return { ambiguous: matches.map((m2) => m2.domain) };
  }
  const m = matches[0];
  let owner_role = DOMAIN_OWNER[m.domain] || "principal";
  if (m.map?.sod === "not_channel_lead") owner_role = "principal";
  return { domain: m.domain, owner_role, required: [], map: m.map };
}

// Policy rows for the daily-ops task types. Installed by the Worker (not by a
// SQL migration) so that the install is recorded as a policy_changed ledger
// event, as the genesis record requires for every policy change.
var OPS_RATIONALE =
  "Daily-ops wiring (2026-11-03): Morning Brief, Jira, deploy and health-check items on the dashboard";

// key -> value. All unlocked so they can be tuned later by versioning.
var OPS_POLICY = {
  // "Does this need the principal?" no = routine, attention = look today,
  // yes = a decision only a human can make (Tier 3, Approve/Reject).
  "gate.ops.needs_decision": { verdicts: { no: 1, attention: 2, yes: 3 } },
  // Site/deploy health. Failures are Tier 2 (loud, amber) rather than Tier 3,
  // because they clear themselves when the next check passes.
  "gate.ops.health": { verdicts: { pass: 1, warn: 2, fail: 2 } },
  "tier_map.ops.brief_item": { tier: 1 },
  "tier_map.ops.jira_task": { tier: 1 },
  "tier_map.ops.notion_task": { tier: 1 },
  "tier_map.ops.deploy_record": { tier: 1 },
  "tier_map.ops.health_check": { tier: 1 }
};

// Idempotent. Returns the keys it installed (empty when already present).
async function ensureOpsPolicy(db) {
  const have = await policyMap(db);
  const missing = Object.keys(OPS_POLICY).filter((k) => !have[k]);
  if (!missing.length) return { installed: [] };
  const principal = await db.prepare(
    `SELECT holder_identity FROM roles WHERE role_id = 'principal' AND superseded_at IS NULL`
  ).first();
  const changedBy = principal?.holder_identity ?? "principal";
  const now = new Date().toISOString();
  const rows = missing.map((key) => ({
    policy_id: key,
    version: 1,
    key,
    value_json: JSON.stringify(OPS_POLICY[key]),
    locked: 0,
    effective_from: now,
    changed_by_identity: changedBy,
    change_rationale: OPS_RATIONALE
  }));
  // Ledger first: if the inserts below fail, the next run logs and retries;
  // INSERT OR IGNORE on the (policy_id, version) key keeps it idempotent.
  await appendEvent(db, {
    domain: "core",
    event_type: "policy_changed",
    subject_type: "policy",
    subject_id: "ops-wiring-v1",
    actor: "system",
    actor_identity: "deploy:chief-of-staff-dash",
    payload: {
      change: "add",
      rows,
      rows_sha256: await sha256hex(JSON.stringify(rows)),
      rationale: OPS_RATIONALE
    }
  });
  await db.batch(rows.map((r) => db.prepare(
    `INSERT OR IGNORE INTO policy (policy_id, version, key, value_json, locked,
       effective_from, changed_by_identity, change_rationale)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(r.policy_id, r.version, r.key, r.value_json, r.locked,
    r.effective_from, r.changed_by_identity, r.change_rationale)));
  return { installed: missing };
}

export { ID_RE, OPS_POLICY, ORGS, ensureOpsPolicy, healthWindows, loadPolicy, policyMap, resolveTaskSpec, stuckHours };
