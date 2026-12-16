// OpenSCAP compliance reports (role openshift_openscap_compliance). Static single-page app, no build step, no
// dependencies. Scan folders come from the httpd directory listing at /scans/ (the same volume as /), so folders the
// retention job deleted simply disappear. Each folder's scan.json (written by the scan job) holds the baseline and
// per-host results; older folders without it are listed with a link only. /_report/config.json (from the install
// role) sets the title and the automation portal launch page of the remediation job template ("Remediate" buttons;
// empty = no buttons). Views (hash routes): #/ overview, #/scans, #/scans/<folder>, #/hosts, #/hosts/<host>.
"use strict";

const FOLDER = /^(\d{8})-(\d{6})-([^/]+)\/$/;
const MAX_SCANS = 200;
const state = { config: {}, scans: [], loadedAt: null };

// ---------- helpers ----------
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false || value === "") continue;
    if (key === "onclick") node.addEventListener("click", value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child !== undefined && child !== null && child !== false) {
      node.append(child instanceof Node ? child : String(child));
    }
  }
  return node;
}

function svg(tag, attrs, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
  for (const child of children.flat()) if (child) node.append(child instanceof Node ? child : String(child));
  return node;
}

const EXTERNAL = () => svg("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" },
  svg("path", { d: "M9 1h6v6h-2V4.4L7.7 9.7 6.3 8.3 11.6 3H9zM2 3h5v2H4v7h7V9h2v5H2z" }));

async function getJson(url) {
  try {
    const response = await fetch(url, { cache: "no-store" });
    return response.ok ? await response.json() : null;
  } catch (error) {
    return null;
  }
}

async function listFolders() {
  const response = await fetch("/scans/?F=0", { cache: "no-store" });
  if (!response.ok) throw new Error("directory listing returned HTTP " + response.status);
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  return [...page.querySelectorAll("a")]
    .map((link) => link.getAttribute("href") || "")
    .filter((href) => FOLDER.test(href))
    .map((href) => href.slice(0, -1))
    .sort()
    .reverse()
    .slice(0, MAX_SCANS);
}

