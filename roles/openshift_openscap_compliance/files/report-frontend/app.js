// OpenSCAP compliance report index (role openshift_openscap_compliance). No build step, no dependencies.
// Scan folders come from the httpd directory listing at /scans/ (the same volume as /), so folders the retention job
// deleted simply disappear. Each folder's scan.json (written by the scan job) holds the baseline and per-host results;
// older folders without it are listed with a link only. config.json (from the install role) sets the title and the
// automation portal launch page of the remediation job template ("Remediate" links; empty = no links).
"use strict";

const FOLDER = /^(\d{8})-(\d{6})-([^/]+)\/$/;
const MAX_SCANS = 200;

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value !== undefined && value !== null && value !== "") node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child !== undefined && child !== null) node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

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

function remediateLink(config, hosts, scan) {
  if (!config.remediate_url || hosts.length === 0) return null;
  const formData = { limit: hosts.join(",") };
  if (scan.profile_label) formData.satellite_openscap_compliance_profile = scan.profile_label;
  // A selected-rules scan remediates the same rules; otherwise the job template's default rule list stays
  if (scan.rules && scan.rules.length > 0) formData.satellite_openscap_compliance_selected_rules = scan.rules.join(",");
  const url = config.remediate_url + "?formData=" + encodeURIComponent(JSON.stringify(formData));
  return el("a", { class: "button", href: url, target: "_blank", rel: "noopener",
    title: "Open the job template " + (config.remediate_template || "") + " in the automation portal" }, "Remediate");
}

function statusBadge(host) {
  if (host.compliant === true) return el("span", { class: "badge pass" }, "Compliant");
  if (host.compliant === false) return el("span", { class: "badge fail" }, "Not compliant");
  return el("span", { class: "badge other" }, host.status || "No report");
}

function score(host) {
  const passed = Number(host.passed), failed = Number(host.failed);
  if (!Number.isFinite(passed) || !Number.isFinite(failed) || passed + failed === 0) return "";
  const percent = Math.round((100 * passed) / (passed + failed));
  return el("div", { class: "score", title: `${passed} passed, ${failed} failed` },
    el("div", { class: "bar" }, el("span", { style: `width: ${percent}%` })), `${percent}%`);
}

function renderScan(config, folder, scan) {
  const base = "/" + folder + "/";
  const title = scan ? (scan.profile_label || scan.profile) : FOLDER.exec(folder + "/")[3];
  const card = el("section", { class: "scan", "data-search": "" });
  const scannedHosts = scan ? (scan.hosts || []).filter((host) => host.compliant !== null && host.compliant !== undefined) : [];
  card.append(el("div", { class: "scan-head" },
    el("h2", {}, title),
    scan && scan.scope === "selected rules"
      ? el("span", { class: "badge other", title: (scan.rules || []).join(", ") }, `Selected rules (${(scan.rules || []).length})`)
      : null,
    el("span", { class: "muted" }, scan && scan.time ? scan.time : folderTime(folder)),
    scan && scan.summary ? el("span", { class: "muted hide-small" }, scan.summary) : null,
    scan && scan.job_id ? el("span", { class: "muted hide-small" }, "job " + scan.job_id) : null,
    el("span", { class: "links" },
      scan ? el("a", { href: base + "summary.html" }, "Summary") : el("a", { href: base }, "Reports"),
      scan ? remediateLink(config, scannedHosts.map((host) => host.host), scan) : null)));
  const search = [title, folder].concat(scan && scan.rules ? scan.rules : []);
  if (scan && (scan.hosts || []).length > 0) {
    const rows = scan.hosts.map((host) => {
      search.push(host.host);
      return el("tr", {},
        el("td", {}, host.report ? el("a", { href: base + host.report }, host.host) : host.host),
        el("td", {}, statusBadge(host)),
        el("td", {}, score(host)),
        el("td", { class: "num hide-small" }, host.passed === "" ? "" : `${host.passed} / ${host.failed}`),
        el("td", { class: "hide-small" }, host.satellite_report ? el("a", { href: host.satellite_report, target: "_blank", rel: "noopener" }, "Satellite") : ""),
        el("td", {}, host.compliant === null || host.compliant === undefined ? "" : remediateLink(config, [host.host], scan)));
    });
    card.append(el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Host"), el("th", {}, "Status"), el("th", {}, "Score"),
        el("th", { class: "hide-small" }, "Passed / failed"), el("th", { class: "hide-small" }, "ARF report"), el("th", {}, ""))),
      el("tbody", {}, rows)));
  }
  card.dataset.search = search.join(" ").toLowerCase();
  return card;
}

async function main() {
  const config = (await getJson("/_report/config.json")) || {};
  if (config.title) {
    document.title = config.title;
    document.getElementById("title").textContent = config.title;
  }
  const container = document.getElementById("scans");
  let folders;
  try {
    folders = await listFolders();
  } catch (error) {
    container.replaceChildren(el("p", { class: "muted" }, "Could not read the scan folders: " + error.message));
    return;
  }
  if (folders.length === 0) {
    container.replaceChildren(el("p", { class: "muted" }, "No scans yet. Run the job template OpenSCAP compliance | Scan hosts."));
    return;
  }
  const scans = await Promise.all(folders.map((folder) => getJson("/scans/" + folder + "/scan.json")));
  container.replaceChildren(...folders.map((folder, index) => renderScan(config, folder, scans[index])));
  const filter = document.getElementById("filter");
  const count = document.getElementById("count");
  const apply = () => {
    const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const card of container.children) {
      const visible = words.every((word) => card.dataset.search.includes(word));
      card.hidden = !visible;
      if (visible) shown += 1;
    }
    count.textContent = `${shown} of ${folders.length} scans`;
  };
  filter.addEventListener("input", apply);
  apply();
}

main();
