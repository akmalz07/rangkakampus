import { ICONS } from "./vendor/icons.js";
import {
  TYPES, isHost, ipToInt, intToIp, maskStr, netOf, bcastOf, validPrefix, cidr, vlsm, byId, portNames, linkMode,
  routers, hosts, vlanById, checks, autoAssign, ping, matrix,
} from "./net.js";
import { PRESETS, VLAN_COLORS } from "./presets.js";
import { configFor } from "./config.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const W = 1200, H = 640;
const TYPE_COLOR = { router: "#5d87ff", switch: "#0ea5a4", ap: "#f59e0b", pc: "#64748b", laptop: "#64748b", server: "#8b5cf6" };
const NAME_PREFIX = { router: "R", switch: "SW", ap: "AP", pc: "PC", laptop: "Laptop", server: "SRV" };
const LEVEL = {
  error: { label: "Ralat", icon: "solar:danger-circle-linear", cls: "text-error", bg: "bg-lighterror" },
  warn: { label: "Amaran", icon: "solar:danger-triangle-linear", cls: "text-warning", bg: "bg-lightwarning" },
  info: { label: "Info", icon: "solar:info-circle-linear", cls: "text-info", bg: "bg-lightinfo" },
};
const TITLES = {
  dashboard: ["Dashboard", "Ringkasan reka bentuk rangkaian semasa"],
  topologi: ["Topologi", "Lukis peranti dan sambungan, kemudian tetapkan VLAN dan alamat"],
  pelan: ["Pelan VLAN & subnet", "Pecahkan blok alamat kampus mengikut jabatan dengan VLSM"],
  semakan: ["Semakan", "Kesilapan alamat dan sambungan yang ditemui secara automatik"],
  laluan: ["Laluan paket", "Ikut satu ping dari peranti ke peranti, langkah demi langkah"],
  konfig: ["Konfigurasi", "Arahan Cisco IOS yang dijana untuk setiap peranti"],
  tentang: ["Cara ia berfungsi", "Logik, data dan had simulator ini"],
};

// ---------- state ----------
let topo = load() || PRESETS.campus.make();
let sel = null; // { kind: "device" | "link", id }
let connectMode = false, connectFrom = null;
let issues = [], hostMatrix = null, hostList = [];
let issueFilter = "all";
let currentTab = "dashboard";

function load() {
  try { const t = JSON.parse(localStorage.getItem("rk-topo")); return t && Array.isArray(t.devices) ? t : null; } catch { return null; }
}
function save() { localStorage.setItem("rk-topo", JSON.stringify(topo)); }
function analyse() {
  issues = checks(topo);
  hostList = hosts(topo).filter((h) => ipToInt(h.ip) != null).sort((a, b) => (a.vlan ?? 0) - (b.vlan ?? 0) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  hostMatrix = matrix(topo, hostList);
}
const vcolor = (id) => vlanById(topo, id)?.color || "#94a3b8";
const vlabel = (id) => { const v = vlanById(topo, id); return v ? `VLAN ${v.id} · ${v.name}` : `VLAN ${id ?? "-"}`; };
const issueIds = () => new Set(issues.filter((i) => i.level === "error").flatMap((i) => i.ids));

// ---------- layout: tabs, sidebar, theme ----------
function showTab(id) {
  if (!TITLES[id]) id = "dashboard";
  currentTab = id;
  document.querySelectorAll("#sidebarnav a").forEach((a) => a.classList.toggle("activemenu", a.dataset.tab === id));
  document.querySelectorAll(".tab-pane").forEach((t) => t.classList.toggle("active", t.id === `tab-${id}`));
  $("#page-title").textContent = TITLES[id][0];
  $("#page-sub").textContent = TITLES[id][1];
  history.replaceState(null, "", `#${id}`);
  closeMenu();
  window.scrollTo({ top: 0 });
  renderTab();
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-tab],[data-go]");
  if (!a) return;
  e.preventDefault();
  showTab(a.dataset.tab || a.dataset.go);
});
const openMenu = () => { $("#sidebar").classList.remove("-translate-x-full"); $("#backdrop").classList.remove("hidden"); };
const closeMenu = () => { $("#sidebar").classList.add("-translate-x-full"); $("#backdrop").classList.add("hidden"); };
$("#menu").addEventListener("click", openMenu);
$("#backdrop").addEventListener("click", closeMenu);
$("#theme").addEventListener("click", () => {
  const dark = document.documentElement.classList.toggle("dark");
  document.documentElement.classList.toggle("light", !dark);
  localStorage.setItem("rk-theme", dark ? "dark" : "light");
});
window.addEventListener("scroll", () => $(".top-header").classList.toggle("shadow-sm", window.scrollY > 40));

function toast(msg, action) {
  const t = $("#toast");
  t.innerHTML = esc(msg) + (action ? ` <button class="underline font-semibold ms-2 pointer-events-auto">${esc(action.label)}</button>` : "");
  t.classList.toggle("pointer-events-none", !action);
  if (action) t.querySelector("button").addEventListener("click", () => { action.run(); t.classList.add("opacity-0"); });
  t.classList.remove("opacity-0");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.classList.add("opacity-0", "pointer-events-none"); }, action ? 6000 : 2800);
}

// ---------- presets, import, export ----------
$("#preset").innerHTML = `<option value="">Pilih senario…</option>` + Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
$("#preset").addEventListener("change", (e) => {
  const k = e.target.value;
  if (!k) return;
  replaceTopo(PRESETS[k].make(), `${PRESETS[k].label} dimuatkan.`);
  e.target.value = "";
});
function replaceTopo(next, msg) {
  const prev = JSON.stringify(topo);
  topo = next; sel = null; connectFrom = null;
  save(); refresh();
  toast(msg, { label: "Buat asal", run: () => { topo = JSON.parse(prev); sel = null; save(); refresh(); } });
}
$("#export").addEventListener("click", () => download(`${slug(topo.name || "rangkaian")}.json`, JSON.stringify(topo, null, 2), "application/json"));
$("#import").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const t = JSON.parse(await f.text());
    if (!Array.isArray(t.devices) || !Array.isArray(t.links) || !Array.isArray(t.vlans)) throw new Error();
    replaceTopo(t, `${f.name} diimport.`);
  } catch { toast("Fail itu bukan reka bentuk RangkaKampus yang sah."); }
});
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- topology drawing ----------
function iconSvg(name, size, color, x = -size / 2, y = -size / 2) {
  const ic = ICONS[name];
  return ic ? `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 ${ic.w} ${ic.h}" style="color:${color}">${ic.body}</svg>` : "";
}
function subLabel(d) {
  if (isHost(d)) return d.ip ? `${d.ip}${validPrefix(d.prefix) ? "/" + d.prefix : ""}` : "tiada IP";
  if (d.type === "router") return `${(d.subifs || []).length} subinterface`;
  if (d.type === "ap") return `SSID ${vlanById(topo, d.vlan)?.name || "-"}`;
  return `${topo.links.filter((l) => l.a === d.id || l.b === d.id).length} port digunakan`;
}