function folderTime(folder) {
  const match = FOLDER.exec(folder + "/");
  const [d, t] = [match[1], match[2]];
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)} ${t.slice(0, 2)}:${t.slice(2, 4)} UTC`;
}

// "2026-12-16 10:16 UTC" (scan.json / folder name) -> the browser's local time, e.g. "Dec 16, 2026, 2:16 AM PST"
const LOCAL_TIME = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short" });
function localTime(utc) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(utc || "");
  if (!m) return utc || "";
  return LOCAL_TIME.format(new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))));
}

function percent(host) {
  const passed = Number(host.passed), failed = Number(host.failed);
  if (!Number.isFinite(passed) || !Number.isFinite(failed) || passed + failed === 0) return null;
  return Math.round((100 * passed) / (passed + failed));
}

function hasResult(host) {
  return host.compliant === true || host.compliant === false;
}

// Normalized scan record: { folder, time, baseline, profile, selected, rules, job, hosts, raw }
function normalize(folder, raw) {
  if (!raw) {
    // Older scans have no scan.json: derive what the folder name tells (<profile>[-selected]-job<id>).
    const name = FOLDER.exec(folder + "/")[3];
    const job = /-job(\d+)$/.exec(name);
    const profile = name.replace(/-job\d+$/, "").replace(/-selected$/, "");
    return { folder, time: localTime(folderTime(folder)), baseline: profile.replace(/_/g, " ").toUpperCase(), profile,
             selected: /-selected(-job\d+)?$/.test(name), rules: [], job: job ? job[1] : null, hosts: [], raw: null };
  }
  return { folder, time: localTime(raw.time || folderTime(folder)), baseline: raw.profile_label || raw.profile || folder,
           profile: raw.profile_id || raw.profile || "", selected: raw.scope === "selected rules",
           rules: raw.rules || [], job: raw.job_id || null, hosts: raw.hosts || [], summary: raw.summary || "", raw };
}

function scanUrl(scan) { return "#/scans/" + encodeURIComponent(scan.folder); }
function hostUrl(name) { return "#/hosts/" + encodeURIComponent(name); }
function fileUrl(scan, file) { return "/scans/" + scan.folder + "/" + file; }

// ---------- building blocks ----------
function statusLabel(host) {
  if (host.compliant === true) return el("span", { class: "label success" }, "Compliant");
  if (host.compliant === false) return el("span", { class: "label danger" }, "Not compliant");
  return el("span", { class: "label neutral" }, host.status || "No report");
}

function scopeLabel(scan) {
  if (!scan.raw) return el("span", { class: "label outline" }, "No details");
  return scan.selected
    ? el("span", { class: "label info", title: scan.rules.join(", ") }, `Selected rules (${scan.rules.length})`)
    : el("span", { class: "label outline" }, "Full profile");
}

function progress(host) {
  const value = percent(host);
  if (value === null) return el("span", { class: "muted" }, "-");
  const tone = value >= 90 ? "success" : value >= 60 ? "warning" : "danger";
  return el("div", { class: "progress", title: `${host.passed} passed, ${host.failed} failed` },
    el("span", { class: "track" }, el("span", { class: "fill " + tone, style: `width: ${value}%` })),
    el("span", { class: "value" }, value + "%"));
}

function resultSummary(scan) {
  if (!scan.raw) return el("span", { class: "muted" }, "-");
  const ok = scan.hosts.filter((h) => h.compliant === true).length;
  const bad = scan.hosts.filter((h) => h.compliant === false).length;
  const other = scan.hosts.length - ok - bad;
  return el("span", { class: "chips" },
    ok ? el("span", { class: "label success" }, ok + " compliant") : null,
    bad ? el("span", { class: "label danger" }, bad + " not compliant") : null,
    other ? el("span", { class: "label neutral" }, other + " no report") : null);
}

function remediateButton(scan, hostNames, small) {
  const config = state.config;
  if (!config.remediate_url || hostNames.length === 0 || !scan.raw) return null;
  const formData = { limit: hostNames.join(",") };
  if (scan.raw.profile_label) formData.satellite_openscap_compliance_profile = scan.raw.profile_label;
  // A selected-rules scan remediates the same rules; otherwise the job template's default rule list stays
  if (scan.rules.length > 0) formData.satellite_openscap_compliance_selected_rules = scan.rules.join(",");
  const url = config.remediate_url + "?formData=" + encodeURIComponent(JSON.stringify(formData));
  return el("a", { class: "btn primary" + (small ? " small" : ""), href: url, target: "_blank", rel: "noopener",
    title: "Open " + (config.remediate_template || "the remediation job template") + " in the automation portal" },
    "Remediate", EXTERNAL());
}

function pageHeader(title, subtitle, options) {
  const opts = options || {};
  return el("section", { class: "page-header" },
    opts.breadcrumb ? el("div", { class: "breadcrumb" }, opts.breadcrumb.map((item, i) => [
      i ? el("span", { class: "sep" }, "›") : null,
      item.href ? el("a", { href: item.href }, item.text) : el("span", {}, item.text)])) : null,
    el("div", { class: "header-row" },
      el("div", {}, el("h1", {}, title), subtitle ? el("p", { class: "subtitle" }, subtitle) : null,
        opts.labels ? el("div", { class: "labels" }, opts.labels) : null),
      opts.actions ? el("div", { class: "header-actions" }, opts.actions) : null));
}

function card(title, body, options) {
  const opts = options || {};
  return el("div", { class: "card" },
    title ? el("div", { class: "card-title" }, title, opts.note ? el("span", { class: "muted" }, opts.note) : null)
          : null,
    opts.toolbar || null,
    el("div", { class: "card-body" + (opts.flush ? " flush" : "") }, body));
}

function stat(label, value, sub, tone) {
  return el("div", { class: "card stat" }, el("span", { class: "stat-label" }, label),
    el("span", { class: "stat-value" + (tone ? " " + tone : "") }, value),
    sub ? el("span", { class: "stat-sub" }, sub) : null);
}

function empty(title, text) {
  return el("div", { class: "empty" }, el("h3", {}, title), el("p", {}, text));
}

function donut(segments) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const radius = 15.9155;  // circumference 100
  const chart = svg("svg", { class: "donut", viewBox: "0 0 42 42" },
    svg("circle", { cx: 21, cy: 21, r: radius, fill: "none", stroke: "#e0e0e0", "stroke-width": 5 }));
  let offset = 25;
  for (const s of segments) {
    if (!s.value) continue;
    const length = (100 * s.value) / total;
    chart.append(svg("circle", { cx: 21, cy: 21, r: radius, fill: "none", stroke: s.color, "stroke-width": 5,
      "stroke-dasharray": `${length} ${100 - length}`, "stroke-dashoffset": offset }));
    offset -= length;
  }
  chart.append(svg("text", { x: 21, y: 21, "text-anchor": "middle", "dominant-baseline": "central",
    "font-size": 8, fill: "#151515" }, String(total)));
  chart.append(svg("text", { x: 21, y: 27.5, "text-anchor": "middle", "font-size": 3, fill: "#6a6e73" }, "hosts"));
  return el("div", { class: "donut-wrap" }, chart,
    el("ul", { class: "legend" }, segments.map((s) => el("li", {},
      el("span", { class: "swatch", style: `background: ${s.color}` }), `${s.label}: ${s.value}`))));
}

function sparkline(values) {
  const points = values.filter((v) => v !== null);
  if (points.length < 2) return el("span", { class: "muted" }, points.length ? points[0] + "%" : "-");
  const step = 100 / (points.length - 1);
  const path = points.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)} ${(26 - (v / 100) * 22 - 2).toFixed(1)}`)
    .join(" ");
  return svg("svg", { class: "spark", viewBox: "0 0 100 26", preserveAspectRatio: "none" },
    svg("path", { d: path, fill: "none", stroke: "#0066cc", "stroke-width": 2, "vector-effect": "non-scaling-stroke" }));
}

