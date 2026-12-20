// Core network logic: IPv4 maths, VLSM planning, checks and packet tracing.
// Pure functions with no DOM, so scripts/test.mjs can run them in Node.

export const TYPES = {
  router: { label: "Router", icon: "mdi:router-network", host: false },
  switch: { label: "Switch", icon: "mdi:lan", host: false },
  ap: { label: "Access point", icon: "mdi:access-point-network", host: false },
  pc: { label: "PC", icon: "mdi:monitor", host: true },
  laptop: { label: "Laptop", icon: "mdi:laptop", host: true },
  server: { label: "Server", icon: "mdi:server", host: true },
};
export const isHost = (n) => !!TYPES[n?.type]?.host;
const BRIDGES = new Set(["switch", "ap"]);

// ---------- IPv4 ----------
export function ipToInt(s) {
  if (typeof s !== "string") return null;
  const p = s.trim().split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || +x > 255) return null;
    n = n * 256 + +x;
  }
  return n;
}
export const intToIp = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");
export const maskInt = (p) => (p <= 0 ? 0 : (0xffffffff << (32 - p)) >>> 0);
export const maskStr = (p) => intToIp(maskInt(p));
export const netOf = (ip, p) => (ip & maskInt(p)) >>> 0;
export const bcastOf = (ip, p) => (netOf(ip, p) | (~maskInt(p) >>> 0)) >>> 0;
export const sameNet = (a, b, p) => netOf(a, p) === netOf(b, p);
export const validPrefix = (p) => Number.isInteger(+p) && +p >= 8 && +p <= 30;
export function parseCidr(s) {
  const m = String(s || "").trim().match(/^([\d.]+)\/(\d{1,2})$/);
  if (!m) return null;
  const ip = ipToInt(m[1]);
  const prefix = +m[2];
  if (ip == null || prefix < 8 || prefix > 30) return null;
  return { ip, prefix, net: netOf(ip, prefix), size: 2 ** (32 - prefix), aligned: netOf(ip, prefix) === ip };
}
export const cidr = (net, p) => `${intToIp(net)}/${p}`;

// ---------- VLSM ----------
// Each VLAN needs its hosts plus one address for the gateway, plus the network
// and broadcast addresses. Largest first keeps every block aligned.
export function vlsm(base, vlans) {
  const b = parseCidr(base);
  if (!b) return { ok: false, error: "Alamat rangkaian asas tidak sah. Contoh: 172.16.10.0/24", rows: [] };
  const rows = vlans
    .filter((v) => +v.hosts > 0)
    .map((v) => {
      const need = +v.hosts + 1;
      const bits = Math.max(2, Math.ceil(Math.log2(need + 2)));
      return { vlan: v, hosts: +v.hosts, need, bits, size: 2 ** bits, prefix: 32 - bits };
    })
    .sort((a, b2) => b2.size - a.size || a.vlan.id - b2.vlan.id);
  let cur = b.net;
  const end = b.net + b.size;
  const out = [];
  for (const r of rows) {
    if (cur + r.size > end) {
      return { ok: false, error: `Tidak muat: VLAN ${r.vlan.id} (${r.vlan.name}) perlukan blok /${r.prefix} (${r.size} alamat) tetapi hanya ${end - cur} alamat tinggal dalam ${base}. Besarkan rangkaian asas.`, rows: out, base: b };
    }
    out.push({ ...r, net: cur, gw: cur + 1, first: cur + 1, firstHost: cur + 2, last: cur + r.size - 2, bcast: cur + r.size - 1, usable: r.size - 2, spare: r.size - 2 - r.need });
    cur += r.size;
  }
  return { ok: true, rows: out, base: b, used: cur - b.net, free: end - cur, next: cur < end ? cur : null, aligned: b.aligned };
}