function renderTopo(svg, { interactive = false, path = null } = {}) {
  const ids = byId(topo);
  const ports = interactive ? portNames(topo) : null;
  const bad = issueIds();
  const onPath = path ? new Set(path.nodes) : null;
  const pathLinks = path ? new Set(path.links) : null;
  const pid = `g-${svg.id}`;
  let s = `<defs><pattern id="${pid}" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" class="grid-dot"/></pattern></defs><rect class="bg" width="${W}" height="${H}" fill="url(#${pid})"/>`;
  s += `<g>`;
  for (const l of topo.links) {
    const a = ids.get(l.a), b = ids.get(l.b);
    if (!a || !b) continue;
    const m = linkMode(a, b);
    const isSel = sel?.kind === "link" && sel.id === l.id;
    const hot = pathLinks?.has(l.id);
    const color = hot ? path.color : m.mode === "trunk" ? "#7c8fac" : m.mode === "unsupported" ? "#fa896b" : vcolor(m.vlan);
    const dash = m.mode === "trunk" && !hot ? ` stroke-dasharray="8 5"` : "";
    const wdt = hot ? 5 : m.mode === "trunk" ? 3 : 2.5;
    s += `<g class="link${path && !hot ? " dim" : ""}" data-link="${l.id}">`;
    if (isSel) s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="var(--color-primary)" stroke-opacity=".3" stroke-width="12" stroke-linecap="round"/>`;
    s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${color}" stroke-width="${wdt}"${dash} stroke-linecap="round"/>`;
    s += `<line class="link-hit" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
    if (ports) {
      for (const [d, o] of [[a, b], [b, a]]) {
        const len = Math.hypot(o.x - d.x, o.y - d.y) || 1;
        const k = Math.min(0.4, 50 / len);
        const px = d.x + (o.x - d.x) * k, py = d.y + (o.y - d.y) * k;
        s += `<text x="${px}" y="${py}" class="sub" font-size="10" text-anchor="middle" dy="-4" style="font-size:11px">${esc(ports.get(`${l.id}:${d.id}`) || "")}</text>`;
      }
    }
    s += `</g>`;
  }
  s += `</g><g>`;
  for (const d of topo.devices) {
    const isSel = sel?.kind === "device" && sel.id === d.id;
    const isFrom = connectFrom === d.id;
    const ring = isHost(d) || d.type === "ap" ? vcolor(d.vlan) : null;
    const dim = onPath && !onPath.has(d.id);
    s += `<g class="node${dim ? " dim" : ""}" data-id="${d.id}" transform="translate(${d.x},${d.y})">`;
    if (path && onPath?.has(d.id) && d.id === path.nodes[path.nodes.length - 1]) s += `<circle class="pulse" r="34" fill="none" stroke="${path.color}" stroke-width="3"/>`;
    if (isSel || isFrom) s += `<rect x="-38" y="-38" width="76" height="76" rx="18" fill="none" stroke="var(--color-primary)" stroke-width="2.5" stroke-dasharray="${isFrom ? "5 4" : "0"}"/>`;
    s += `<rect class="tile" x="-30" y="-30" width="60" height="60" rx="14" stroke-width="${ring ? 2.5 : 1.5}" ${ring ? `style="stroke:${ring}"` : ""}/>`;
    s += iconSvg(TYPES[d.type].icon, 34, TYPE_COLOR[d.type]);
    if (ring) s += `<g transform="translate(22,-30)"><rect x="-4" y="-9" width="${String(d.vlan ?? "?").length * 7 + 14}" height="18" rx="9" fill="${ring}"/><text x="3" y="4" fill="#fff" font-size="11" font-weight="700">${esc(d.vlan ?? "?")}</text></g>`;
    if (bad.has(d.id) && !path) s += `<g transform="translate(-28,-28)"><circle r="9" fill="var(--color-error)"/><text y="4" text-anchor="middle" fill="#fff" font-size="12" font-weight="700">!</text></g>`;
    s += `<text class="lbl" y="50" text-anchor="middle">${esc(d.name)}</text><text class="sub" y="67" text-anchor="middle">${esc(subLabel(d))}</text>`;
    s += `</g>`;
  }
  s += `</g><g class="anim"></g>`;
  svg.innerHTML = s;
  if (!topo.devices.length) svg.insertAdjacentHTML("beforeend", `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="sub" style="font-size:16px">Kanvas kosong. Tambah router, switch dan PC dari bar di atas.</text>`);
}

function renderLegend() {
  $("#legend").innerHTML =
    topo.vlans.map((v) => `<span class="inline-flex items-center gap-1.5"><span class="inline-block w-4 h-1 rounded" style="background:${v.color}"></span>VLAN ${v.id} ${esc(v.name)}</span>`).join("") +
    `<span class="inline-flex items-center gap-1.5"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="#7c8fac" stroke-width="3" stroke-dasharray="6 4"/></svg>Trunk 802.1Q</span>`;
  $("#canvas-hint").textContent = connectMode
    ? connectFrom ? `Sambung: klik peranti kedua untuk ${byId(topo).get(connectFrom)?.name}. Tekan Esc untuk berhenti.` : "Sambung: klik peranti pertama, kemudian peranti kedua."
    : "Seret peranti untuk susun. Klik peranti atau kabel untuk ubah tetapan. Delete untuk buang.";
}

// ---------- canvas interaction ----------
const canvas = $("#canvas");
let drag = null;
function svgPoint(svg, e) {
  const p = svg.createSVGPoint();
  p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
canvas.addEventListener("pointerdown", (e) => {
  const node = e.target.closest(".node");
  const link = e.target.closest(".link");
  if (node) {
    const d = byId(topo).get(node.dataset.id);
    if (connectMode) return connectClick(d);
    const p = svgPoint(canvas, e);
    drag = { id: d.id, dx: p.x - d.x, dy: p.y - d.y, moved: false, x0: e.clientX, y0: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  } else if (link && !connectMode) {
    select({ kind: "link", id: link.dataset.link });
  } else {
    if (connectMode && connectFrom) { connectFrom = null; drawCanvas(); return; }
    select(null);
  }
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
  drag.moved = true;
  const p = svgPoint(canvas, e);
  const d = byId(topo).get(drag.id);
  d.x = Math.round(Math.min(W - 45, Math.max(45, p.x - drag.dx)));
  d.y = Math.round(Math.min(H - 75, Math.max(45, p.y - drag.dy)));
  drawCanvas();
});
const endDrag = () => {
  if (!drag) return;
  if (drag.moved) save();
  else select({ kind: "device", id: drag.id });
  drag = null;
};
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);

function connectClick(d) {
  if (!connectFrom) { connectFrom = d.id; drawCanvas(); return; }
  if (connectFrom === d.id) { connectFrom = null; drawCanvas(); return; }
  const ids = byId(topo);
  const a = ids.get(connectFrom);
  const exists = topo.links.some((l) => (l.a === a.id && l.b === d.id) || (l.a === d.id && l.b === a.id));
  const busy = [a, d].find((x) => isHost(x) && topo.links.some((l) => l.a === x.id || l.b === x.id));
  if (exists) toast("Dua peranti itu sudah bersambung.");
  else if (busy) toast(`${busy.name} hanya ada satu port rangkaian dan sudah bersambung.`);
  else {
    const id = `l${Date.now().toString(36)}`;
    topo.links.push({ id, a: a.id, b: d.id });
    const m = linkMode(a, d);
    toast(m.mode === "trunk" ? `${a.name} ↔ ${d.name}: trunk` : m.mode === "access" ? `${a.name} ↔ ${d.name}: port access VLAN ${m.vlan}` : `${a.name} ↔ ${d.name} disambung`);
    save();
  }
  connectFrom = null;
  refresh();
}
function setConnect(on) {
  connectMode = on; connectFrom = null;
  $("#connect").classList.toggle("btn", on);
  $("#connect").classList.toggle("btn-outline-primary", !on);
  drawCanvas();
}
$("#connect").addEventListener("click", () => setConnect(!connectMode));
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input,select,textarea")) return;
  if (currentTab !== "topologi") return;
  if (e.key === "Escape") { if (connectMode) setConnect(false); else select(null); }
  if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); removeSelected(); }
});
function removeSelected() {
  if (!sel) return;
  const prev = JSON.stringify(topo);
  let name;
  if (sel.kind === "device") {
    name = byId(topo).get(sel.id)?.name;
    topo.devices = topo.devices.filter((d) => d.id !== sel.id);
    topo.links = topo.links.filter((l) => l.a !== sel.id && l.b !== sel.id);
  } else {
    name = "Kabel";
    topo.links = topo.links.filter((l) => l.id !== sel.id);
  }
  sel = null;
  save(); refresh();
  toast(`${name} dibuang.`, { label: "Buat asal", run: () => { topo = JSON.parse(prev); save(); refresh(); } });
}

// palette
$("#palette").innerHTML = Object.entries(TYPES).map(([k, t]) => `<button data-add="${k}" class="btn-light-primary w-auto! rounded-md normal-case inline-flex items-center gap-1.5 text-sm py-1.5 px-3"><iconify-icon icon="${t.icon}" class="text-lg"></iconify-icon>${t.label}</button>`).join("");
$("#palette").addEventListener("click", (e) => {
  const b = e.target.closest("[data-add]");
  if (!b) return;
  const type = b.dataset.add;
  const pre = NAME_PREFIX[type];
  let n = 1;
  while (topo.devices.some((d) => d.name === `${pre}${n}`)) n++;
  const spot = freeSpot();
  const d = { id: `d${Date.now().toString(36)}`, type, name: `${pre}${n}`, x: spot.x, y: spot.y, vlan: isHost({ type }) || type === "ap" ? topo.vlans[0]?.id ?? null : null, ip: "", prefix: "", gw: "" };
  if (type === "router") d.subifs = [];
  topo.devices.push(d);
  save();
  sel = { kind: "device", id: d.id };
  refresh();
  if (!connectMode) toast(`${d.name} ditambah. Tekan Sambung untuk menyambungkannya.`);
});
function freeSpot() {
  for (let r = 0; r < 12; r++) for (let i = 0; i < 12; i++) {
    const x = 120 + ((i * 97 + r * 53) % 960), y = 90 + r * 41 % 460;
    if (topo.devices.every((d) => Math.hypot(d.x - x, d.y - y) > 110)) return { x, y };
  }
  return { x: 600, y: 320 };
}

$("#auto").addEventListener("click", () => {
  const prev = JSON.stringify(topo);
  const r = autoAssign(topo);
  if (!r.ok) return toast(r.msg);
  save(); refresh();
  toast(r.msg, { label: "Buat asal", run: () => { topo = JSON.parse(prev); save(); refresh(); } });
});

// ---------- properties panel ----------
function select(s) { sel = s; drawCanvas(); renderProps(); }

const field = (label, html) => `<label class="block mt-4 text-sm font-medium text-dark dark:text-white">${label}${html}</label>`;
const vlanOptions = (cur) => topo.vlans.map((v) => `<option value="${v.id}" ${v.id === cur ? "selected" : ""}>VLAN ${v.id} · ${esc(v.name)}</option>`).join("") + (cur != null && !vlanById(topo, cur) ? `<option value="${cur}" selected>VLAN ${cur} (tiada dalam senarai)</option>` : "");
const prefixOptions = (cur) => `<option value="">-</option>` + Array.from({ length: 23 }, (_, i) => 30 - i).map((p) => `<option value="${p}" ${+cur === p ? "selected" : ""}>/${p} · ${maskStr(p)}</option>`).join("");

function portTable(d) {
  const ids = byId(topo), ports = portNames(topo);
  const rows = topo.links.filter((l) => l.a === d.id || l.b === d.id).map((l) => {
    const o = ids.get(l.a === d.id ? l.b : l.a);
    const m = linkMode(d, o);
    return `<tr class="border-t border-border dark:border-darkborder"><td class="py-2 pe-3 font-mono">${esc(ports.get(`${l.id}:${d.id}`))}</td><td class="py-2 pe-3">${esc(o.name)}</td><td class="py-2">${m.mode === "trunk" ? "Trunk" : m.mode === "access" ? `<span style="color:${vcolor(m.vlan)}" class="font-semibold">Access VLAN ${m.vlan}</span>` : m.mode === "direct" ? "Terus" : "Tidak disokong"}</td></tr>`;
  }).join("");
  return rows ? `<table class="w-full text-sm mt-2"><thead><tr class="text-left text-xs uppercase tracking-wider text-bodytext dark:text-darklink"><th class="py-1">Port</th><th class="py-1">Ke</th><th class="py-1">Mod</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="text-sm mt-2">Belum bersambung.</p>`;
}
function deviceIssues(id) {
  const list = issues.filter((i) => i.ids.includes(id));
  return list.length
    ? `<div class="mt-5 space-y-2">${list.map(issueCard).join("")}</div>`
    : `<p class="mt-5 text-sm text-success inline-flex items-center gap-1.5"><iconify-icon icon="solar:check-circle-linear" class="text-lg"></iconify-icon>Tiada isu untuk peranti ini.</p>`;
}

function renderProps() {
  const el = $("#props");
  const ids = byId(topo);
  if (!sel || (sel.kind === "device" && !ids.get(sel.id)) || (sel.kind === "link" && !topo.links.find((l) => l.id === sel.id))) {
    sel = null;
    const counts = Object.keys(TYPES).map((k) => [k, topo.devices.filter((d) => d.type === k).length]).filter(([, n]) => n);
    el.innerHTML = `<h5 class="card-title">${esc(topo.name || "Reka bentuk")}</h5>
      <p class="card-subtitle mb-4">${topo.devices.length} peranti, ${topo.links.length} kabel, ${topo.vlans.length} VLAN</p>
      <div class="flex flex-wrap gap-2 mb-5">${counts.map(([k, n]) => `<span class="inline-flex items-center gap-1.5 rounded-full bg-lightgray dark:bg-darkgray/40 px-3 py-1 text-xs"><iconify-icon icon="${TYPES[k].icon}" style="color:${TYPE_COLOR[k]}"></iconify-icon>${n} ${TYPES[k].label}</span>`).join("")}</div>
      <h6 class="text-xs uppercase tracking-wider mb-2">Cara guna</h6>
      <ol class="list-decimal ps-5 space-y-1.5 text-sm">
        <li>Tambah peranti dari bar di atas.</li>
        <li>Tekan <strong>Sambung</strong>, klik dua peranti untuk menyambung kabel.</li>
        <li>Klik PC, laptop, server atau AP untuk pilih VLAN.</li>
        <li>Tekan <strong>Agih IP automatik</strong> untuk subnet dan alamat ikut pelan VLSM.</li>
        <li>Lihat <a href="#semakan" data-go="semakan" class="text-primary">Semakan</a> dan uji di <a href="#laluan" data-go="laluan" class="text-primary">Laluan paket</a>.</li>
      </ol>
      <label class="block mt-5 text-sm font-medium text-dark dark:text-white">Nama reka bentuk<input data-topo="name" class="form-control mt-1" value="${esc(topo.name || "")}"></label>`;
    return;
  }
  if (sel.kind === "link") {
    const l = topo.links.find((x) => x.id === sel.id);
    const a = ids.get(l.a), b = ids.get(l.b), ports = portNames(topo), m = linkMode(a, b);
    el.innerHTML = `<h5 class="card-title">Kabel</h5><p class="card-subtitle mb-4">${esc(a.name)} ↔ ${esc(b.name)}</p>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt>${esc(a.name)}</dt><dd class="font-mono">${esc(ports.get(`${l.id}:${a.id}`))}</dd>
        <dt>${esc(b.name)}</dt><dd class="font-mono">${esc(ports.get(`${l.id}:${b.id}`))}</dd>
        <dt>Mod</dt><dd>${m.mode === "trunk" ? "Trunk 802.1Q, membawa semua VLAN" : m.mode === "access" ? `Port access, ${esc(vlabel(m.vlan))}` : m.mode === "direct" ? "Kabel terus antara dua host" : "Router ke router (penghalaan tidak disimulasi)"}</dd>
      </dl>
      <p class="text-xs mt-4">Mod ditentukan oleh jenis peranti: ke PC, server atau AP ialah access, antara switch dan router ialah trunk.</p>
      <button data-act="delete" class="btn-light-error w-auto! rounded-md normal-case inline-flex items-center gap-2 text-sm py-1.5 mt-5"><iconify-icon icon="solar:trash-bin-minimalistic-linear" class="text-lg"></iconify-icon>Buang kabel</button>`;
    return;
  }
  const d = ids.get(sel.id);
  let h = `<div class="flex items-center gap-3 mb-1"><span class="h-11 w-11 rounded-md flex items-center justify-center bg-lightgray dark:bg-darkgray/40"><iconify-icon icon="${TYPES[d.type].icon}" class="text-2xl" style="color:${TYPE_COLOR[d.type]}"></iconify-icon></span><div><h5 class="card-title">${esc(d.name)}</h5><p class="card-subtitle">${TYPES[d.type].label}</p></div></div>`;
  h += field("Nama", `<input data-f="name" class="form-control mt-1" value="${esc(d.name)}">`);
  if (isHost(d)) {
    h += field("VLAN (port switch)", `<select data-f="vlan" class="mt-1 w-full">${vlanOptions(d.vlan)}</select>`);
    h += `<div class="grid grid-cols-2 gap-3">` + field("Alamat IP", `<input data-f="ip" class="form-control mt-1 font-mono" value="${esc(d.ip)}" placeholder="172.16.10.10">`) + field("Subnet mask", `<select data-f="prefix" class="mt-1 w-full">${prefixOptions(d.prefix)}</select>`) + `</div>`;
    h += field("Default gateway", `<input data-f="gw" class="form-control mt-1 font-mono" value="${esc(d.gw)}" placeholder="172.16.10.1">`);
    h += `<div class="flex flex-wrap gap-2 mt-4"><button data-act="suggest" class="btn-outline-primary normal-case inline-flex items-center gap-2 text-sm py-1.5"><iconify-icon icon="solar:magic-stick-3-linear" class="text-lg"></iconify-icon>Cadang alamat</button><button data-act="ping" class="btn-light-primary w-auto! rounded-md normal-case inline-flex items-center gap-2 text-sm py-1.5"><iconify-icon icon="solar:map-arrow-right-linear" class="text-lg"></iconify-icon>Ping dari sini</button></div>`;
  } else if (d.type === "ap") {
    h += field("VLAN untuk SSID ini", `<select data-f="vlan" class="mt-1 w-full">${vlanOptions(d.vlan)}</select>`);
    h += `<h6 class="text-xs uppercase tracking-wider mt-5">Port</h6>${portTable(d)}`;
  } else if (d.type === "switch") {
    h += `<h6 class="text-xs uppercase tracking-wider mt-5">Port</h6>${portTable(d)}`;
  } else if (d.type === "router") {
    const subs = d.subifs || [];
    h += `<div class="flex items-baseline justify-between mt-5"><h6 class="text-xs uppercase tracking-wider">Subinterface (gateway VLAN)</h6><button data-act="subs-plan" class="text-xs text-primary">Jana dari pelan</button></div>
      <table class="w-full text-sm mt-2"><thead><tr class="text-left text-xs text-bodytext dark:text-darklink"><th class="py-1 pe-2">VLAN</th><th class="py-1 pe-2">Alamat IP</th><th class="py-1 pe-2">Prefix</th><th></th></tr></thead><tbody>
      ${subs.map((s, i) => `<tr><td class="py-1 pe-2"><input data-sub="${i}" data-k="vlan" type="number" class="form-control py-1.5 w-[72px]" value="${esc(s.vlan)}"></td><td class="py-1 pe-2"><input data-sub="${i}" data-k="ip" class="form-control py-1.5 font-mono" value="${esc(s.ip)}"></td><td class="py-1 pe-2"><input data-sub="${i}" data-k="prefix" type="number" min="8" max="30" class="form-control py-1.5 w-[64px]" value="${esc(s.prefix)}"></td><td><button data-act="sub-del" data-i="${i}" class="text-error text-lg" aria-label="Buang"><iconify-icon icon="solar:trash-bin-minimalistic-linear"></iconify-icon></button></td></tr>`).join("")}
      </tbody></table>
      <button data-act="sub-add" class="text-sm text-primary mt-2 inline-flex items-center gap-1"><iconify-icon icon="solar:add-circle-linear"></iconify-icon>Tambah subinterface</button>
      <h6 class="text-xs uppercase tracking-wider mt-5">Port</h6>${portTable(d)}`;
  }
  h += `<div id="props-issues">${deviceIssues(d.id)}</div>`;
  h += `<button data-act="delete" class="btn-light-error w-auto! rounded-md normal-case inline-flex items-center gap-2 text-sm py-1.5 mt-5"><iconify-icon icon="solar:trash-bin-minimalistic-linear" class="text-lg"></iconify-icon>Buang ${esc(d.name)}</button>`;
  el.innerHTML = h;
}

$("#props").addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.topo) { topo[t.dataset.topo] = t.value; save(); return; }
  const d = sel?.kind === "device" && byId(topo).get(sel.id);
  if (!d) return;
  if (t.dataset.f) {
    const v = t.value.trim();
    if (t.dataset.f === "vlan") d.vlan = +v;
    else if (t.dataset.f === "prefix") d.prefix = v ? +v : "";
    else if (t.dataset.f === "name") d.name = v || d.name;
    else d[t.dataset.f] = v;
  } else if (t.dataset.sub != null) {
    const s = d.subifs[+t.dataset.sub];
    s[t.dataset.k] = t.dataset.k === "ip" ? t.value.trim() : +t.value;
  } else return;
  save(); analyse(); drawCanvas(); updateBadges();
  $("#props-issues").innerHTML = deviceIssues(d.id);
});
$("#props").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const d = sel?.kind === "device" && byId(topo).get(sel.id);
  const act = b.dataset.act;
  if (act === "delete") return removeSelected();
  if (!d) return;
  if (act === "suggest") {
    const sub = routers(topo).flatMap((r) => r.subifs || []).find((s) => s.vlan === d.vlan);
    const plan = vlsm(topo.base, topo.vlans).rows.find((r) => r.vlan.id === d.vlan);
    const gw = sub ? ipToInt(sub.ip) : plan?.gw;
    const p = sub ? +sub.prefix : plan?.prefix;
    if (gw == null || !validPrefix(p)) return toast(`Tiada subnet untuk VLAN ${d.vlan}. Tambah VLAN itu dalam pelan dahulu.`);
    const used = new Set(topo.devices.filter((x) => x.id !== d.id).map((x) => ipToInt(x.ip)).concat(routers(topo).flatMap((r) => (r.subifs || []).map((s) => ipToInt(s.ip)))));
    for (let ip = netOf(gw, p) + 1; ip < bcastOf(gw, p); ip++) if (!used.has(ip)) { Object.assign(d, { ip: intToIp(ip), prefix: p, gw: intToIp(gw) }); break; }
    save(); refresh();
    toast(`${d.name}: ${d.ip}/${d.prefix}, gateway ${d.gw}`);
  } else if (act === "ping") {
    $("#ping-src").value = d.id;
    pendingSrc = d.id;
    showTab("laluan");
  } else if (act === "subs-plan") {
    const plan = vlsm(topo.base, topo.vlans);
    if (!plan.ok) return toast(plan.error);
    d.subifs = plan.rows.map((x) => ({ vlan: x.vlan.id, ip: intToIp(x.gw), prefix: x.prefix }));
    save(); refresh();
  } else if (act === "sub-add") {
    (d.subifs ||= []).push({ vlan: topo.vlans.find((v) => !d.subifs.some((s) => s.vlan === v.id))?.id ?? 1, ip: "", prefix: 24 });
    save(); refresh();
  } else if (act === "sub-del") {
    d.subifs.splice(+b.dataset.i, 1);
    save(); refresh();
  }
});

// ---------- issue card ----------
function issueCard(i) {
  const L = LEVEL[i.level];
  return `<div class="flex gap-3 rounded-md ${L.bg} dark:bg-darkgray/30 p-3">
    <iconify-icon icon="${L.icon}" class="text-xl shrink-0 ${L.cls}"></iconify-icon>
    <div class="min-w-0 flex-1"><div class="font-semibold text-dark dark:text-white text-sm">${esc(i.title)}</div><div class="text-xs mt-0.5">${esc(i.detail)}</div></div>
    ${i.ids.length && currentTab !== "topologi" ? `<button data-show="${esc(i.ids[0])}" class="text-xs text-primary shrink-0 self-start">Tunjuk</button>` : ""}
  </div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-show]");
  if (!b) return;
  sel = { kind: "device", id: b.dataset.show };
  showTab("topologi");
});