// Latest result per host (newest scan first in state.scans); fullOnly ignores selected-rules scans
function latestByHost(fullOnly) {
  const latest = new Map();
  for (const scan of state.scans) {
    if (!scan.raw || (fullOnly && scan.selected)) continue;
    for (const host of scan.hosts) {
      if (!latest.has(host.host)) latest.set(host.host, { host, scan });
    }
  }
  return [...latest.values()].sort((a, b) => a.host.host.localeCompare(b.host.host));
}

// ---------- views ----------
function viewOverview() {
  const latest = latestByHost(true);
  const ok = latest.filter((x) => x.host.compliant === true).length;
  const bad = latest.filter((x) => x.host.compliant === false).length;
  const scores = latest.map((x) => percent(x.host)).filter((v) => v !== null);
  const average = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) + "%" : "-";
  const last = state.scans[0];
  const hostRows = latest.map(({ host, scan }) => el("tr", {},
    el("td", {}, el("a", { href: hostUrl(host.host) }, host.host)),
    el("td", {}, statusLabel(host)),
    el("td", {}, progress(host)),
    el("td", { class: "hide-small" }, el("a", { href: scanUrl(scan) }, scan.baseline), el("span", { class: "sub" }, scan.time)),
    el("td", { class: "actions" }, hasResult(host) && host.compliant === false ? remediateButton(scan, [host.host], true) : null)));
  const recent = state.scans.slice(0, 6).map((scan) => el("tr", {},
    el("td", {}, el("a", { href: scanUrl(scan) }, scan.baseline), el("span", { class: "sub" }, scan.time)),
    el("td", {}, scopeLabel(scan)),
    el("td", { class: "hide-small" }, resultSummary(scan))));
  return [
    pageHeader("Overview", "Security baseline compliance of your hosts, from the latest OpenSCAP scans."),
    el("div", { class: "section" },
      el("div", { class: "grid-4" },
        stat("Hosts scanned", String(latest.length), "latest full-profile scan per host"),
        stat("Compliant", String(ok), null, ok ? "success" : null),
        stat("Not compliant", String(bad), null, bad ? "danger" : null),
        stat("Average score", average, last ? "last scan " + last.time : "no scans yet")),
      el("div", { class: "grid-2" },
        card("Compliance status", latest.length ? donut([
          { label: "Compliant", value: ok, color: "#3e8635" },
          { label: "Not compliant", value: bad, color: "#c9190b" },
          { label: "No report", value: latest.length - ok - bad, color: "#8a8d90" }])
          : empty("No results yet", "Run a full-profile scan to see host compliance."), { note: "full-profile scans" }),
        card("Recent scans", recent.length ? el("table", {}, el("tbody", {}, recent))
          : empty("No scans yet", "Run the job template that scans hosts."), { flush: true })),
      card("Hosts", latest.length ? el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Host"), el("th", {}, "Status"), el("th", {}, "Score"),
          el("th", { class: "hide-small" }, "Latest scan"), el("th", {}, ""))),
        el("tbody", {}, hostRows)) : empty("No hosts yet", "Hosts appear after their first full-profile scan."),
        { flush: true, note: "latest full-profile result" }))
  ];
}

