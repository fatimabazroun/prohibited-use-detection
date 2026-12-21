// Review dashboard: front end. Talks to dashboard/server.py.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLORS = { teal: "#00A6AA", lime: "#CDCE00", yellow: "#F0B500", orange: "#F18F00", grey: "#80715D" };
const NEUTRAL = { bar: "#DDD7CE", text: "#5C5245", muted: "#80715D", line: "#ECE8E2", ink: "#1F2A2E" };
// KAUST colours in a fixed order, used for categories and summary sections
const KAUST = [COLORS.teal, COLORS.orange, COLORS.yellow, COLORS.lime, COLORS.grey];

const S = {
  config: null, folder: "", model: "", view: "overview",
  items: [], list: [], pos: 0, currentId: null,
  filters: { status: "todo", verdict: "all", type: "all", cat: "all", score: 1, sort: "score-desc" },
  editing: false, draft: null, saving: false,
};

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).error || msg; } catch (_) { /* not JSON */ }
    throw new Error(msg);
  }
  return r.json();
}
const qs = (o) => new URLSearchParams(o).toString();
const base = () => ({ folder: S.folder, model: S.model });
function showError(msg) { const e = $("error"); e.textContent = msg; e.classList.toggle("hidden", !msg); }
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.add("hidden"), 2400);
}
function modelInfo() {
  const f = S.config.folders.find((x) => x.name === S.folder);
  return (f && f.models.find((m) => m.key === S.model)) || { key: S.model, name: S.model, type: "" };
}
const catName = (k) => (S.config.lc_names[k] || k || "None");
const typeLabel = (t) => ({ text: "Text", image: "Image", video: "Video" }[t] || t);

// ------------------------------------------------------------ start
async function init() {
  try {
    S.config = await api("/api/config");
  } catch (e) { showError("Could not load the settings: " + e.message); return; }
  setupNewRun();
  if (!S.config.folders.length) {
    showError("No results yet. Click + New run (API models), or run the model on Ibex (sbatch slurm/run_model.sh RUN), then reload this page.");
    return;
  }
  S.folder = localStorage.getItem("folder");
  if (!S.config.folders.some((f) => f.name === S.folder)) S.folder = S.config.folders[0].name;
  S.model = localStorage.getItem("model:" + S.folder) || "";
  fillModels();
  setupChooser();
  document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  setupMenus(); setupFilters(); setupReview(); setupSettings();
  setView(location.hash === "#review" ? "review" : "overview");
  reload();
}

function fillModels() {
  const f = S.config.folders.find((x) => x.name === S.folder);
  if (!f.models.some((m) => m.key === S.model)) S.model = f.models[0].key;
  const m = modelInfo();
  $("data-name").textContent = `${S.folder} · ${m.name}`;
  $("data-btn").title = `Dataset: ${S.folder}\nModel: ${m.name}${m.type ? " (" + m.type + ")" : ""}\nClick to change`;
}

// ------------------------------------------------------------ data chooser
const ago = (iso) => {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 3600) return Math.max(1, Math.round(d / 60)) + " min ago";
  if (d < 86400) return Math.round(d / 3600) + " h ago";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