// ---------- dashboard ----------
function kpi(icon, color, value, label, sub = "") {
  return `<div class="card"><div class="card-body p-5">
    <span class="h-10 w-10 rounded-md flex items-center justify-center ${color} mb-3"><iconify-icon icon="${icon}" class="text-xl"></iconify-icon></span>
    <div class="text-2xl font-bold text-dark dark:text-white leading-tight">${value}</div>
    <div class="text-sm">${label}</div>${sub ? `<div class="text-xs mt-1 text-bodytext/80 dark:text-darklink/80">${sub}</div>` : ""}
  </div></div>`;
}
function subnetOf(vid) {
  const s = routers(topo).flatMap((r) => r.subifs || []).find((x) => x.vlan === vid && ipToInt(x.ip) != null && validPrefix(x.prefix));
  if (s) return { net: netOf(ipToInt(s.ip), +s.prefix), prefix: +s.prefix, gw: s.ip };
  const p = vlsm(topo.base, topo.vlans).rows.find((r) => r.vlan.id === vid);
  return p ? { net: p.net, prefix: p.prefix, gw: intToIp(p.gw), planned: true } : null;
}
function vlanMatrix() {
  const V = topo.vlans;
  const cell = (a, b) => {
    let ok = 0, n = 0;
    hostList.forEach((h, i) => hostList.forEach((k, j) => {
      if (i === j || h.vlan !== a.id || k.vlan !== b.id) return;
      n++; if (hostMatrix[i][j]?.ok) ok++;
    }));
    return { ok, n };
  };
  return { V, cells: V.map((a) => V.map((b) => cell(a, b))) };
}
function renderDashboard() {
  const H = hosts(topo);
  const err = issues.filter((i) => i.level === "error").length;
  const warn = issues.filter((i) => i.level === "warn").length;
  const pairs = hostMatrix.flat().filter(Boolean);
  const okPairs = pairs.filter((c) => c.ok).length;
  const reach = pairs.length ? Math.round((okPairs / pairs.length) * 100) : 0;
  let usable = 0;
  for (const v of topo.vlans) { const s = subnetOf(v.id); if (s) usable += 2 ** (32 - s.prefix) - 3; }
  const withIp = H.filter((h) => ipToInt(h.ip) != null).length;
  $("#dash-kpis").innerHTML = [
    kpi("solar:server-square-linear", "bg-lightprimary text-primary", topo.devices.length, "Peranti", `${topo.links.length} kabel`),
    kpi("solar:layers-minimalistic-linear", "bg-lightinfo text-info", topo.vlans.length, "VLAN", `${routers(topo).flatMap((r) => r.subifs || []).length} gateway di router`),
    kpi("solar:hashtag-square-linear", "bg-lightsuccess text-success", `${withIp}<span class="text-base font-normal text-bodytext dark:text-darklink"> / ${usable}</span>`, "Alamat host digunakan", usable ? `${((withIp / usable) * 100).toFixed(1)}% daripada subnet` : ""),
    kpi("solar:danger-circle-linear", err ? "bg-lighterror text-error" : "bg-lightsuccess text-success", err, "Ralat", err ? "Perlu dibetulkan" : "Tiada"),
    kpi("solar:danger-triangle-linear", "bg-lightwarning text-warning", warn, "Amaran", `${issues.filter((i) => i.level === "info").length} info`),
    kpi("solar:map-arrow-right-linear", reach === 100 ? "bg-lightsuccess text-success" : "bg-lightwarning text-warning", `${reach}%`, "Ping berjaya", `${okPairs} daripada ${pairs.length} pasangan`),
  ].join("");

  // usage per VLAN
  $("#dash-usage").innerHTML = topo.vlans.map((v) => {
    const s = subnetOf(v.id);
    const n = H.filter((h) => h.vlan === v.id).length;
    const cap = s ? 2 ** (32 - s.prefix) - 3 : 0;
    const pct = cap ? Math.min(100, (n / cap) * 100) : 0;
    const planPct = cap ? Math.min(100, (+v.hosts / cap) * 100) : 0;
    return `<div>
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm mb-1.5">
        <span class="font-semibold text-dark dark:text-white"><span class="inline-block w-2.5 h-2.5 rounded-full me-1.5" style="background:${v.color}"></span>VLAN ${v.id} · ${esc(v.name)}</span>
        <span class="text-xs font-mono">${s ? `${cidr(s.net, s.prefix)} · gw ${esc(s.gw)}${s.planned ? " (pelan)" : ""}` : "tiada subnet"}</span>
      </div>
      <div class="relative h-3 rounded-full bg-lightgray dark:bg-darkgray/50 overflow-hidden">
        <div class="absolute inset-y-0 left-0 rounded-full opacity-25" style="width:${planPct}%;background:${v.color}"></div>
        <div class="absolute inset-y-0 left-0 rounded-full" style="width:${pct}%;background:${v.color}"></div>
      </div>
      <div class="flex justify-between text-xs mt-1"><span>${n} dilukis · ${v.hosts} dirancang</span><span>${cap ? `${cap} boleh guna · ${pct.toFixed(0)}% penuh` : ""}</span></div>
    </div>`;
  }).join("") || `<p class="text-sm">Tiada VLAN. Tambah di Pelan VLAN.</p>`;

  // health donut
  const badHosts = new Set(issues.filter((i) => i.level === "error").flatMap((i) => i.ids).filter((id) => isHost(byId(topo).get(id))));
  const good = H.length - badHosts.size;
  const frac = H.length ? good / H.length : 0;
  const C = 2 * Math.PI * 52;
  const ok = err === 0 && H.length > 0;
  $("#dash-health").innerHTML = `<div class="flex items-center gap-5">
      <svg viewBox="0 0 130 130" class="w-32 h-32 shrink-0 -rotate-90"><circle cx="65" cy="65" r="52" fill="none" stroke="var(--color-lighterror)" stroke-width="14"/><circle cx="65" cy="65" r="52" fill="none" stroke="var(--color-success)" stroke-width="14" stroke-linecap="round" stroke-dasharray="${C * frac} ${C}"/></svg>
      <div><div class="text-3xl font-bold text-dark dark:text-white">${good}<span class="text-lg font-normal text-bodytext dark:text-darklink">/${H.length}</span></div><div class="text-sm">host tanpa ralat</div></div>
    </div>
    <div class="mt-5 rounded-md p-3 flex gap-2 items-start ${ok ? "bg-lightsuccess" : "bg-lighterror"} dark:bg-darkgray/30">
      <iconify-icon icon="${ok ? "solar:check-circle-linear" : "solar:danger-circle-linear"}" class="text-xl ${ok ? "text-success" : "text-error"}"></iconify-icon>
      <div class="text-sm"><strong class="text-dark dark:text-white">${ok ? "Sedia dipasang" : H.length ? `${err} ralat perlu dibetulkan` : "Belum ada host"}</strong><br>${ok ? "Semua host ada IP, gateway yang betul dan boleh sampai ke gateway." : "Betulkan ralat sebelum konfigurasi dipasang pada peralatan."}</div>
    </div>`;

  // devices by type
  const maxN = Math.max(1, ...Object.keys(TYPES).map((k) => topo.devices.filter((d) => d.type === k).length));
  $("#dash-devices").innerHTML = Object.entries(TYPES).map(([k, t]) => {
    const n = topo.devices.filter((d) => d.type === k).length;
    return `<div class="flex items-center gap-3"><iconify-icon icon="${t.icon}" class="text-xl w-6" style="color:${TYPE_COLOR[k]}"></iconify-icon><span class="w-24 text-sm">${t.label}</span><div class="flex-1 h-2 rounded-full bg-lightgray dark:bg-darkgray/50"><div class="h-2 rounded-full" style="width:${(n / maxN) * 100}%;background:${TYPE_COLOR[k]}"></div></div><span class="w-6 text-right font-semibold text-dark dark:text-white">${n}</span></div>`;
  }).join("");

  // address space
  const plan = vlsm(topo.base, topo.vlans);
  if (plan.base) {
    const total = plan.base.size;
    const segs = plan.rows.map((r) => `<div title="VLAN ${r.vlan.id} ${esc(r.vlan.name)}: ${cidr(r.net, r.prefix)}" style="width:${(r.size / total) * 100}%;background:${r.vlan.color || vcolor(r.vlan.id)}"></div>`).join("");
    const used = plan.rows.reduce((a, r) => a + r.size, 0);
    $("#dash-space-sub").textContent = `${cidr(plan.base.net, plan.base.prefix)} · ${total} alamat`;
    $("#dash-space").innerHTML = `<div class="flex h-6 rounded-md overflow-hidden bg-lightgray dark:bg-darkgray/50 gap-px">${segs}</div>
      <div class="grid grid-cols-2 gap-4 mt-5">
        <div><div class="text-2xl font-bold text-dark dark:text-white">${((used / total) * 100).toFixed(0)}%</div><div class="text-xs">diperuntukkan kepada ${plan.rows.length} subnet (${used} alamat)</div></div>
        <div><div class="text-2xl font-bold text-dark dark:text-white">${total - used}</div><div class="text-xs">alamat bebas${plan.ok && plan.next != null ? `, bermula ${intToIp(plan.next)}` : ""}</div></div>
      </div>
      ${plan.ok ? "" : `<p class="text-xs text-error mt-3">${esc(plan.error)}</p>`}`;
  } else {
    $("#dash-space-sub").textContent = "";
    $("#dash-space").innerHTML = `<p class="text-sm text-error">${esc(plan.error)}</p>`;
  }

  // top issues
  $("#dash-issues").innerHTML = issues.length ? issues.slice(0, 4).map(issueCard).join("") + (issues.length > 4 ? `<p class="text-xs">dan ${issues.length - 4} lagi</p>` : "") : `<p class="text-sm text-success inline-flex items-center gap-1.5"><iconify-icon icon="solar:check-circle-linear" class="text-lg"></iconify-icon>Tiada isu ditemui.</p>`;

  // VLAN matrix
  const { V, cells } = vlanMatrix();
  $("#dash-vlanmatrix").innerHTML = V.length ? `<table class="text-sm border-separate border-spacing-1.5"><thead><tr><th class="text-left text-xs text-bodytext dark:text-darklink font-normal pe-3">Dari \\ Ke</th>${V.map((v) => `<th class="text-xs font-semibold px-2 text-center"><span class="inline-block w-2 h-2 rounded-full me-1" style="background:${v.color}"></span>${v.id} ${esc(v.name)}</th>`).join("")}</tr></thead><tbody>
    ${V.map((a, i) => `<tr><th class="text-left text-xs font-semibold pe-3 whitespace-nowrap"><span class="inline-block w-2 h-2 rounded-full me-1" style="background:${a.color}"></span>${a.id} ${esc(a.name)}</th>${cells[i].map((c) => {
      const cls = !c.n ? "bg-lightgray dark:bg-darkgray/30 text-bodytext" : c.ok === c.n ? "bg-lightsuccess text-success" : c.ok === 0 ? "bg-lighterror text-error" : "bg-lightwarning text-warning";
      return `<td class="rounded-md text-center px-3 py-2 min-w-[96px] font-semibold ${cls}">${c.n ? `${c.ok}/${c.n}` : "-"}</td>`;
    }).join("")}</tr>`).join("")}</tbody></table>
    <p class="text-xs mt-2">Setiap sel: bilangan ping berjaya daripada semua pasangan host antara dua VLAN itu. Pepenjuru ialah ping dalam VLAN yang sama.</p>` : `<p class="text-sm">Tiada VLAN.</p>`;
}