function viewScans() {
  const search = el("input", { type: "search", placeholder: "Filter by host, baseline or rule", "aria-label": "Filter" });
  const scope = el("select", { "aria-label": "Scope" },
    el("option", { value: "all" }, "All scopes"), el("option", { value: "full" }, "Full profile"),
    el("option", { value: "selected" }, "Selected rules"));
  const count = el("span", { class: "count" });
  const tbody = el("tbody");
  const rows = state.scans.map((scan) => {
    const row = el("tr", {},
      el("td", {}, el("a", { href: scanUrl(scan) }, scan.baseline), el("span", { class: "sub" }, scan.folder)),
      el("td", {}, scopeLabel(scan)),
      el("td", { class: "hide-small nowrap" }, scan.time),
      el("td", { class: "num hide-small" }, scan.raw ? String(scan.hosts.length) : "-"),
      el("td", {}, resultSummary(scan)),
      el("td", { class: "num hide-small" }, scan.job ? "#" + scan.job : "-"),
      el("td", { class: "actions" }, scan.raw
        ? el("a", { class: "btn link", href: fileUrl(scan, "summary.html") }, "Summary")
        : el("a", { class: "btn link", href: "/scans/" + scan.folder + "/" }, "Files")));
    row.dataset.search = [scan.baseline, scan.folder, scan.profile].concat(scan.rules, scan.hosts.map((h) => h.host))
      .join(" ").toLowerCase();
    row.dataset.scope = scan.selected ? "selected" : "full";
    return row;
  });
  tbody.append(...rows);
  const apply = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const row of rows) {
      const visible = words.every((w) => row.dataset.search.includes(w)) && (scope.value === "all" || row.dataset.scope === scope.value);
      row.hidden = !visible;
      if (visible) shown += 1;
    }
    count.textContent = `${shown} of ${rows.length} scans`;
  };
  search.addEventListener("input", apply);
  scope.addEventListener("change", apply);
  apply();
  return [
    pageHeader("Scans", "Every OpenSCAP scan published by the scan job templates, newest first."),
    el("div", { class: "section" },
      card(null, rows.length ? el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Baseline"), el("th", {}, "Scope"), el("th", { class: "hide-small" }, "Scanned"),
          el("th", { class: "num hide-small" }, "Hosts"), el("th", {}, "Result"), el("th", { class: "num hide-small" }, "Job"), el("th", {}, ""))),
        tbody) : empty("No scans yet", "Run the job template that scans hosts."),
        { flush: true, toolbar: el("div", { class: "toolbar" }, search, scope, count) }))
  ];
}