// ---------- topology helpers ----------
export const byId = (topo) => new Map(topo.devices.map((d) => [d.id, d]));
export function adjacency(topo) {
  const m = new Map(topo.devices.map((d) => [d.id, []]));
  for (const l of topo.links) {
    if (!m.has(l.a) || !m.has(l.b)) continue;
    m.get(l.a).push({ other: l.b, link: l });
    m.get(l.b).push({ other: l.a, link: l });
  }
  return m;
}
export const routers = (topo) => topo.devices.filter((d) => d.type === "router");
export const hosts = (topo) => topo.devices.filter(isHost);
export const vlanById = (topo, id) => topo.vlans.find((v) => v.id === +id);

// Link mode as a switch engineer would configure it.
export function linkMode(a, b) {
  if (isHost(a) && isHost(b)) return { mode: "direct" };
  if (isHost(a) || isHost(b)) return { mode: "access", vlan: isHost(a) ? a.vlan : b.vlan };
  if (a.type === "router" && b.type === "router") return { mode: "unsupported" };
  if (a.type === "ap" && b.type === "ap") return { mode: "trunk" };
  if (a.type === "ap" || b.type === "ap") return { mode: "access", vlan: a.type === "ap" ? a.vlan : b.vlan };
  return { mode: "trunk" };
}
export function carries(a, b, v) {
  const m = linkMode(a, b);
  if (m.mode === "direct") return a.vlan === v && b.vlan === v;
  if (m.mode === "access") return m.vlan === v;
  return m.mode === "trunk";
}

// Port names, in the style of Cisco Packet Tracer.
export function portNames(topo) {
  const ids = byId(topo);
  const names = new Map(); // key `${linkId}:${deviceId}`
  for (const d of topo.devices) {
    let fa = 1, gi = 1, g = 0;
    for (const l of topo.links.filter((x) => x.a === d.id || x.b === d.id)) {
      const o = ids.get(l.a === d.id ? l.b : l.a);
      if (!o) continue;
      let n;
      if (d.type === "router") n = `G0/${g++}`;
      else if (d.type === "switch") n = isHost(o) || o.type === "ap" ? `Fa0/${fa++}` : `G0/${gi++}`;
      else if (d.type === "ap") n = isHost(o) ? "WLAN" : "Eth0";
      else n = d.type === "laptop" ? "Wi-Fi" : "Fa0";
      names.set(`${l.id}:${d.id}`, n);
    }
  }
  return names;
}
// The router port that carries the subinterfaces: the first one facing a switch or AP.
export function trunkPort(topo, router) {
  const ids = byId(topo);
  const ports = portNames(topo);
  const l = topo.links.find((x) => (x.a === router.id || x.b === router.id) && ["switch", "ap"].includes(ids.get(x.a === router.id ? x.b : x.a)?.type));
  return l ? ports.get(`${l.id}:${router.id}`) : "G0/0";
}

// Layer 2 flood: every device a frame tagged with VLAN v can reach from start.
export function l2Reach(topo, startId, v) {
  const ids = byId(topo);
  const adj = adjacency(topo);
  const prev = new Map([[startId, null]]);
  const q = [startId];
  while (q.length) {
    const id = q.shift();
    const n = ids.get(id);
    if (id !== startId && !BRIDGES.has(n.type)) continue;
    for (const { other } of adj.get(id) || []) {
      if (prev.has(other)) continue;
      if (!carries(n, ids.get(other), v)) continue;
      prev.set(other, id);
      q.push(other);
    }
  }
  return prev;
}
function pathTo(prev, id) {
  const p = [];
  for (let c = id; c != null; c = prev.get(c)) p.unshift(c);
  return p;
}
function owns(n, ip, v) {
  if (isHost(n)) return ipToInt(n.ip) === ip;
  if (n.type === "router") return (n.subifs || []).some((s) => s.vlan === v && ipToInt(s.ip) === ip);
  return false;
}

// ---------- packet tracing ----------
const S = (kind, text) => ({ kind, text });