// ---------- plan tab ----------
function renderPlan() {
  $("#base").value = topo.base;
  const H = hosts(topo);
  $("#vlan-rows").innerHTML = topo.vlans.map((v, i) => `<tr class="border-t border-border dark:border-darkborder">
    <td class="py-1.5 pe-2"><div class="flex items-center gap-1.5"><input type="color" data-v="${i}" data-k="color" value="${v.color}" class="w-6 h-6 rounded cursor-pointer border-0 p-0 bg-transparent" aria-label="Warna"><input type="number" min="2" max="4094" data-v="${i}" data-k="id" class="form-control py-1.5 w-[76px]" value="${v.id}"></div></td>
    <td class="py-1.5 pe-2"><input data-v="${i}" data-k="name" class="form-control py-1.5 min-w-[120px]" value="${esc(v.name)}"></td>
    <td class="py-1.5 pe-2"><input type="number" min="1" max="60000" data-v="${i}" data-k="hosts" class="form-control py-1.5 w-[86px]" value="${v.hosts}"></td>
    <td class="py-1.5 pe-2 text-center">${H.filter((h) => h.vlan === v.id).length}</td>
    <td><button data-vdel="${i}" class="text-error text-lg" aria-label="Buang VLAN"><iconify-icon icon="solar:trash-bin-minimalistic-linear"></iconify-icon></button></td>
  </tr>`).join("");
  const plan = vlsm(topo.base, topo.vlans);
  $("#plan-status").innerHTML = plan.ok ? "" : `<span class="text-error">${esc(plan.error)}</span>`;
  if (!plan.base) { $("#plan-sub").textContent = ""; $("#plan-bar").innerHTML = ""; $("#plan-table").innerHTML = ""; $("#plan-steps").innerHTML = ""; return; }
  const total = plan.base.size;
  const used = plan.rows.reduce((a, r) => a + r.size, 0);
  $("#plan-sub").textContent = `${cidr(plan.base.net, plan.base.prefix)}: ${used} daripada ${total} alamat diperuntukkan, ${total - used} bebas`;
  $("#plan-bar").innerHTML = `<div class="flex h-9 rounded-md overflow-hidden bg-lightgray dark:bg-darkgray/50 gap-px text-[11px] font-semibold text-white">${plan.rows.map((r) => `<div class="flex items-center justify-center overflow-hidden whitespace-nowrap" style="width:${(r.size / total) * 100}%;background:${r.vlan.color}" title="${cidr(r.net, r.prefix)}">${r.size / total > 0.07 ? `${r.vlan.id} · /${r.prefix}` : ""}</div>`).join("")}</div>
    <div class="flex justify-between text-[11px] font-mono mt-1"><span>${intToIp(plan.base.net)}</span><span>${intToIp(plan.base.net + total - 1)}</span></div>`;
  $("#plan-table").innerHTML = `<thead><tr class="text-left text-xs uppercase tracking-wider text-bodytext dark:text-darklink">${["VLAN", "Host", "Subnet", "Gateway", "Julat host", "Broadcast", "Lebihan"].map((h) => `<th class="py-2 pe-3 whitespace-nowrap">${h}</th>`).join("")}</tr></thead><tbody>
    ${plan.rows.map((r) => `<tr class="border-t border-border dark:border-darkborder font-mono text-[12.5px] align-top">
      <td class="py-2 pe-3 font-sans whitespace-nowrap"><span class="inline-block w-2.5 h-2.5 rounded-full me-1.5" style="background:${r.vlan.color}"></span><strong class="text-dark dark:text-white">${r.vlan.id}</strong> ${esc(r.vlan.name)}</td>
      <td class="py-2 pe-3">${r.hosts}</td><td class="py-2 pe-3 whitespace-nowrap"><span class="text-dark dark:text-white">${cidr(r.net, r.prefix)}</span><br><span class="text-[11px]">${maskStr(r.prefix)}</span></td><td class="py-2 pe-3">${intToIp(r.gw)}</td>
      <td class="py-2 pe-3 whitespace-nowrap">${intToIp(r.firstHost)}<br>– ${intToIp(r.last)}</td><td class="py-2 pe-3">${intToIp(r.bcast)}</td><td class="py-2 pe-3">${r.spare}</td></tr>`).join("")}</tbody>`;
  $("#plan-steps").innerHTML = plan.rows.map((r, i) => `<li class="flex gap-3"><span class="h-7 w-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold text-white" style="background:${r.vlan.color}">${i + 1}</span><div>
      <strong class="text-dark dark:text-white">VLAN ${r.vlan.id} ${esc(r.vlan.name)}</strong>: ${r.hosts} host + 1 gateway = ${r.need} alamat. Tambah alamat rangkaian dan broadcast, jadi perlu ${r.need + 2}.
      Kuasa dua terkecil yang muat ialah 2<sup>${r.bits}</sup> = ${r.size}, jadi prefix /${32 - r.bits} (32 − ${r.bits}), mask ${maskStr(r.prefix)}.
      Blok bermula pada ${intToIp(r.net)} dan berakhir pada ${intToIp(r.bcast)}. Gateway ialah alamat pertama, ${intToIp(r.gw)}. Selepas itu ${r.spare} alamat masih kosong untuk pertumbuhan.
    </div></li>`).join("") + (plan.rows.length ? `<li class="flex gap-3"><span class="h-7 w-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold bg-lightgray dark:bg-darkgray/50">✓</span><div>VLAN disusun dari terbesar ke terkecil supaya setiap blok bermula pada sempadan saiznya sendiri. ${plan.ok ? `${total - used} alamat bebas${plan.next != null ? ` bermula pada ${intToIp(plan.next)}` : ""} untuk VLAN baharu.` : ""}</div></li>` : "");
}
$("#base").addEventListener("change", (e) => { topo.base = e.target.value.trim(); save(); refresh(); });
$("#vlan-rows").addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.v == null) return;
  const v = topo.vlans[+t.dataset.v];
  if (t.dataset.k === "id") {
    const old = v.id, nv = +t.value;
    if (!Number.isInteger(nv)) return;
    v.id = nv;
    for (const d of topo.devices) {
      if (d.vlan === old) d.vlan = nv;
      for (const s of d.subifs || []) if (s.vlan === old) s.vlan = nv;
    }
  } else if (t.dataset.k === "hosts") v.hosts = Math.max(1, +t.value || 1);
  else v[t.dataset.k] = t.value;
  save(); refresh();
});
$("#vlan-rows").addEventListener("click", (e) => {
  const b = e.target.closest("[data-vdel]");
  if (!b) return;
  topo.vlans.splice(+b.dataset.vdel, 1);
  save(); refresh();
});
$("#add-vlan").addEventListener("click", () => {
  let id = 10;
  while (topo.vlans.some((v) => v.id === id)) id += 10;
  topo.vlans.push({ id, name: `Jabatan ${topo.vlans.length + 1}`, hosts: 20, color: VLAN_COLORS[topo.vlans.length % VLAN_COLORS.length] });
  save(); refresh();
});
$("#apply-plan").addEventListener("click", () => $("#auto").click());