function viewScan(folder) {
  const scan = state.scans.find((s) => s.folder === folder);
  if (!scan) return viewNotFound("Scan " + folder);
  const scanned = scan.hosts.filter(hasResult);
  const failing = scan.hosts.filter((h) => h.compliant === false).map((h) => h.host);
  const hostRows = scan.hosts.map((host) => el("tr", {},
    el("td", {}, el("a", { href: hostUrl(host.host) }, host.host)),
    el("td", {}, statusLabel(host)),
    el("td", {}, progress(host)),
    el("td", { class: "num hide-small" }, host.passed === "" || host.passed === undefined ? "-" : String(host.passed)),
    el("td", { class: "num hide-small" }, host.failed === "" || host.failed === undefined ? "-" : String(host.failed)),
    el("td", { class: "actions" },
      host.report ? el("a", { class: "btn link", href: fileUrl(scan, host.report) }, "Report") : null,
      host.satellite_report ? el("a", { class: "btn link", href: host.satellite_report, target: "_blank", rel: "noopener" },
        "Satellite", EXTERNAL()) : null,
      host.compliant === false ? remediateButton(scan, [host.host], true) : null)));
  const details = el("dl", { class: "dl" },
    el("div", {}, el("dt", {}, "Baseline"), el("dd", {}, scan.baseline)),
    el("div", {}, el("dt", {}, "Profile"), el("dd", { class: "mono" }, scan.profile || "-")),
    el("div", {}, el("dt", {}, "Scanned"), el("dd", {}, scan.time)),
    el("div", {}, el("dt", {}, "Job"), el("dd", {}, scan.job ? "#" + scan.job : "-")),
    el("div", {}, el("dt", {}, "Result"), el("dd", {}, scan.summary || "-")));
  return [
    pageHeader(scan.baseline, null, {
      breadcrumb: [{ text: "Scans", href: "#/scans" }, { text: scan.folder }],
      labels: [scopeLabel(scan), resultSummary(scan)],
      actions: scan.raw ? [el("a", { class: "btn secondary", href: fileUrl(scan, "summary.html") }, "Summary report"),
        failing.length ? remediateButton(scan, failing) : null] : [el("a", { class: "btn secondary", href: "/scans/" + scan.folder + "/" }, "Files")]
    }),
    el("div", { class: "section" },
      scan.raw ? card("Details", details) : card("Details", empty("No details", "This scan predates scan.json; open its files instead.")),
      scan.selected ? card("Selected rules", el("div", { class: "chips" },
        scan.rules.map((r) => el("span", { class: "label outline mono" }, r))), { note: scan.rules.length + " rules" }) : null,
      scan.raw ? card("Hosts", el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Host"), el("th", {}, "Status"), el("th", {}, "Score"),
          el("th", { class: "num hide-small" }, "Passed"), el("th", { class: "num hide-small" }, "Failed"), el("th", {}, ""))),
        el("tbody", {}, hostRows)), { flush: true, note: `${scanned.length} of ${scan.hosts.length} with a report` }) : null)
  ];
}

function hostHistory(name) {
  const history = [];
  for (const scan of state.scans) {
    const host = scan.hosts.find((h) => h.host === name);
    if (host) history.push({ scan, host });
  }
  return history;
}

function viewHosts() {
  const names = [...new Set(state.scans.flatMap((s) => s.hosts.map((h) => h.host)))].sort();
  const rows = names.map((name) => {
    const history = hostHistory(name);
    const full = history.filter((x) => !x.scan.selected && hasResult(x.host));
    const latest = full[0] || history[0];
    return el("tr", {},
      el("td", {}, el("a", { href: hostUrl(name) }, name)),
      el("td", {}, statusLabel(latest.host)),
      el("td", {}, progress(latest.host)),
      el("td", { class: "hide-small" }, sparkline(full.slice(0, 12).reverse().map((x) => percent(x.host)))),
      el("td", { class: "hide-small" }, el("a", { href: scanUrl(latest.scan) }, latest.scan.baseline),
        el("span", { class: "sub" }, latest.scan.time)),
      el("td", { class: "num hide-small" }, String(history.length)));
  });
  return [
    pageHeader("Hosts", "Latest full-profile result and score trend per host."),
    el("div", { class: "section" },
      card(null, rows.length ? el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Host"), el("th", {}, "Status"), el("th", {}, "Score"),
          el("th", { class: "hide-small" }, "Trend"), el("th", { class: "hide-small" }, "Latest scan"),
          el("th", { class: "num hide-small" }, "Scans"))),
        el("tbody", {}, rows)) : empty("No hosts yet", "Hosts appear after their first scan."), { flush: true }))
  ];
}