function whyMissing(topo, ip, v) {
  const ids = byId(topo);
  const owner = hosts(topo).find((h) => ipToInt(h.ip) === ip);
  if (!owner) {
    const r = routers(topo).find((x) => (x.subifs || []).some((s) => ipToInt(s.ip) === ip));
    if (r) return `${intToIp(ip)} ialah gateway ${r.name} untuk VLAN lain, bukan VLAN ${v}.`;
    return `Tiada peranti menggunakan alamat ${intToIp(ip)}.`;
  }
  if (owner.vlan !== v) return `${owner.name} memang ada alamat ${intToIp(ip)}, tetapi portnya dalam VLAN ${owner.vlan}, bukan VLAN ${v}. Alamat dan VLAN tidak sepadan.`;
  const links = topo.links.filter((l) => l.a === owner.id || l.b === owner.id);
  if (!links.length) return `${owner.name} tidak bersambung ke mana-mana.`;
  const ap = links.map((l) => ids.get(l.a === owner.id ? l.b : l.a)).find((o) => o?.type === "ap" && o.vlan !== owner.vlan);
  if (ap) return `${owner.name} disambung ke ${ap.name}, tetapi ${ap.name} hanya membawa VLAN ${ap.vlan}.`;
  return `Tiada laluan Layer 2 yang membawa VLAN ${v} ke ${owner.name}. Semak trunk dan sambungan switch.`;
}

function deliver(topo, fromId, v, ip, steps) {
  const ids = byId(topo);
  const prev = l2Reach(topo, fromId, v);
  const found = [...prev.keys()].filter((id) => id !== fromId && owns(ids.get(id), ip, v));
  if (!found.length) return null;
  if (found.length > 1) steps.push(S("warn", `Konflik IP: ${found.map((id) => ids.get(id).name).join(" dan ")} sama-sama menjawab ARP untuk ${intToIp(ip)}. Paket mungkin sampai ke peranti yang salah.`));
  return { node: ids.get(found[0]), path: pathTo(prev, found[0]) };
}

function via(topo, path) {
  const ids = byId(topo);
  const mid = path.slice(1, -1).map((id) => ids.get(id).name);
  return mid.length ? ` melalui ${mid.join(" → ")}` : " terus";
}

function routeFrom(topo, router, ip, steps) {
  const own = (router.subifs || []).find((s) => ipToInt(s.ip) === ip);
  if (own) {
    steps.push(S("ok", `${intToIp(ip)} ialah alamat ${router.name} sendiri (subinterface VLAN ${own.vlan}). ${router.name} menjawab.`));
    return { ok: true, hops: [router.id] };
  }
  const s = (router.subifs || []).find((x) => ipToInt(x.ip) != null && sameNet(ipToInt(x.ip), ip, +x.prefix));
  if (!s) {
    steps.push(S("fail", `${router.name} tiada laluan ke ${intToIp(ip)}: tiada subinterface dalam subnet itu, dan tiada laluan lain. Paket dibuang.`));
    return { ok: false, hops: [router.id] };
  }
  const port = trunkPort(topo, router);
  steps.push(S("info", `${router.name} semak jadual laluan: ${cidr(netOf(ip, +s.prefix), +s.prefix)} bersambung terus pada ${port}.${s.vlan}. Paket keluar dengan tag VLAN ${s.vlan}.`));
  const r = deliver(topo, router.id, s.vlan, ip, steps);
  if (!r) {
    steps.push(S("fail", `ARP dari ${router.name} untuk ${intToIp(ip)} tiada jawapan. ${whyMissing(topo, ip, s.vlan)}`));
    return { ok: false, hops: [router.id] };
  }
  steps.push(S("ok", `${r.node.name} jawab ARP. Paket sampai${via(topo, r.path)}.`));
  return { ok: true, hops: r.path, dest: r.node };
}