// ---------- checks tab ----------
function updateBadges() {
  const err = issues.filter((i) => i.level === "error").length;
  const warn = issues.filter((i) => i.level === "warn").length;
  const b = $("#nav-issues");
  b.textContent = err || warn || "";
  b.className = `ms-auto rounded-full px-2 text-[11px] py-0.5 ${err ? "bg-lighterror text-error" : warn ? "bg-lightwarning text-warning" : "hidden"}`;
}
function renderChecks() {
  const counts = { all: issues.length, error: 0, warn: 0, info: 0 };
  issues.forEach((i) => counts[i.level]++);
  $("#issues-sub").textContent = issues.length ? `${counts.error} ralat, ${counts.warn} amaran, ${counts.info} info` : "Tiada isu";
  $("#issue-filters").innerHTML = [["all", "Semua"], ["error", "Ralat"], ["warn", "Amaran"], ["info", "Info"]].map(([k, l]) => `<button data-filter="${k}" class="rounded-full px-3 py-1 text-xs ${issueFilter === k ? "bg-primary text-white" : "bg-lightgray dark:bg-darkgray/40"}">${l} ${counts[k]}</button>`).join("");
  const list = issues.filter((i) => issueFilter === "all" || i.level === issueFilter);
  $("#issues").innerHTML = list.length ? list.map(issueCard).join("") : `<div class="text-center py-8"><iconify-icon icon="solar:shield-check-linear" class="text-5xl text-success"></iconify-icon><p class="mt-2 text-sm">Tiada isu dalam kategori ini.</p></div>`;

  if (!hostList.length) { $("#matrix").innerHTML = `<p class="text-sm">Tiada host dengan alamat IP lagi.</p>`; return; }
  $("#matrix").innerHTML = `<table class="text-xs border-separate border-spacing-1"><thead><tr><th></th>${hostList.map((h) => `<th class="align-bottom font-semibold h-24"><div class="[writing-mode:vertical-rl] rotate-180 whitespace-nowrap mx-auto" style="color:${vcolor(h.vlan)}">${esc(h.name)}</div></th>`).join("")}</tr></thead><tbody>
    ${hostList.map((a, i) => `<tr><th class="text-left pe-2 whitespace-nowrap font-semibold" style="color:${vcolor(a.vlan)}">${esc(a.name)}</th>${hostList.map((b, j) => {
      const c = hostMatrix[i][j];
      if (!c) return `<td class="w-7 h-7 rounded bg-lightgray dark:bg-darkgray/30"></td>`;
      return `<td><button data-cell="${i},${j}" title="${esc(a.name)} → ${esc(b.name)}: ${esc(c.why)}" class="w-7 h-7 rounded flex items-center justify-center ${c.ok ? "bg-lightsuccess text-success" : "bg-lighterror text-error"}"><iconify-icon icon="${c.ok ? "solar:check-read-linear" : "solar:close-circle-linear"}" class="text-base"></iconify-icon></button></td>`;
    }).join("")}</tr>`).join("")}</tbody></table>`;
}
$("#issue-filters").addEventListener("click", (e) => { const b = e.target.closest("[data-filter]"); if (b) { issueFilter = b.dataset.filter; renderChecks(); } });
$("#matrix").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cell]");
  if (!b) return;
  const [i, j] = b.dataset.cell.split(",").map(Number);
  pendingSrc = hostList[i].id;
  pendingDst = hostList[j].ip;
  pendingRun = true;
  showTab("laluan");
});