function viewHost(name) {
  const history = hostHistory(name);
  if (history.length === 0) return viewNotFound("Host " + name);
  const latestFull = history.find((x) => !x.scan.selected && hasResult(x.host));
  const rows = history.map(({ scan, host }) => el("tr", {},
    el("td", {}, el("a", { href: scanUrl(scan) }, scan.baseline), el("span", { class: "sub" }, scan.time)),
    el("td", {}, scopeLabel(scan)),
    el("td", {}, statusLabel(host)),
    el("td", {}, progress(host)),
    el("td", { class: "actions" },
      host.report ? el("a", { class: "btn link", href: fileUrl(scan, host.report) }, "Report") : null,
      host.satellite_report ? el("a", { class: "btn link", href: host.satellite_report, target: "_blank", rel: "noopener" },
        "Satellite", EXTERNAL()) : null)));
  const labels = latestFull ? [statusLabel(latestFull.host)] : [];
  return [
    pageHeader(name, latestFull ? `Latest full-profile scan: ${latestFull.scan.baseline}, ${latestFull.scan.time}` : null, {
      breadcrumb: [{ text: "Hosts", href: "#/hosts" }, { text: name }],
      labels,
      actions: latestFull && latestFull.host.compliant === false ? [remediateButton(latestFull.scan, [name])] : null
    }),
    el("div", { class: "section" },
      latestFull ? el("div", { class: "grid-4" },
        stat("Score", (percent(latestFull.host) ?? "-") + "%", "latest full-profile scan"),
        stat("Rules passed", String(latestFull.host.passed), null, "success"),
        stat("Rules failed", String(latestFull.host.failed), null, Number(latestFull.host.failed) ? "danger" : null),
        stat("Scans", String(history.length), "including selected-rules scans")) : null,
      card("Scan history", el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Scan"), el("th", {}, "Scope"), el("th", {}, "Status"),
          el("th", {}, "Score"), el("th", {}, ""))),
        el("tbody", {}, rows)), { flush: true }))
  ];
}

function viewNotFound(what) {
  return [pageHeader("Not found", null), el("div", { class: "section" },
    card(null, empty(what + " was not found", "It may have been removed by the retention job.")))];
}

// ---------- routing ----------
function render() {
  const parts = (location.hash.replace(/^#\/?/, "") || "").split("/").map(decodeURIComponent);
  let view, nav;
  if (parts[0] === "scans" && parts[1]) { view = viewScan(parts[1]); nav = "scans"; }
  else if (parts[0] === "scans") { view = viewScans(); nav = "scans"; }
  else if (parts[0] === "hosts" && parts[1]) { view = viewHost(parts.slice(1).join("/")); nav = "hosts"; }
  else if (parts[0] === "hosts") { view = viewHosts(); nav = "hosts"; }
  else { view = viewOverview(); nav = "overview"; }
  document.getElementById("page").replaceChildren(...view.filter(Boolean));
  for (const link of document.querySelectorAll("[data-nav]")) link.classList.toggle("active", link.dataset.nav === nav);
  document.body.classList.remove("nav-open");
  window.scrollTo(0, 0);
}

async function load() {
  state.config = (await getJson("/_report/config.json")) || {};
  if (state.config.title) document.title = state.config.title;
  let folders = [];
  try {
    folders = await listFolders();
  } catch (error) {
    document.getElementById("page").replaceChildren(pageHeader("Compliance reports", null),
      el("div", { class: "section" }, card(null, empty("Could not read the scans", error.message))));
    return;
  }
  const raws = await Promise.all(folders.map((folder) => getJson("/scans/" + folder + "/scan.json")));
  state.scans = folders.map((folder, i) => normalize(folder, raws[i]));
  state.loadedAt = new Date();
  document.getElementById("refreshed").textContent = "Updated " + state.loadedAt.toLocaleTimeString();
  render();
}

document.getElementById("nav-toggle").addEventListener("click", () => {
  const narrow = window.matchMedia("(max-width: 760px)").matches;
  document.body.classList.toggle(narrow ? "nav-open" : "nav-collapsed");
});
document.getElementById("refresh").addEventListener("click", load);
window.addEventListener("hashchange", render);
load();