function setupChooser() {
  $("data-btn").onclick = () => { $("ch-search").value = ""; renderChooser(); $("chooser").classList.remove("hidden"); $("ch-search").focus(); };
  $("ch-close").onclick = () => $("chooser").classList.add("hidden");
  $("chooser").onclick = (e) => { if (e.target === $("chooser")) $("chooser").classList.add("hidden"); };
  $("ch-search").oninput = renderChooser;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("chooser").classList.add("hidden"); });
}
function choose(folder, model) {
  S.folder = folder; S.model = model;
  localStorage.setItem("folder", folder); localStorage.setItem("model:" + folder, model);
  $("chooser").classList.add("hidden"); fillModels(); S.pos = 0; S.currentId = null; reload();
}
function renderChooser() {
  const q = $("ch-search").value.trim().toLowerCase();
  const rows = S.config.folders.filter((f) => !q || f.name.toLowerCase().includes(q));
  $("ch-list").innerHTML = rows.length ? rows.map((f) => {
    const flagged = f.models.find((m) => m.key === (f.name === S.folder ? S.model : f.models[0].key)) || f.models[0];
    const meta = [f.items != null ? `${f.items.toLocaleString()} items` : "", flagged.flagged != null ? `${flagged.flagged} flagged` : "",
      f.reviewed ? `${f.reviewed} reviewed` : "not reviewed yet", f.has_summary ? "AI summary ready" : "", `updated ${ago(f.updated)}`].filter(Boolean);
    const where = `<div class="ch-meta mono ${f.root_ok ? "" : "missing"}" title="${esc(f.root)}">${f.root_ok ? esc(f.root)
      : "Folder not found: " + esc(f.root || "not set") + ". Open the dataset, then fix it in Dataset location (bottom left)"}</div>`;
    const models = f.models.length > 1 ? `<div class="ch-models">${f.models.map((m) =>
      `<button class="ch-model ${f.name === S.folder && m.key === S.model ? "on" : ""}" data-f="${esc(f.name)}" data-m="${esc(m.key)}">${esc(m.name)}${m.type ? `<small>${esc(m.type)}</small>` : ""}</button>`).join("")}</div>`
      : `<div class="ch-meta">Model: ${esc(f.models[0].name)}${f.models[0].type ? " · " + esc(f.models[0].type) : ""}</div>`;
    return `<div class="ch-row ${f.name === S.folder ? "on" : ""}" data-f="${esc(f.name)}" data-m="${esc(f.models[0].key)}">
      <div class="ch-top"><span class="ch-name">${esc(f.name)}</span>${f.name === S.folder ? '<span class="tag teal">open now</span>' : ""}</div>
      <div class="ch-meta">${meta.map(esc).join("<span>·</span>")}</div>${where}${models}</div>`;
  }).join("") : `<p class="mini">No dataset matches “${esc(q)}”.</p>`;
  $("ch-list").querySelectorAll(".ch-model").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); choose(b.dataset.f, b.dataset.m); }));
  $("ch-list").querySelectorAll(".ch-row").forEach((r) => (r.onclick = () => {
    const keep = r.dataset.f === S.folder ? S.model : (localStorage.getItem("model:" + r.dataset.f) || r.dataset.m);
    choose(r.dataset.f, keep);
  }));
}

