var PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chief of Staff</title>
<style>
  :root {
    --bg:#101114; --panel:#181a21; --line:#2c2e38;
    --txt:#f3f1ea; --dim:#9b97a8;
    --brief:#211c16; --brief-line:#4a3d2a; --gold:#e6c27a;
    --t3:#ef6b6b; --t2:#e2a53a; --t1:#46c07a; --lock:#b7a6f5;
    --idle:#e2b15a; --silent:#8e8a9c; --err:#ef6b6b;
    --ok:#46c07a;
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--txt);
    font:15px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  header.top { padding:18px 20px 14px; border-bottom:1px solid var(--line);
    display:flex; justify-content:space-between; gap:12px; align-items:flex-end; flex-wrap:wrap; }
  h1 { font-size:22px; margin:0; letter-spacing:-0.03em; font-weight:650; }
  h1 span { color:var(--gold); font-weight:550; }
  .meta { color:var(--dim); font-size:12px; }
  main { padding:18px 20px 48px; max-width:1100px; margin:0 auto; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(120px,1fr)); gap:10px; margin:16px 0 22px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:12px 14px; }
  .card .n { font-size:26px; font-weight:640; letter-spacing:-0.03em; }
  .card .l { color:var(--dim); font-size:11px; text-transform:uppercase; letter-spacing:0.06em; margin-top:2px; }
  .t3 .n { color:var(--t3); } .t2 .n { color:var(--t2); } .t1 .n { color:var(--t1); }
  section { margin:0 0 26px; }
  h2 { font-size:12px; text-transform:uppercase; letter-spacing:0.08em; color:var(--dim); margin:0 0 10px; font-weight:650; }
  .brief { background:var(--brief); border:1px solid var(--brief-line); border-radius:16px; padding:16px; margin-bottom:26px; }
  .brief-top { display:flex; justify-content:space-between; gap:10px; align-items:center; flex-wrap:wrap; }
  .brief h2 { color:var(--gold); margin:0; }
  .headline { font-size:17px; line-height:1.4; margin:12px 0 14px; }
  .brief-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:10px; }
  .brief-grid article { background:rgba(0,0,0,.22); border-radius:12px; padding:12px; min-height:120px; }
  .brief-grid h3 { margin:0 0 8px; font-size:13px; color:var(--gold); font-weight:650; }
  .brief-grid ul, .plain { margin:0; padding-left:18px; }
  .brief-grid li, .plain li { margin:0 0 6px; }
  button, .btn { appearance:none; border:0; border-radius:10px; padding:10px 14px; min-height:44px;
    font:600 14px/1 ui-sans-serif, system-ui, sans-serif; cursor:pointer; color:#fff; background:#2f6f4e; }
  button.ghost { background:transparent; color:var(--gold); border:1px solid var(--brief-line); }
  button.danger { background:#7d2e36; }
  button:disabled { opacity:.55; cursor:wait; }
  .row { display:flex; gap:8px; flex-wrap:wrap; }
  .item, .agent, .wf { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:12px 14px; margin:0 0 10px; }
  .item h3, .agent h3, .wf h3 { margin:0 0 4px; font-size:15px; }
  .sub { color:var(--dim); font-size:13px; margin:0 0 8px; }
  .item h3 a { color:inherit; text-decoration:underline; text-decoration-color:var(--line); text-underline-offset:3px; }
  label { display:block; font-size:12px; color:var(--dim); margin:8px 0 4px; }
  input, select { width:100%; background:#101114; color:var(--txt); border:1px solid var(--line);
    border-radius:10px; padding:10px 12px; min-height:44px; font:15px/1.3 ui-sans-serif, system-ui, sans-serif; }
  form.task { display:grid; grid-template-columns:1.4fr .8fr .8fr .7fr auto; gap:8px; align-items:end; margin-bottom:12px; }
  form.task label { margin:0 0 4px; }
  .pill { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; letter-spacing:.02em; }
  .p3 { background:rgba(239,107,107,.16); color:var(--t3); }
  .p2 { background:rgba(226,165,58,.16); color:var(--t2); }
  .p1 { background:rgba(70,192,122,.16); color:var(--t1); }
  .healthy { background:rgba(70,192,122,.16); color:var(--ok); }
  .idle { background:rgba(226,177,90,.16); color:var(--idle); }
  .erroring { background:rgba(239,107,107,.16); color:var(--err); }
  .silent { background:rgba(142,138,156,.16); color:var(--silent); }
  .stuck { background:rgba(239,107,107,.16); color:var(--t3); }
  .plock { background:rgba(183,166,245,.16); color:var(--lock); }
  .over { color:var(--t3); font-weight:700; }
  .empty { color:var(--dim); padding:14px; background:var(--panel); border:1px dashed var(--line); border-radius:12px; }
  .ok { color:var(--ok); } .bad { color:var(--t3); }
  code { font:12px ui-monospace, monospace; color:var(--dim); word-break:break-all; }
  table { width:100%; border-collapse:collapse; background:var(--panel); border:1px solid var(--line); border-radius:12px; overflow:hidden; }
  th { text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); padding:8px 12px; border-bottom:1px solid var(--line); }
  td { padding:8px 12px; border-bottom:1px solid var(--line); vertical-align:top; }
  tr:last-child td { border-bottom:none; }
  .company { margin:14px 0 6px; font-size:16px; }
  .op { margin:8px 0 6px; color:var(--dim); font-size:12px; text-transform:uppercase; letter-spacing:.06em; }
  .cycle { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:8px; }
  .slot { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:8px 10px; font-size:12px; }
  .slot b { display:block; font-size:13px; }
  .msg { min-height:1.2em; color:var(--gold); font-size:13px; margin:8px 0 0; }
  .banner { background:#3a2424; color:#ffd2d2; padding:10px 12px; border-radius:10px; margin-bottom:12px; }
  @media (max-width: 800px) {
    form.task { grid-template-columns:1fr; }
    main { padding:14px 12px 36px; }
    h1 { font-size:20px; }
    .brief-grid { grid-template-columns:1fr; }
    table { display:block; overflow-x:auto; }
  }
</style>
</head>
<body>
<header class="top">
  <div>
    <h1>Chief of Staff <span>morning</span></h1>
    <div class="meta" id="meta">Loading the day\u2026</div>
  </div>
  <div class="row">
    <button class="ghost" id="sync" type="button">Sync now</button>
    <button class="ghost" id="regen" type="button">Regenerate briefing</button>
  </div>
</header>
<main>
  <div id="banner"></div>
  <div class="cards" id="cards"></div>
  <div id="briefing"></div>
  <section>
    <h2>Today</h2>
    <p class="meta" id="sync-meta"></p>
    <div id="today"></div>
  </section>
  <section>
    <h2>Approvals</h2>
    <div id="approvals"></div>
  </section>
  <section>
    <h2>Workflows</h2>
    <div id="workflows"></div>
  </section>
  <section>
    <h2>Agents</h2>
    <form class="task" id="task-form">
      <div><label for="title">Send a task</label><input id="title" name="title" required maxlength="500" placeholder="What should they pick up?"></div>
      <div><label for="agent_id">Agent</label><select id="agent_id" name="agent_id"><option value="">Any agent</option></select></div>
      <div><label for="company">Company</label><input id="company" name="company" maxlength="120" placeholder="Primal Peptides" list="company-list"></div>
      <div><label for="operation">Operation</label><input id="operation" name="operation" maxlength="120" placeholder="channel"></div>
      <button type="submit">Send task</button>
    </form>
    <datalist id="company-list"></datalist>
    <p class="msg" id="task-msg"></p>
    <div id="agents"></div>
  </section>
  <section>
    <h2>Task queue</h2>
    <div id="tasks"></div>
  </section>
  <section><h2>Reversal windows</h2><div id="rev"></div></section>
  <section><h2>Quarantine</h2><div id="quar"></div></section>
  <section><h2>Daily cycle</h2><div class="cycle" id="cycle"></div></section>
  <section><h2>Roles</h2><div id="roles"></div></section>
  <section><h2>Locked policy</h2><div id="locked"></div></section>
  <section><h2>Recent ledger</h2><div id="ledger"></div></section>
</main>
<script>
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const empty = (m) => '<div class="empty">' + esc(m) + "</div>";
let principal = { role: "principal", identity: "" };
let busy = false;
let forcePaint = false;

function when(iso, tz) {
  if (!iso) return "\u2014";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
function paint(id, html) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!forcePaint && el.contains(document.activeElement)) return;
  el.innerHTML = html;
}
function pill(cls, text) { return '<span class="pill ' + cls + '">' + esc(text) + "</span>"; }
function li(items, render) {
  if (!items || !items.length) return "<p class=\\"sub\\">None.</p>";
  return "<ul>" + items.map(render).join("") + "</ul>";
}

function renderBriefing(d) {
  const b = d.briefing;
  if (!b) {
    return '<div class="brief"><div class="brief-top"><h2>Morning briefing</h2></div>' +
      empty("No briefing stored yet. The 7:00 UTC job writes one each morning. Regenerate if you want it now.") + "</div>";
  }
  const body = b.body || {};
  const fin = body.finished_yesterday || { queue: [], tasks: [], steps: [] };
  const finished = []
    .concat((fin.queue || []).map((q) => q.task + " (" + q.state + ")"))
    .concat((fin.tasks || []).map((t) => t.title))
    .concat((fin.steps || []).map((s) => (s.name || s.workflow_id) + " \xB7 " + s.step));
  const open = body.open || {};
  const left = body.left_off || { workflows: [], agents: [] };
  const waiting = body.waiting_on_owner || [];
  const fails = body.overnight_failures || [];
  return '<div class="brief"><div class="brief-top"><h2>Morning briefing</h2><span class="meta">' +
    esc(when(b.generated_at, d.tz)) + " \xB7 " + esc(b.briefing_id) + "</span></div>" +
    '<p class="headline">' + esc(body.headline || "") + "</p>" +
    '<div class="brief-grid">' +
    "<article><h3>Finished yesterday</h3>" + (finished.length ? "<ul>" + finished.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : '<p class="sub">Nothing closed yesterday.</p>') + "</article>" +
    "<article><h3>Still open</h3>" +
      '<p class="sub">' + (open.queue || []).length + " policy \xB7 " + (open.workflows || []).length + " workflows \xB7 " + (open.tasks || []).length + " agent tasks</p>" +
      li((open.queue || []).slice(0, 5), (q) => "<li>" + esc(q.task) + " \xB7 " + pill("p" + q.tier, "T" + q.tier) + "</li>") +
    "</article>" +
    "<article><h3>Where you left off</h3>" +
      li((left.workflows || []).slice(0, 4), (w) => "<li>" + esc(w.company) + " / " + esc(w.name) + " \xB7 " + esc(w.current_step || "\u2014") + " \xB7 " + esc(when(w.last_activity_at, d.tz)) + (w.stuck ? " " + pill("stuck", "stuck") : "") + "</li>") +
      li((left.agents || []).slice(0, 4), (a) => "<li>" + esc(a.name) + " " + pill(a.health, a.health) + " \xB7 " + esc(a.current_work || "no current work") + "</li>") +
    "</article>" +
    "<article><h3>Waiting on you</h3>" +
      (waiting.length ? "<ul>" + waiting.map((q) => "<li>" + esc(q.task) + "</li>").join("") + "</ul>" : '<p class="sub">Nothing needs your decision.</p>') +
    "</article>" +
    "<article><h3>Overnight</h3>" +
      (fails.length ? "<ul>" + fails.map((f) => "<li>" + esc(f.message) + "</li>").join("") + "</ul>" : '<p class="sub">No overnight failures.</p>') +
    "</article></div></div>";
}

function renderApprovals(d) {
  const rows = d.approvals || [];
  if (!rows.length) return empty("No human decisions waiting. Tier 3 items show up here.");
  return rows.map((q) => {
    const gates = (q.verdicts || []).map((v) => "<li>" + esc(v.gate) + " \xB7 " + esc(v.verdict) + " \xB7 tier " + esc(v.tier_implied) + "</li>").join("");
    const rev = q.reversal ? '<p class="sub">Reversal window still open until ' + esc(when(q.reversal.window_closes_at, d.tz)) + ".</p>" : "";
    return '<article class="item"><h3>' + pill("p3", "Tier " + q.tier) + " " + esc(q.task) + "</h3>" +
      '<p class="sub">' + esc(q.domain) + " \xB7 " + esc(q.owner_role) + " \xB7 " +
      (q.overdue ? '<span class="over">overdue</span>' : esc((q.hoursLeft ?? "\u2014") + "h left")) +
      (q.task_type ? " \xB7 " + esc(q.task_type) : "") + "</p>" +
      '<p class="sub">' + esc(q.tier_reason) + "</p>" +
      (gates ? "<ul>" + gates + "</ul>" : "") + rev +
      '<label for="note-' + esc(q.item_id) + '">Note, optional</label>' +
      '<input id="note-' + esc(q.item_id) + '" data-note="' + esc(q.item_id) + '" maxlength="1000" placeholder="Why this decision">' +
      '<div class="row" style="margin-top:8px">' +
      '<button type="button" data-decision="approve" data-item="' + esc(q.item_id) + '">Approve</button>' +
      '<button type="button" class="danger" data-decision="reject" data-item="' + esc(q.item_id) + '">Reject</button>' +
      "</div></article>";
  }).join("");
}

// Open Tier 1-2 queue items (Tier 3 waits in Approvals). Daily-ops items carry
// org / source / ref_url from the Morning Brief, Jira, health and deploy syncs.
function renderToday(d) {
  const rows = (d.queue || []).filter((q) => q.tier < 3);
  if (!rows.length) return empty("Nothing open below Tier 3. Sync now pulls the Morning Brief, Jira and site health.");
  return rows.map((q) => {
    const title = q.ref_url && q.ref_url.indexOf("https://") === 0
      ? '<a href="' + esc(q.ref_url) + '" target="_blank" rel="noopener noreferrer">' + esc(q.task) + "</a>"
      : esc(q.task);
    const bits = [q.org || q.domain, q.source, q.state === "escalated" ? "escalated" : null,
      q.quarantined ? "quarantined" : null].filter(Boolean).map(esc);
    bits.push(q.overdue ? '<span class="over">overdue</span>' : esc((q.hoursLeft ?? "\u2014") + "h left"));
    return '<article class="item"><h3>' + pill("p" + q.tier, "Tier " + q.tier) + " " + title + "</h3>" +
      '<p class="sub">' + bits.join(" \xB7 ") + "</p></article>";
  }).join("");
}

function renderSyncMeta(d) {
  const s = d.latest_sync;
  if (!s) return "No daily sync recorded yet. It runs at 08:30 Chicago, or press Sync now.";
  const part = (name, x) => {
    if (!x) return name + " \u2014";
    if (x.ok) return name + " ok";
    return name + (x.skipped ? " off" : " failed");
  };
  const health = s.health && s.health.results
    ? "health " + s.health.results.filter((r) => r.verdict === "pass").length + "/" + s.health.results.length + " up"
    : part("health", s.health);
  return "Last sync " + when(s.ts, d.tz) + " \xB7 " + [health, part("brief", s.brief), part("jira", s.jira)].join(" \xB7 ");
}

function renderWorkflows(d) {
  const grouped = (d.workflows && d.workflows.grouped) || [];
  const hours = (d.workflows && d.workflows.stuck_hours) || d.policy.stuckHours;
  if (!grouped.length) return empty("No workflows yet. Agents post workflow_step events to open one.");
  let html = '<p class="sub">Stuck means no activity for ' + esc(hours) + " hours. That threshold is policy core.stuck_hours, or the tier-3 escalation timeout if that key is absent.</p>";
  for (const company of grouped) {
    html += '<h3 class="company">' + esc(company.company) + "</h3>";
    for (const op of company.operations) {
      html += '<div class="op">' + esc(op.operation) + "</div>";
      for (const w of op.workflows) {
        html += '<article class="wf"><h3>' + esc(w.name) + " " +
          (w.stuck ? pill("stuck", "stuck") : pill("p1", w.status)) + "</h3>" +
          '<p class="sub">Owner ' + esc(w.owner_role) + " \xB7 step " + esc(w.current_step || "\u2014") +
          " \xB7 " + esc(w.status) + " \xB7 last " + esc(when(w.last_activity_at, d.tz)) + "</p></article>";
      }
    }
  }
  return html;
}

function renderAgents(d) {
  const agents = (d.agents && d.agents.agents) || [];
  const sel = document.getElementById("agent_id");
  if (sel && document.activeElement !== sel) {
    const current = sel.value;
    const opts = '<option value="">Any agent</option>' + agents.map((a) =>
      '<option value="' + esc(a.agent_id) + '">' + esc(a.name) + "</option>").join("");
    sel.innerHTML = opts;
    sel.value = current;
  }
  const companies = [...new Set(agents.map((a) => a.company).concat(((d.workflows && d.workflows.workflows) || []).map((w) => w.company)).filter(Boolean))];
  const list = document.getElementById("company-list");
  if (list) list.innerHTML = companies.map((c) => '<option value="' + esc(c) + '"></option>').join("");
  if (!agents.length) return empty("No agents have checked in. A heartbeat on /api/events creates one.");
  return agents.map((a) =>
    '<article class="agent"><h3>' + esc(a.name) + " " + pill(a.health, a.health) + " " + pill("plock", a.kind || "agent") + "</h3>" +
    '<p class="sub">' + esc(a.company || "\u2014") + " / " + esc(a.operation || "\u2014") +
    " \xB7 last check-in " + esc(when(a.last_checkin_at, d.tz)) + "</p>" +
    '<p class="sub">Current work: ' + esc(a.current_work || "nothing in hand") +
    (a.last_error ? " \xB7 last error: " + esc(a.last_error) : "") + "</p></article>"
  ).join("");
}

function renderTasks(d) {
  const tasks = d.tasks || [];
  if (!tasks.length) return empty("No agent tasks yet. Send one from the form above.");
  return tasks.map((t) =>
    '<article class="item"><h3>' + pill(t.status === "failed" ? "erroring" : t.status === "done" ? "healthy" : "p2", t.status) +
    " " + esc(t.title) + "</h3><p class=\\"sub\\">" + esc(t.company || "\u2014") + " / " + esc(t.operation || "\u2014") +
    " \xB7 agent " + esc(t.claimed_by || t.agent_id || "unassigned") +
    (t.progress_note ? " \xB7 " + esc(t.progress_note) : "") +
    (t.error ? " \xB7 " + esc(t.error) : "") +
    " \xB7 updated " + esc(when(t.updated_at, d.tz)) + "</p></article>"
  ).join("");
}

function table(cols, rows, render) {
  if (!rows || !rows.length) return null;
  return "<table><thead><tr>" + cols.map((c) => "<th>" + esc(c) + "</th>").join("") +
    "</tr></thead><tbody>" + rows.map(render).join("") + "</tbody></table>";
}

async function load(opts) {
  forcePaint = !!(opts && opts.force);
  const banner = document.getElementById("banner");
  let res;
  try {
    res = await fetch("/api/summary", { credentials: "same-origin" });
  } catch (err) {
    banner.innerHTML = '<div class="banner">Could not reach the dashboard API.</div>';
    forcePaint = false;
    return;
  }
  if (!res.ok) {
    banner.innerHTML = '<div class="banner">Auth failed (' + res.status + "). Open this page with ?t= once so the cookie is set.</div>";
    document.getElementById("meta").textContent = "Not signed in";
    forcePaint = false;
    return;
  }
  banner.innerHTML = "";
  const d = await res.json();
  const verifyRes = await fetch("/api/verify", { credentials: "same-origin" });
  const v = verifyRes.ok ? await verifyRes.json() : { ok: false, reason: "verify failed" };
  const p = (d.roles || []).find((r) => r.role_id === "principal");
  if (p) principal = { role: "principal", identity: p.holder_identity };
  document.getElementById("meta").innerHTML =
    esc(when(d.generated_at, d.tz)) + " \xB7 " + esc(d.tz) + " \xB7 ledger " + esc(d.ledger.total) +
    " rows \xB7 chain " + (v.ok ? '<span class="ok">verified</span>' : '<span class="bad">broken' +
      (v.broken_at_seq ? " at seq " + esc(v.broken_at_seq) : "") + "</span>");
  const c = d.counts;
  document.getElementById("cards").innerHTML = [
    ["t3", c.tier3, "Tier 3 open"],
    ["t2", c.tier2, "Tier 2 open"],
    ["t1", c.tier1, "Tier 1 open"],
    ["", c.overdue, "Overdue"],
    ["", c.quarantine, "Quarantined"],
    ["", (d.approvals || []).length, "Need you"]
  ].map(([k, n, l]) => '<div class="card ' + k + '"><div class="n">' + esc(n) + '</div><div class="l">' + esc(l) + "</div></div>").join("");
  paint("briefing", renderBriefing(d));
  paint("today", renderToday(d));
  document.getElementById("sync-meta").textContent = renderSyncMeta(d);
  paint("approvals", renderApprovals(d));
  paint("workflows", renderWorkflows(d));
  paint("agents", renderAgents(d));
  paint("tasks", renderTasks(d));
  paint("rev", table(["Item", "Closes"], d.reversals, (x) =>
    "<tr><td><code>" + esc(x.item_id) + "</code></td><td>" + esc(when(x.window_closes_at, d.tz)) + "</td></tr>")
    || empty("No open reversal windows. Tier 2 items keep their window until it closes."));
  paint("quar", table(["Subject", "Domain", "Reason", "Since"], d.quarantine, (x) =>
    "<tr><td>" + esc(x.subject_type) + " <code>" + esc(x.subject_id) + "</code></td><td>" + esc(x.domain) +
    "</td><td>" + esc(x.reason) + "</td><td>" + esc(when(x.entered_at, d.tz)) + "</td></tr>")
    || empty("Nothing quarantined."));
  const cyc = d.policy.cycle || {};
  paint("cycle", Object.keys(cyc).filter((k) => !k.startsWith("_")).sort().map((k) =>
    '<div class="slot"><b>' + esc(k) + "</b><span>" + esc(String(cyc[k]).replace(/_/g, " ")) + "</span></div>").join("")
    || empty("No cycle configured."));
  paint("roles", table(["Role", "Holder", "Alternate", "Conflicts"], d.roles, (r) =>
    "<tr><td>" + esc(r.role_id) + "</td><td>" + esc(r.holder_identity) + "</td><td>" +
    esc(r.alternate_identity || "\u2014") + "</td><td><code>" + esc(r.conflicts_with || "[]") + "</code></td></tr>")
    || empty("No roles."));
  paint("locked", table(["Key", "Version"], d.policy.lockedKeys, (k) =>
    '<tr><td><span class="pill plock">locked</span> <code>' + esc(k.key) + "</code></td><td>v" + esc(k.version) + "</td></tr>")
    || empty("No locked policy."));
  paint("ledger", table(["Seq", "When", "Event", "Subject", "Actor"], d.ledger.recent, (l) =>
    "<tr><td>" + esc(l.seq) + "</td><td>" + esc(when(l.ts, d.tz)) + "</td><td>" + esc(l.event_type) +
    "</td><td>" + esc(l.subject_type) + " <code>" + esc(l.subject_id) + "</code></td><td>" +
    esc(l.actor_identity || l.actor) + "</td></tr>")     || empty("Ledger is empty."));
  forcePaint = false;
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Request failed (" + res.status + ")"));
  return data;
}

document.getElementById("regen").addEventListener("click", async () => {
  const btn = document.getElementById("regen");
  btn.disabled = true;
  try {
    await postJson("/api/briefing/regenerate", {});
    await load({ force: true });
  } catch (err) {
    document.getElementById("banner").innerHTML = '<div class="banner">' + esc(err.message) + "</div>";
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("sync").addEventListener("click", async () => {
  const btn = document.getElementById("sync");
  btn.disabled = true;
  btn.textContent = "Syncing\u2026";
  try {
    await postJson("/api/sync", {});
    await load({ force: true });
  } catch (err) {
    document.getElementById("banner").innerHTML = '<div class="banner">' + esc(err.message) + "</div>";
  } finally {
    btn.disabled = false;
    btn.textContent = "Sync now";
  }
});

document.getElementById("approvals").addEventListener("click", async (ev) => {
  const btn = ev.target.closest("button[data-decision]");
  if (!btn || busy) return;
  busy = true;
  btn.disabled = true;
  const item = btn.getAttribute("data-item");
  const noteEl = document.querySelector('[data-note="' + CSS.escape(item) + '"]');
  try {
    await postJson("/api/approvals", {
      item_id: item,
      decision: btn.getAttribute("data-decision"),
      note: noteEl ? noteEl.value : "",
      approver_role: principal.role,
      approver_identity: principal.identity
    });
    await load({ force: true });
  } catch (err) {
    document.getElementById("banner").innerHTML = '<div class="banner">' + esc(err.message) + "</div>";
    btn.disabled = false;
  } finally {
    busy = false;
  }
});

document.getElementById("task-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  const msg = document.getElementById("task-msg");
  msg.textContent = "Sending\u2026";
  try {
    const data = await postJson("/api/tasks", {
      title: fd.get("title"),
      agent_id: fd.get("agent_id") || null,
      company: fd.get("company") || null,
      operation: fd.get("operation") || null,
      actor_identity: principal.identity || "dashboard"
    });
    msg.textContent = "Queued " + data.task_id + ".";
    ev.target.reset();
    await load({ force: true });
  } catch (err) {
    msg.textContent = err.message;
  }
});

load();
setInterval(load, 60000);
<\/script>
</body>
</html>`;

export { PAGE };