// Send one IP packet from a host to an address, as the host's own settings decide.
export function sendFrom(topo, src, ip) {
  const steps = [];
  const fail = (t, hops = [src.id]) => (steps.push(S("fail", t)), { ok: false, hops, steps });
  const me = ipToInt(src.ip);
  const p = +src.prefix;
  if (me == null) return fail(`${src.name} tiada alamat IP yang sah.`);
  if (!validPrefix(p)) return fail(`${src.name} tiada subnet mask yang sah.`);
  if (!topo.links.some((l) => l.a === src.id || l.b === src.id)) return fail(`${src.name} tidak bersambung ke mana-mana.`);
  if (me === ip) return (steps.push(S("ok", "Destinasi ialah peranti ini sendiri.")), { ok: true, hops: [src.id], steps });
  const net = cidr(netOf(me, p), p);
  if (sameNet(me, ip, p)) {
    steps.push(S("info", `${intToIp(ip)} dalam subnet yang sama (${net}), jadi ${src.name} hantar terus. ARP "siapa ${intToIp(ip)}?" disiarkan dalam VLAN ${src.vlan}.`));
    const r = deliver(topo, src.id, src.vlan, ip, steps);
    if (!r) return fail(`ARP tiada jawapan. ${whyMissing(topo, ip, src.vlan)}`);
    steps.push(S("ok", `${r.node.name} jawab ARP. Paket sampai${via(topo, r.path)}.`));
    return { ok: true, hops: r.path, steps, dest: r.node };
  }
  const gw = ipToInt(src.gw);
  steps.push(S("info", `${intToIp(ip)} di luar subnet ${net}, jadi ${src.name} hantar paket ke default gateway${gw != null ? ` ${src.gw}` : ""}.`));
  if (gw == null) return fail(`${src.name} tiada default gateway, jadi paket ke subnet lain tidak boleh keluar.`);
  if (!sameNet(me, gw, p)) return fail(`Gateway ${src.gw} berada di luar subnet ${net}. ${src.name} tidak boleh ARP untuknya.`);
  const r = deliver(topo, src.id, src.vlan, gw, steps);
  if (!r) {
    const ids = byId(topo);
    const reach = l2Reach(topo, src.id, src.vlan);
    const rt = [...reach.keys()].map((id) => ids.get(id)).find((n) => n.type === "router");
    const sub = rt && (rt.subifs || []).find((s) => s.vlan === src.vlan);
    if (sub) return fail(`Gateway salah: ${rt.name} untuk VLAN ${src.vlan} menggunakan ${sub.ip}, bukan ${src.gw}. ARP untuk ${src.gw} tiada jawapan.`, pathTo(reach, rt.id));
    if (rt) return fail(`${rt.name} dicapai, tetapi tiada subinterface untuk VLAN ${src.vlan}. Tambah subinterface ${trunkPort(topo, rt)}.${src.vlan}.`, pathTo(reach, rt.id));
    return fail(`Tiada router dicapai dalam VLAN ${src.vlan}. Semak sambungan dan trunk ke router.`);
  }
  if (r.node.type !== "router") return fail(`${r.node.name} memegang alamat gateway ${src.gw}, tetapi ia bukan router. Paket berhenti di situ.`, r.path);
  steps.push(S("ok", `${r.node.name} jawab ARP untuk gateway${via(topo, r.path)}.`));
  const rr = routeFrom(topo, r.node, ip, steps);
  return { ok: rr.ok, hops: [...r.path, ...rr.hops.slice(1)], steps, dest: rr.dest || (rr.ok ? r.node : null) };
}