function setView(v) {
  S.view = v;
  history.replaceState(null, "", v === "review" ? "#review" : "#");
  $("view-overview").classList.toggle("hidden", v !== "overview");
  $("view-review").classList.toggle("hidden", v !== "review");
  document.querySelectorAll(".pill, .rail-btn[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  if (v === "overview") loadOverview(); else renderReview();
}

async function reload() {
  showError("");
  try { S.items = await api("/api/items?" + qs(base())); } catch (e) { showError(e.message); S.items = []; }
  fillFilterOptions();
  if (S.view === "overview") loadOverview(); else renderReview();
  watchRun();
}

// ------------------------------------------------------------ live run progress
// While the model is still running, show a progress bar and bring in new answers as they arrive.
async function watchRun() {
  clearTimeout(watchRun.timer);
  const key = S.folder + "|" + S.model;
  let p;
  try { p = await api("/api/progress?" + qs(base())); } catch (_) { p = { state: "none" }; }
  if (key !== S.folder + "|" + S.model) return;          // the user switched data meanwhile
  const box = $("run");
  const show = ["running", "stalled", "stopped", "failed"].includes(p.state);
  box.classList.toggle("hidden", !show);
  box.className = "run" + (show ? "" : " hidden") + (p.state !== "running" ? " warn" : "");
  if (show) {
    const pct = p.total ? Math.round((100 * p.done) / p.total) : 0;
    $("run-fill").style.width = pct + "%";
    $("run-text").textContent = {
      running: `Model run in progress: ${p.done.toLocaleString()} of ${p.total.toLocaleString()} items checked (${pct}%)`,
      stalled: `The model run has not updated for over 15 minutes (${p.done} of ${p.total} checked). It may have stopped: run the same command again to carry on.`,
      stopped: `The model run stopped at ${p.done} of ${p.total} items. Run the same command again to carry on.`,
      failed: "The model run could not start. Check its log.",
    }[p.state];
    $("run-meta").textContent = p.state === "running"
      ? `${p.errors} with errors · new flagged items appear in the review queue as they arrive` : "";
  }
  if (watchRun.lastDone !== undefined && watchRun.lastKey === key && p.done !== watchRun.lastDone) liveRefresh();
  if (p.state === "finished" && watchRun.lastState === "running" && watchRun.lastKey === key) {
    toast("Model run finished"); liveRefresh();
  }
  watchRun.lastDone = p.done; watchRun.lastState = p.state; watchRun.lastKey = key;
  if (p.state === "running") watchRun.timer = setTimeout(watchRun, 5000);
}

// new answers: update the numbers and the queue without moving the reviewer off their item
async function liveRefresh() {
  let items;
  try { items = await api("/api/items?" + qs(base())); } catch (_) { return; }
  const wasEmpty = !S.list.length;
  S.items = items;
  fillFilterOptions();
  if (S.view === "overview") { loadOverview(); return; }
  if (wasEmpty || !S.currentId) { renderReview(); return; }
  S.list = filtered();
  const k = S.list.findIndex((i) => i.id === S.currentId); if (k >= 0) S.pos = k;
  const todo = S.items.filter((i) => !i.status).length;
  $("rv-sub").textContent = `${S.folder} · ${modelInfo().name} · ${todo} of ${S.items.length} flagged items still to review`;
  renderQueue();
}

function setupMenus() {
  document.querySelectorAll(".menu > .btn").forEach((b) => (b.onclick = (ev) => {
    ev.stopPropagation(); const m = b.parentElement; const open = m.classList.contains("open");
    document.querySelectorAll(".menu").forEach((x) => x.classList.remove("open")); if (!open) m.classList.add("open");
  }));
  document.addEventListener("click", () => document.querySelectorAll(".menu").forEach((x) => x.classList.remove("open")));
  const go = (path) => () => { window.location = path + "?" + qs(base()); };
  $("dl-decisions").onclick = go("/api/download/decisions");
  $("dl-report-pdf").onclick = go("/api/report.pdf");
  $("dl-figures").onclick = go("/api/download/figures");
}

// ------------------------------------------------------------ overview
async function loadOverview() {
  const m = modelInfo();
  $("ov-sub").textContent = `${S.folder} · ${m.name}${m.type ? " · " + m.type : ""}`;
  let o;
  try { o = await api("/api/overview?" + qs(base())); } catch (e) { showError(e.message); return; }
  const reviewed = o.approved + o.rejected;
  const types = Object.entries(o.by_type).map(([t, n]) => `${n.toLocaleString()} ${t}`).join(" · ");
  const card = (label, value, unit, foot, key, c) => `<div class="card stat${key ? " key" : ""}">
      <div class="stat-label"><span class="dot" style="background:${c}"></span>${label}</div>
      <div class="stat-value">${value}${unit ? `<span class="stat-unit">${unit}</span>` : ""}</div>
      <div class="stat-foot">${foot}</div></div>`;
  $("ov-cards").innerHTML =
    card("Items screened", o.items.toLocaleString(), "", esc(types), false, COLORS.teal) +
    card("Flagged for review", o.flagged.toLocaleString(), `${o.flagged_pct}% of items`, `${o.violations} violations · ${o.notes} notes`, false, COLORS.orange) +
    card("Still to review", o.to_review.toLocaleString(), `of ${o.flagged}`, `${o.approved} approved · ${o.rejected} rejected`, true, COLORS.yellow) +
    card("Agreement with the model", o.agreement_pct === null ? "–" : o.agreement_pct + "%", "",
      reviewed ? `${o.corrections.edited} answer${o.corrections.edited === 1 ? "" : "s"} edited by reviewers` : "Shown once items are reviewed", false, COLORS.lime);

  // review status: one stacked bar (a share) and a legend with counts
  const parts = [["Approved", o.approved, COLORS.teal], ["Rejected", o.rejected, COLORS.orange], ["To review", o.to_review, NEUTRAL.bar]];
  $("ov-status-total").textContent = `${o.flagged} flagged`;
  $("ov-donut").innerHTML = `<div class="stackbar" role="img" aria-label="Review status">${parts.filter((p) => p[1] > 0)
    .map(([l, n, c]) => `<span style="width:${(100 * n) / Math.max(o.flagged, 1)}%;background:${c}" title="${l}: ${n}"></span>`).join("")}</div>`;
  $("ov-status-bars").innerHTML = parts.map(([l, n, c]) => `<div class="legend-row"><span class="dot" style="background:${c}"></span>
      <span>${l}</span><span class="mono num">${n}</span><span class="mono pct">${o.flagged ? Math.round((100 * n) / o.flagged) : 0}%</span></div>`).join("");
  $("ov-cats-total").textContent = `${o.flagged} flagged`;
  $("ov-cats").innerHTML = columns(o.flags_by_category);
  $("ov-summary").innerHTML = summaryHtml(o.summary);

  $("ov-facts").innerHTML = Object.entries(o.facts).map(([title, t]) => `<div class="card"><div class="card-head"><h3>${esc(title)}</h3></div>
      <table>${t.columns.some((c) => c) ? `<tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>` : ""}
      ${t.rows.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</table></div>`).join("");
}

function columns(rows) {
  if (!rows.length) return `<p class="mini">Nothing flagged.</p>`;
  const max = Math.max(...rows.map((r) => r.flagged)); const W = 640, H = 300, top = 28, bottom = 56, left = 8;
  const step = (W - left * 2) / rows.length; const bw = Math.min(64, step * 0.56);
  const grid = [0.25, 0.5, 0.75, 1].map((f) => { const y = H - bottom - (H - top - bottom) * f;
    return `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="${NEUTRAL.line}" stroke-dasharray="2 4"/>`; }).join("");
  const bars = rows.map((r, i) => {
    const h = Math.max(2, ((H - top - bottom) * r.flagged) / max); const x = left + i * step + (step - bw) / 2; const y = H - bottom - h;
    const words = r.group.split(" "); const lines = []; let cur = "";
    words.forEach((w) => { if ((cur + " " + w).trim().length > 14 && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); });
    if (cur) lines.push(cur);
    return `<rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="4" fill="${KAUST[i % KAUST.length]}"><title>${esc(r.group)}: ${r.flagged}</title></rect>
      <text x="${x + bw / 2}" y="${y - 8}" text-anchor="middle" class="ch-val">${r.flagged}</text>
      ${lines.slice(0, 3).map((l, k) => `<text x="${x + bw / 2}" y="${H - bottom + 20 + k * 14}" text-anchor="middle" class="ch-lab">${esc(l)}</text>`).join("")}`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Flags by category">
    ${grid}<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="#CFC7BB"/>${bars}</svg>`;
}

function summaryHtml(md) {
  if (!md) {
    return `<div class="empty-note">No AI summary yet. On Ibex, from the repo root, run
      <code>sbatch slurm/summarise.sh ${esc(S.folder)}</code> (a few minutes on a GPU), then reload this page.</div>`;
  }
  const made = md.match(/<!-- generated by (.*?) on (.*?), from (\d+) items/);
  const body = md.replace(/<!--[\s\S]*?-->/g, "").trim();
  const inline = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|\W)\*(?!\s)(.+?)\*(?=\W|$)/g, "$1<em>$2</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
  const isBullet = (x) => /^([-*•]|\d+[.)])\s+/.test(x);
  // a section starts at a heading ("## Title") or a line that is only a bold title ("**Title**" / "**Title**: text")
  const sections = []; let cur = null;
  body.split("\n").forEach((line) => {
    const x = line.trim();
    const h = !isBullet(x) && (x.match(/^#{1,6}\s+(.+?)\s*#*$/) || x.match(/^\*\*([^*]+?)\*\*\s*:?\s*(.*)$/));
    if (h) { cur = { title: h[1].replace(/[:：]\s*$/, "").trim(), lines: h[2] ? [h[2]] : [] }; sections.push(cur); return; }
    if (!cur) { cur = { title: "", lines: [] }; sections.push(cur); }
    cur.lines.push(x);
  });
  const block = (lines) => {
    let html = "", list = null;
    const close = () => { if (list) { html += `</${list}>`; list = null; } };
    lines.forEach((x) => {
      if (isBullet(x)) {
        const tag = /^\d/.test(x) ? "ol" : "ul";
        if (list !== tag) { close(); html += `<${tag}>`; list = tag; }
        html += `<li>${inline(x.replace(/^([-*•]|\d+[.)])\s+/, ""))}</li>`; return;
      }
      close();
      if (x) html += `<p>${inline(x)}</p>`;
    });
    close(); return html;
  };
  const secs = sections.filter((x) => x.title || x.lines.some((l) => l));
  let html = `<div class="sum-cols">` + secs.map((x, k) =>
    `<div class="sum-sec ${k === 0 ? "lead" : ""}">${x.title ? `<h4><span class="dot" style="background:${KAUST[k % KAUST.length]}"></span>${esc(x.title)}</h4>` : ""}${block(x.lines)}</div>`).join("") + `</div>`;
  if (made) html += `<p class="made">Written by ${esc(made[1])} on ${esc(made[2])}, from ${esc(made[3])} items. It describes the model's results, not the reviewers' decisions.</p>`;
  return html;
}

// ------------------------------------------------------------ review: filters and list
function setupFilters() {
  const seg = (id, key) => $(id).querySelectorAll("button").forEach((b) => (b.onclick = () => {
    $(id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    S.filters[key] = b.dataset.v; S.pos = 0; S.currentId = null; renderReview();
  }));
  seg("f-status", "status"); seg("f-verdict", "verdict");
  [["f-type", "type"], ["f-cat", "cat"], ["f-score", "score"], ["f-sort", "sort"]].forEach(([id, key]) =>
    ($(id).onchange = () => { S.filters[key] = $(id).value; S.pos = 0; S.currentId = null; renderReview(); }));
}

function fillFilterOptions() {
  const types = [...new Set(S.items.map((i) => i.type))].sort();
  $("f-type").innerHTML = `<option value="all">All</option>` + types.map((t) => `<option value="${esc(t)}">${esc(typeLabel(t))}</option>`).join("");
  const cats = [...new Set(S.items.map((i) => i.lc_item))].sort();
  $("f-cat").innerHTML = `<option value="all">All</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(catName(c))}</option>`).join("");
  if (!types.includes(S.filters.type)) S.filters.type = "all";
  if (!cats.includes(S.filters.cat)) S.filters.cat = "all";
  $("f-type").value = S.filters.type; $("f-cat").value = S.filters.cat;
  $("r-cat").innerHTML = Object.entries(S.config.lc_names).map(([k, v]) => `<option value="${k}">${esc(v)} (${k})</option>`).join("");
}

function filtered() {
  const f = S.filters;
  let l = S.items.filter((i) =>
    (f.status === "all" || (f.status === "todo" ? !i.status : !!i.status)) &&
    (f.verdict === "all" || i.verdict === f.verdict) &&
    (f.type === "all" || i.type === f.type) &&
    (f.cat === "all" || i.lc_item === f.cat) &&
    (Number(i.score || 0) >= Number(f.score)));
  const sc = (i) => Number(i.score || 0); const vr = (i) => (i.verdict === "violation" ? 0 : 1);
  const by = {
    "score-desc": (a, b) => sc(b) - sc(a) || vr(a) - vr(b) || a.id.localeCompare(b.id),
    "score-asc": (a, b) => sc(a) - sc(b) || a.id.localeCompare(b.id),
    verdict: (a, b) => vr(a) - vr(b) || sc(b) - sc(a) || a.id.localeCompare(b.id),
    type: (a, b) => a.type.localeCompare(b.type) || sc(b) - sc(a),
    id: (a, b) => a.id.localeCompare(b.id),
  }[f.sort];
  return l.sort(by);
}

function renderReview() {
  const m = modelInfo();
  const todo = S.items.filter((i) => !i.status).length;
  $("rv-sub").textContent = `${S.folder} · ${m.name} · ${todo} of ${S.items.length} flagged items still to review`;
  S.list = filtered();
  if (S.currentId) { const k = S.list.findIndex((i) => i.id === S.currentId); if (k >= 0) S.pos = k; }
  S.pos = Math.min(S.pos, Math.max(S.list.length - 1, 0));
  const empty = !S.list.length;
  $("rv-empty").classList.toggle("hidden", !empty);
  $("rv-main").classList.toggle("hidden", empty);
  $("rv-empty").textContent = S.filters.status === "todo" && !todo ? "All done: nothing left to review." : "No items match these filters.";
  renderQueue();
  if (!empty) renderItem();
}

// the reviewer's value when they changed it, else the model's
function final(i, key, show) {
  const r = i.review; const mine = r && r[key] !== undefined && r[key] !== "" && String(r[key]) !== String(i[key]);
  return mine ? `<span title="Changed by the reviewer (the model said ${esc(show(i[key]))})">${esc(show(r[key]))}</span>` : esc(show(i[key]));
}

function renderQueue() {
  $("q-count").textContent = `${S.list.length} item${S.list.length === 1 ? "" : "s"}`;
  const st = (i) => `<span class="status ${i.status || "todo"}">${i.status ? i.status[0].toUpperCase() + i.status.slice(1) : "To review"}</span>`;
  $("q-table").innerHTML = `<div class="q-row head"><span>Type</span><span>Verdict</span><span>Model's reason</span><span>Category</span><span>Score</span><span>Status</span></div>` +
    S.list.map((i, k) => `<div class="q-row ${k === S.pos ? "cur" : ""}" data-k="${k}"><span>${esc(typeLabel(i.type))}</span>
      <span>${verdictTag(i.verdict)}</span><span class="ell">${esc(i.reason)}</span><span class="ell">${final(i, "lc_item", catName)}</span>
      <span>${final(i, "score", (x) => x)}</span><span>${st(i)}</span></div>`).join("");
  $("q-table").querySelectorAll(".q-row[data-k]").forEach((r) => (r.onclick = () => go(Number(r.dataset.k))));
}

const verdictTag = (v) => v === "violation" ? `<span class="tag orange">Violation</span>` : `<span class="tag yellow">Note</span>`;

function go(k) {
  if (k < 0 || k >= S.list.length) return;
  S.pos = k; S.currentId = S.list[k].id; S.editing = false; S.draft = null; renderQueue(); renderItem();
  const cur = $("q-table").querySelector(".q-row.cur"); if (cur) cur.scrollIntoView({ block: "nearest" });
}

// ------------------------------------------------------------ review: one item
function highlight(text, phrases) {
  let html = esc(text);
  const ps = [...new Set(phrases.map((p) => p.trim()).filter((p) => p.length > 1))].sort((a, b) => b.length - a.length);
  if (!ps.length) return html;
  const re = new RegExp("(" + ps.map((p) => esc(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
  return html.replace(re, '<mark title="Flagged by the model">$1</mark>');
}

async function renderItem() {
  const it = S.list[S.pos]; S.currentId = it.id;
  const m = modelInfo();
  $("it-type").textContent = typeLabel(it.type); $("it-type").className = "tag";
  $("it-status").outerHTML = `<span id="it-status" class="status ${it.status || "todo"}">${it.status ? it.status[0].toUpperCase() + it.status.slice(1) : "To review"}</span>`;
  $("it-pos").textContent = `Item ${S.pos + 1} of ${S.list.length}`;
  $("it-id").textContent = it.id;
  $("prev").disabled = S.pos === 0; $("next").disabled = S.pos >= S.list.length - 1;

  const c = $("it-content");
  c.classList.toggle("media", it.type !== "text");
  const src = (t) => "/api/media?" + qs({ folder: S.folder, file: it.file, type: t });
  if (it.type === "text") {
    c.innerHTML = `<div class="text">${highlight(it.content, it.evidence)}</div>`;
  } else if (it.type === "image") {
    c.innerHTML = `<img alt="Item image" src="${src("image")}">`;
    c.querySelector("img").onerror = () => (c.innerHTML = `<p class="missing">Image not found in ${esc(folderInfo().root)}. If the dataset has moved, update it in Dataset location (bottom left).</p>`);
  } else {
    c.innerHTML = `<video controls preload="metadata" src="${src("video")}"></video><div class="frames" id="frames"></div>`;
    api("/api/frames?" + qs({ folder: S.folder, file: it.file, n: 4 }))
      .then((fr) => { if (S.currentId === it.id) $("frames").innerHTML = fr.map((u) => `<img alt="frame" src="${u}">`).join(""); })
      .catch((e) => { if (S.currentId === it.id) $("frames").innerHTML = `<p class="missing">${esc(e.message)}</p>`; });
  }

  // the model's answer
  $("m-title").textContent = `${m.name} says`;
  $("m-type").textContent = m.type || "";
  $("m-verdict").outerHTML = `<span id="m-verdict">${verdictTag(it.verdict)}</span>`;
  $("m-score").textContent = it.score || "–";
  $("m-cat").textContent = catName(it.lc_item);
  $("m-reason").textContent = it.reason || "–";
  $("m-note-wrap").classList.toggle("hidden", !it.note);
  $("m-note").textContent = it.note || "";
  $("m-evidence-wrap").classList.toggle("hidden", !it.evidence.length);
  $("m-evidence").innerHTML = it.evidence.map((e) => `<span>${esc(e)}</span>`).join("");
  $("m-reasoning").innerHTML = it.reasoning.length ? it.reasoning.map((s) => `<li>${esc(s)}</li>`).join("")
    : `<li class="mini">No reasoning saved for this answer (made before reasoning was added).</li>`;

  // the reviewer's version
  if (!S.draft || S.draft.id !== it.id) {
    const r = it.review;
    S.draft = { id: it.id, lc_item: (r && r.lc_item) || it.lc_item, score: (r && r.score) || it.score || "3",
                reason: r && r.reason ? r.reason : it.reason, comment: (r && r.comment) || "" };
    $("r-comment").value = S.draft.comment;
  }
  renderReviewBox();
}

function isEdited() { return isEditedFor(S.list[S.pos], S.draft); }
function isEditedFor(it, d) {
  return d.lc_item !== it.lc_item || String(d.score) !== String(it.score) || d.reason.trim() !== (it.reason || "").trim();
}

function renderReviewBox() {
  const it = S.list[S.pos], d = S.draft, edited = isEdited();
  $("r-edited").classList.toggle("hidden", !edited);
  $("r-edit").classList.toggle("hidden", S.editing);
  $("r-reset").classList.toggle("hidden", !edited && !S.editing);
  $("r-form").classList.toggle("hidden", !S.editing);
  $("r-view").classList.toggle("hidden", S.editing);
  $("r-view").innerHTML = edited
    ? `<p class="label">Category</p><p class="value">${esc(catName(d.lc_item))}</p>
       <p class="label">Score</p><p class="value">${esc(d.score)} / 5</p>
       <p class="label">Reason</p><p class="value">${esc(d.reason) || "–"}</p>`
    : `<p class="mini">Same as the model's answer. Click <b>Edit</b> only if something needs changing.</p>`;
  if (S.editing) {
    $("r-cat").value = d.lc_item;
    $("r-score").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(d.score)));
    $("r-reason").value = d.reason;
  }
  const r = it.review;
  $("r-prev").textContent = r ? `Already decided: ${r.decision} (${r.time.replace("T", " ").replace("+00:00", " UTC")}). Choosing again replaces it.` : "";
  $("r-approve").disabled = $("r-reject").disabled = S.editing;
}

function setupReview() {
  $("prev").onclick = () => go(S.pos - 1);
  $("next").onclick = () => go(S.pos + 1);
  $("r-edit").onclick = () => { S.editing = true; renderReviewBox(); };
  $("r-done").onclick = () => {
    S.draft.lc_item = $("r-cat").value; S.draft.reason = $("r-reason").value; S.editing = false; renderReviewBox();
  };
  $("r-reset").onclick = () => {
    const it = S.list[S.pos];
    Object.assign(S.draft, { lc_item: it.lc_item, score: it.score || "3", reason: it.reason || "" });
    S.editing = false; renderReviewBox();
  };
  $("r-score").querySelectorAll("button").forEach((b) => (b.onclick = (ev) => {
    ev.preventDefault(); S.draft.score = b.dataset.v;
    $("r-score").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("r-comment").oninput = () => (S.draft.comment = $("r-comment").value);
  $("r-approve").onclick = () => save("approve");
  $("r-reject").onclick = () => save("reject");
  document.addEventListener("keydown", (e) => {
    if (S.view !== "review" || ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
    if (e.key === "ArrowRight") go(S.pos + 1);
    if (e.key === "ArrowLeft") go(S.pos - 1);
  });
}

async function save(decision) {
  if (S.saving) return;
  S.saving = true;
  const it = S.list[S.pos], d = S.draft;
  try {
    await api("/api/decision", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...base(), id: it.id, decision, lc_item: d.lc_item, score: String(d.score), reason: d.reason, comment: d.comment || "" }) });
  } catch (e) { showError("Not saved: " + e.message); S.saving = false; return; }
  S.saving = false;
  toast(`Saved: ${decision === "approve" ? "approved" : "rejected"}${isEditedFor(it, d) ? " (edited)" : ""}`);
  const keepPos = S.pos; S.draft = null; S.currentId = null;
  S.items = await api("/api/items?" + qs(base()));
  S.list = filtered();
  S.pos = S.filters.status === "todo" ? Math.min(keepPos, S.list.length - 1) : Math.min(keepPos + 1, S.list.length - 1);
  S.currentId = S.list[S.pos] ? S.list[S.pos].id : null;
  renderReview();
}

// ------------------------------------------------------------ settings
const folderInfo = () => S.config.folders.find((f) => f.name === S.folder) || {};
// ------------------------------------------------------------ new run (API models)
function setupNewRun() {
  const NR = { data: "default", items: "all", name: "", timer: null, opened: false };
  const nr = S.config.new_run || { api_models: [], sources: [], default_data: false };
  const seg = (id, key, after) => $(id).querySelectorAll("button").forEach((b) => (b.onclick = () => {
    if (b.disabled) return; NR[key] = b.dataset.v;
    $(id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); after();
  }));
  const showData = () => {
    $("nr-source").classList.toggle("hidden", NR.data !== "source");
    $("nr-address").classList.toggle("hidden", NR.data !== "address");
    $("nr-data-hint").textContent = {
      default: "The dataset set in configs/paths.yaml.",
      source: "A source from configs/sources.yaml (web, cloud, Hugging Face or SQL).",
      address: "Any path on Ibex or web address. Images and videos that are not on Ibex are downloaded once.",
    }[NR.data];
  };
  const showItems = () => { $("nr-n").classList.toggle("hidden", NR.items !== "sample"); $("nr-n-label").classList.toggle("hidden", NR.items !== "sample"); };
  seg("nr-data", "data", showData); seg("nr-items", "items", showItems);
  const err = (m) => { $("nr-err").textContent = m; $("nr-err").classList.toggle("hidden", !m); };
  const close = () => { clearTimeout(NR.timer); $("newrun").classList.add("hidden"); };

  $("new-run-btn").onclick = () => {
    $("nr-form").classList.remove("hidden"); $("nr-status").classList.add("hidden"); err("");
    $("nr-model").innerHTML = nr.api_models.map((m) => `<option value="${esc(m.key)}">${esc(m.name)}${m.type ? " · " + esc(m.type) : ""}</option>`).join("");
    $("nr-source").innerHTML = nr.sources.map((k) => `<option>${esc(k)}</option>`).join("");
    const d = $("nr-data").querySelectorAll("button");
    d[0].disabled = !nr.default_data; d[1].disabled = !nr.sources.length;
    const first = [...d].find((b) => !b.disabled); first.click();
    $("nr-items").querySelector("button").click();
    $("nr-start").disabled = !nr.api_models.length;
    if (!nr.api_models.length) err("No API models yet: add one to configs/models.yaml (see the README, \"Add a model reached through an API\").");
    $("newrun").classList.remove("hidden"); $("nr-name").focus();
  };
  $("nr-close").onclick = close; $("nr-cancel").onclick = close; $("nr-done").onclick = close;

  $("nr-start").onclick = async () => {
    err("");
    const body = { name: $("nr-name").value.trim(), model: $("nr-model").value, data: NR.data,
      source: $("nr-source").value || "", csv: $("nr-csv").value, root: $("nr-root").value,
      n: NR.items === "sample" ? Number($("nr-n").value || 0) : 0 };
    if (!body.name) { err("Give the run a name."); return; }
    try {
      await api("/api/new_run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch (e) { err(e.message); return; }
    NR.name = body.name; NR.model = body.model; NR.opened = false;
    $("nr-form").classList.add("hidden"); $("nr-status").classList.remove("hidden"); $("nr-open").classList.add("hidden");
    poll();
  };
  const openRun = async () => {
    S.config = await api("/api/config");
    if (S.config.folders.some((f) => f.name === NR.name)) { showError(""); close(); choose(NR.name, NR.model); return true; }
    return false;
  };
  $("nr-open").onclick = openRun;

  async function poll() {
    let st;
    try { st = await api("/api/run_status?" + qs({ name: NR.name })); } catch (_) { NR.timer = setTimeout(poll, 3000); return; }
    const order = ["prepare", "model", "summary"]; const at = order.indexOf(st.step);
    document.querySelectorAll(".nr-steps li").forEach((li, k) => {
      const dot = li.querySelector(".status");
      dot.className = "status " + (st.state === "finished" || k < at ? "done" : k === at ? (st.state === "failed" ? "failed" : "running") : "todo");
    });
    const p = st.progress;
    $("nr-count").textContent = p ? `${p.done} of ${p.total} checked${p.errors ? ", " + p.errors + " with errors" : ""}` : "";
    $("nr-fill").style.width = (p && p.total ? Math.round((100 * p.done) / p.total) : 0) + "%";
    $("nr-msg").textContent = st.state === "failed" ? st.error : st.state === "finished" ? "Finished." :
      "Results appear on the dashboard as they arrive. You can close this window: the run carries on.";
    $("nr-msg").classList.toggle("missing", st.state === "failed");
    $("nr-log").textContent = st.log || "";
    const ready = p && p.done > 0;
    $("nr-open").classList.toggle("hidden", !ready);
    if (ready && !NR.opened) { NR.opened = true; toast("First answers are in: open the run to watch it"); }
    if (st.state === "running" && !$("newrun").classList.contains("hidden")) NR.timer = setTimeout(poll, 3000);
  }
}

function setupSettings() {
  $("open-settings").onclick = () => {
    $("s-for").textContent = `Dataset: ${S.folder}`;
    $("s-root").value = folderInfo().root || S.config.default_root;
    $("s-err").classList.add("hidden");
    $("settings").classList.remove("hidden");
  };
  $("s-cancel").onclick = () => $("settings").classList.add("hidden");
  $("s-save").onclick = async () => {
    try {
      const r = await api("/api/dataset_root", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: S.folder, root: $("s-root").value }) });
      Object.assign(folderInfo(), { root: r.root, root_ok: true });
      $("settings").classList.add("hidden"); toast("Dataset location saved"); setView(S.view);
    } catch (e) { $("s-err").textContent = e.message; $("s-err").classList.remove("hidden"); }
  };
}

init();