// ---------- trace tab ----------
let pendingSrc = null, pendingDst = null, pendingRun = false, animToken = 0, lastTrace = null;
function renderTraceControls() {
  const H = hosts(topo).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const src = pendingSrc || $("#ping-src").value || H[0]?.id;
  const dstOpts = H.filter((h) => ipToInt(h.ip) != null).map((h) => [h.ip, `${h.name} · ${h.ip}`])
    .concat(routers(topo).flatMap((r) => (r.subifs || []).filter((s) => ipToInt(s.ip) != null).map((s) => [s.ip, `${r.name} · gateway VLAN ${s.vlan} · ${s.ip}`])));
  const dst = pendingDst || $("#ping-dst").value || dstOpts.find(([ip]) => ip !== byId(topo).get(src)?.ip)?.[0];
  $("#ping-src").innerHTML = H.map((h) => `<option value="${h.id}" ${h.id === src ? "selected" : ""}>${esc(h.name)}${h.ip ? ` · ${esc(h.ip)}` : ""}</option>`).join("");
  $("#ping-dst").innerHTML = dstOpts.map(([ip, l]) => `<option value="${esc(ip)}" ${ip === dst ? "selected" : ""}>${esc(l)}</option>`).join("");
  pendingSrc = pendingDst = null;
  if (pendingRun) { pendingRun = false; runTrace(); }
  else if (lastTrace) drawTrace(lastTrace, false);
  else renderTopo($("#trace-canvas"));
  $("#trace-canvas").classList.add("readonly");
}
function linksOnPath(hops) {
  const out = [];
  for (let i = 0; i < hops.length - 1; i++) {
    const l = topo.links.find((x) => (x.a === hops[i] && x.b === hops[i + 1]) || (x.b === hops[i] && x.a === hops[i + 1]));
    if (l) out.push(l.id);
  }
  return out;
}
function runTrace() {
  const src = $("#ping-src").value, dst = $("#ping-dst").value;
  if (!src || !dst) return;
  lastTrace = { src, dst, res: ping(topo, src, dst) };
  drawTrace(lastTrace, true);
}
function drawTrace(t, animateIt) {
  const ids = byId(topo);
  if (!ids.get(t.src)) { lastTrace = null; renderTopo($("#trace-canvas")); return; }
  const r = t.res;
  const svg = $("#trace-canvas");
  const reqHops = r.request.hops, repHops = r.reply?.hops || [];
  const nodes = [...new Set([...reqHops, ...repHops])];
  renderTopo(svg, { path: { nodes, links: linksOnPath(reqHops).concat(linksOnPath(repHops)), color: r.ok ? "#13deb9" : "#fa896b" } });
  const sec = (title, part, icon) => part ? `<h6 class="text-xs uppercase tracking-wider mt-4 mb-2 flex items-center gap-1.5"><iconify-icon icon="${icon}"></iconify-icon>${title}</h6><ol class="space-y-2">${part.steps.map((s) => {
    const m = { ok: ["solar:check-circle-linear", "text-success"], fail: ["solar:close-circle-linear", "text-error"], warn: ["solar:danger-triangle-linear", "text-warning"], info: ["solar:arrow-right-linear", "text-primary"] }[s.kind];
    return `<li class="flex gap-2 text-sm"><iconify-icon icon="${m[0]}" class="text-lg shrink-0 ${m[1]}"></iconify-icon><span>${esc(s.text)}</span></li>`;
  }).join("")}</ol>` : "";
  const hopNames = (h) => h.map((id) => ids.get(id)?.name).join(" → ");
  $("#trace-steps").innerHTML = `<p class="text-xs font-mono bg-lightgray dark:bg-darkgray/40 rounded-md p-2">${esc(hopNames(reqHops))}</p>` + sec("Echo request", r.request, "solar:arrow-right-up-linear") + sec("Echo reply", r.reply, "solar:arrow-left-down-linear");
  $("#ping-result").innerHTML = r.ok
    ? `<span class="inline-flex items-center gap-1.5 rounded-full bg-lightsuccess text-success px-3 py-1 text-sm font-semibold"><iconify-icon icon="solar:check-circle-linear"></iconify-icon>Ping berjaya · ${reqHops.length - 1} lompatan</span>`
    : `<span class="inline-flex items-center gap-1.5 rounded-full bg-lighterror text-error px-3 py-1 text-sm font-semibold"><iconify-icon icon="solar:close-circle-linear"></iconify-icon>${r.reply && !r.reply.ok ? "Permintaan sampai, balasan gagal" : "Ping gagal"}</span>`;
  if (animateIt) animate(svg, [[reqHops, "#5d87ff"], [repHops, "#13deb9"]], r.ok);
}
function animate(svg, legs, ok) {
  const token = ++animToken;
  const ids = byId(topo);
  const g = svg.querySelector(".anim");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const segs = [];
  for (const [hops, color] of legs) for (let i = 0; i < hops.length - 1; i++) {
    const a = ids.get(hops[i]), b = ids.get(hops[i + 1]);
    if (a && b) segs.push({ a, b, color, len: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  if (!segs.length || reduce) return;
  g.innerHTML = `<circle r="10" fill="#5d87ff" stroke="#fff" stroke-width="3"/><g class="env"></g>`;
  const dot = g.querySelector("circle");
  const speed = 0.42; // px per ms
  let k = 0, start = null;
  const step = (ts) => {
    if (token !== animToken) return;
    if (start == null) start = ts;
    const s = segs[k];
    const f = Math.min(1, ((ts - start) * speed) / Math.max(1, s.len));
    dot.setAttribute("cx", s.a.x + (s.b.x - s.a.x) * f);
    dot.setAttribute("cy", s.a.y + (s.b.y - s.a.y) * f);
    dot.setAttribute("fill", s.color);
    if (f >= 1) { k++; start = ts + 120; }
    if (k < segs.length) requestAnimationFrame(step);
    else if (!ok) { dot.setAttribute("fill", "#fa896b"); }
    else setTimeout(() => { if (token === animToken) g.innerHTML = ""; }, 600);
  };
  requestAnimationFrame(step);
}
$("#ping-run").addEventListener("click", runTrace);

// ---------- config tab ----------
function renderConfig() {
  const list = [...topo.devices].sort((a, b) => ["router", "switch", "ap", "server", "pc", "laptop"].indexOf(a.type) - ["router", "switch", "ap", "server", "pc", "laptop"].indexOf(b.type) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const cur = $("#cfg-dev").value && byId(topo).get($("#cfg-dev").value) ? $("#cfg-dev").value : list[0]?.id;
  $("#cfg-dev").innerHTML = list.map((d) => `<option value="${d.id}" ${d.id === cur ? "selected" : ""}>${esc(d.name)} (${TYPES[d.type].label})</option>`).join("");
  const d = byId(topo).get(cur);
  $("#cfg-out").textContent = d ? configFor(topo, d) : "Tiada peranti.";
}
$("#cfg-dev").addEventListener("change", renderConfig);
$("#cfg-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#cfg-out").textContent); toast("Konfigurasi disalin."); } catch { toast("Tidak dapat menyalin. Pilih teks dan salin secara manual."); }
});
$("#cfg-all").addEventListener("click", () => {
  const text = topo.devices.filter((d) => ["router", "switch"].includes(d.type) || isHost(d)).map((d) => `!==================== ${d.name} ====================\n${configFor(topo, d)}`).join("\n\n");
  download(`${slug(topo.name || "rangkaian")}-config.txt`, text, "text/plain");
});

// ---------- refresh ----------
function drawCanvas() { renderTopo(canvas, { interactive: true }); renderLegend(); }
function renderTab() {
  if (currentTab === "dashboard") renderDashboard();
  if (currentTab === "topologi") { drawCanvas(); renderProps(); }
  if (currentTab === "pelan") renderPlan();
  if (currentTab === "semakan") renderChecks();
  if (currentTab === "laluan") renderTraceControls();
  if (currentTab === "konfig") renderConfig();
}
function refresh() {
  analyse();
  updateBadges();
  if (lastTrace) lastTrace.res = ping(topo, lastTrace.src, lastTrace.dst);
  renderTab();
}

refresh();
showTab(location.hash.slice(1) || "dashboard");