// A ping: echo request, then the reply back using the destination's own settings.
export function ping(topo, srcId, dstIp) {
  const ids = byId(topo);
  const src = ids.get(srcId);
  const ip = ipToInt(dstIp);
  if (!src || ip == null) return { ok: false, request: { ok: false, hops: [], steps: [S("fail", "Pilih sumber dan destinasi yang sah.")] }, reply: null };
  const request = sendFrom(topo, src, ip);
  if (!request.ok) return { ok: false, request, reply: null };
  const dst = request.dest;
  if (!dst || !isHost(dst) || dst.id === src.id) return { ok: true, request, reply: { ok: true, hops: [...request.hops].reverse(), steps: [S("ok", `${dst ? dst.name : "Destinasi"} hantar balasan echo reply.`)] } };
  const reply = sendFrom(topo, dst, ipToInt(src.ip));
  return { ok: reply.ok, request, reply };
}

// ---------- checks ----------
export function checks(topo) {
  const out = [];
  const add = (level, title, detail, ids = []) => out.push({ level, title, detail, ids });
  const ids = byId(topo);
  const R = routers(topo);
  const H = hosts(topo);
  const plan = vlsm(topo.base, topo.vlans);

  // VLAN list and plan
  const seen = new Set();
  for (const v of topo.vlans) {
    if (seen.has(v.id)) add("error", `VLAN ${v.id} berulang`, "Setiap VLAN perlu nombor unik.");
    seen.add(v.id);
    if (v.id < 2 || v.id > 4094) add("warn", `VLAN ${v.id} di luar julat`, "Guna 2 hingga 4094. VLAN 1 ialah VLAN lalai dan elok tidak digunakan untuk pengguna.");
  }
  if (!plan.ok) add("error", "Pelan subnet tidak muat", plan.error);
  else if (!plan.aligned) add("warn", "Rangkaian asas tidak sejajar", `${topo.base} bukan alamat rangkaian. Alamat sebenar ialah ${cidr(plan.base.net, plan.base.prefix)}.`);

  // router
  if (!R.length && H.length) add("error", "Tiada router", "Tanpa router, VLAN tidak boleh berhubung antara satu sama lain.");
  if (R.length > 1) add("warn", "Lebih daripada satu router", "Simulator ini hanya menghala melalui subinterface setiap router. Laluan antara router (static/OSPF) tidak disimulasi.", R.map((r) => r.id));
  for (const r of R) {
    const subs = r.subifs || [];
    if (!topo.links.some((l) => l.a === r.id || l.b === r.id)) add("error", `${r.name} tidak bersambung`, "Sambungkan router ke switch teras dengan link trunk.", [r.id]);
    subs.forEach((s, i) => {
      const ip = ipToInt(s.ip);
      if (ip == null || !validPrefix(s.prefix)) return add("error", `${r.name}: subinterface VLAN ${s.vlan} tidak sah`, "Isi alamat IP dan prefix yang sah.", [r.id]);
      if (ip === netOf(ip, +s.prefix) || ip === bcastOf(ip, +s.prefix)) add("error", `${r.name}: ${s.ip} bukan alamat host`, `Itu alamat rangkaian atau broadcast untuk ${cidr(netOf(ip, +s.prefix), +s.prefix)}.`, [r.id]);
      if (!vlanById(topo, s.vlan)) add("warn", `${r.name}: VLAN ${s.vlan} tiada dalam senarai VLAN`, "Tambah VLAN itu dalam Pelan VLAN atau buang subinterface ini.", [r.id]);
      subs.slice(i + 1).forEach((t) => {
        const tip = ipToInt(t.ip);
        if (tip == null || !validPrefix(t.prefix)) return;
        const p = Math.min(+s.prefix, +t.prefix);
        if (sameNet(ip, tip, p)) add("error", `${r.name}: subnet VLAN ${s.vlan} dan VLAN ${t.vlan} bertindih`, `${cidr(netOf(ip, +s.prefix), +s.prefix)} dan ${cidr(netOf(tip, +t.prefix), +t.prefix)} berkongsi alamat. Router tidak tahu ke mana nak hantar.`, [r.id]);
      });
    });
  }

  // duplicate addresses
  const owners = new Map();
  for (const h of H) if (ipToInt(h.ip) != null) owners.set(h.ip.trim(), [...(owners.get(h.ip.trim()) || []), h]);
  for (const r of R) for (const s of r.subifs || []) if (ipToInt(s.ip) != null) owners.set(s.ip.trim(), [...(owners.get(s.ip.trim()) || []), r]);
  for (const [ip, list] of owners) if (list.length > 1) add("error", `IP bertindih: ${ip}`, `${list.map((d) => d.name).join(", ")} menggunakan alamat yang sama. Hanya satu akan menerima trafik.`, list.map((d) => d.id));

  // hosts
  const noGw = new Set();
  for (const h of H) {
    const links = topo.links.filter((l) => l.a === h.id || l.b === h.id);
    if (!links.length) { add("error", `${h.name} tidak bersambung`, "Sambungkan ke switch atau access point.", [h.id]); continue; }
    if (!vlanById(topo, h.vlan)) add("warn", `${h.name}: VLAN ${h.vlan} tiada dalam senarai`, "Pilih VLAN yang wujud dalam Pelan VLAN.", [h.id]);
    const ap = links.map((l) => ids.get(l.a === h.id ? l.b : l.a)).find((o) => o?.type === "ap");
    if (ap && ap.vlan !== h.vlan) add("error", `${h.name} dalam VLAN ${h.vlan}, ${ap.name} dalam VLAN ${ap.vlan}`, `VLAN tidak sepadan. ${ap.name} hanya membawa VLAN ${ap.vlan}, jadi trafik ${h.name} terhenti di situ.`, [h.id, ap.id]);
    const ip = ipToInt(h.ip);
    if (ip == null) { add("error", `${h.name} tiada IP yang sah`, "Isi alamat IP, atau tekan Agih IP automatik.", [h.id]); continue; }
    if (!validPrefix(h.prefix)) { add("error", `${h.name} tiada subnet mask yang sah`, "Pilih prefix antara /8 dan /30.", [h.id]); continue; }
    const p = +h.prefix;
    if (ip === netOf(ip, p) || ip === bcastOf(ip, p)) add("error", `${h.name}: ${h.ip} bukan alamat host`, `Itu alamat rangkaian atau broadcast untuk ${cidr(netOf(ip, p), p)}.`, [h.id]);
    const r = R.find((x) => (x.subifs || []).some((s) => s.vlan === h.vlan));
    const sub = r && r.subifs.find((s) => s.vlan === h.vlan);
    const gw = ipToInt(h.gw);
    if (!sub) {
      if (R.length && !noGw.has(h.vlan)) { noGw.add(h.vlan); add("warn", `VLAN ${h.vlan} tiada gateway di router`, `Tiada subinterface untuk VLAN ${h.vlan}. Peranti VLAN ini hanya boleh berhubung sesama sendiri.`, R.map((x) => x.id)); }
      continue;
    }
    const sip = ipToInt(sub.ip);
    if (sip == null || !validPrefix(sub.prefix)) continue;
    if (!sameNet(ip, sip, +sub.prefix)) { add("error", `${h.name}: IP di luar subnet VLAN ${h.vlan}`, `${h.ip} tiada dalam ${cidr(netOf(sip, +sub.prefix), +sub.prefix)}, subnet VLAN ${h.vlan}.`, [h.id]); continue; }
    if (p !== +sub.prefix) add("warn", `${h.name}: subnet mask tidak sama dengan router`, `${h.name} guna /${p} (${maskStr(p)}), router guna /${sub.prefix} (${maskStr(+sub.prefix)}).`, [h.id]);
    if (gw == null) { add("error", `${h.name} tiada default gateway`, `Sepatutnya ${sub.ip}.`, [h.id]); continue; }
    if (gw !== sip) { add("error", `${h.name}: gateway salah`, `Ditetapkan ${h.gw}, sepatutnya ${sub.ip} (${r.name}, VLAN ${h.vlan}).`, [h.id]); continue; }
    const t = sendFrom(topo, h, sip);
    if (!t.ok) add("error", `${h.name} tidak sampai ke gateway`, t.steps.filter((s) => s.kind === "fail").map((s) => s.text).join(" "), [h.id]);
  }

  // capacity per VLAN
  for (const v of topo.vlans) {
    const n = H.filter((h) => h.vlan === v.id).length;
    const sub = R.flatMap((r) => r.subifs || []).find((s) => s.vlan === v.id);
    if (sub && validPrefix(sub.prefix) && n > 2 ** (32 - sub.prefix) - 3) add("error", `VLAN ${v.id} penuh`, `${n} host dilukis tetapi /${sub.prefix} hanya muat ${2 ** (32 - sub.prefix) - 3} host selepas gateway.`);
    else if (n > +v.hosts) add("warn", `VLAN ${v.id} melebihi rancangan`, `${n} host dilukis tetapi pelan untuk ${v.hosts}. Kemas kini bilangan host dalam Pelan VLAN.`);
  }

  // switches
  const parent = new Map();
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  for (const d of topo.devices) if (BRIDGES.has(d.type)) parent.set(d.id, d.id);
  for (const l of topo.links) {
    if (!parent.has(l.a) || !parent.has(l.b)) continue;
    const a = find(l.a), b = find(l.b);
    if (a === b) add("info", "Gelung antara switch", `Link ${ids.get(l.a).name} ↔ ${ids.get(l.b).name} membentuk gelung. Dalam rangkaian sebenar, STP akan menyekat satu port. Simulator memilih laluan terpendek.`, [l.a, l.b]);
    else parent.set(a, b);
  }
  for (const d of topo.devices) {
    if (BRIDGES.has(d.type) && !topo.links.some((l) => l.a === d.id || l.b === d.id)) add("warn", `${d.name} tidak bersambung`, "Peranti ini tidak digunakan.", [d.id]);
  }
  for (const l of topo.links) {
    const a = ids.get(l.a), b = ids.get(l.b);
    if (a && b && linkMode(a, b).mode === "unsupported") add("warn", `Link router ke router (${a.name} ↔ ${b.name})`, "Penghalaan antara router tidak disimulasi.", [a.id, b.id]);
  }
  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

// ---------- auto addressing ----------
export function autoAssign(topo) {
  const plan = vlsm(topo.base, topo.vlans);
  if (!plan.ok) return { ok: false, msg: plan.error };
  const r = routers(topo)[0];
  if (!r) return { ok: false, msg: "Tambah router dahulu. Gateway setiap VLAN diletakkan pada subinterface router." };
  r.subifs = plan.rows.map((x) => ({ vlan: x.vlan.id, ip: intToIp(x.gw), prefix: x.prefix }));
  let skipped = 0;
  for (const x of plan.rows) {
    const list = hosts(topo)
      .filter((h) => h.vlan === x.vlan.id)
      .sort((a, b) => (a.type === "server") - (b.type === "server") || a.name.localeCompare(b.name, undefined, { numeric: true }));
    list.forEach((h, i) => {
      const ip = x.firstHost + i;
      if (ip > x.last) return skipped++;
      Object.assign(h, { ip: intToIp(ip), prefix: x.prefix, gw: intToIp(x.gw) });
    });
  }
  return { ok: true, msg: `${plan.rows.length} subnet dan ${hosts(topo).length - skipped} alamat host diagihkan.${skipped ? ` ${skipped} host tidak muat.` : ""}` };
}

// ---------- reachability matrix ----------
export function matrix(topo, list) {
  return list.map((a) => list.map((b) => (a.id === b.id ? null : ipToInt(b.ip) == null ? { ok: false, why: `${b.name} tiada IP` } : (() => {
    const r = ping(topo, a.id, b.ip);
    const f = [...r.request.steps, ...(r.reply?.steps || [])].find((s) => s.kind === "fail");
    return { ok: r.ok, why: f ? f.text : "Berjaya" };
  })())));
}
