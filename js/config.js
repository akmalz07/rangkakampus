// Cisco IOS style configuration for each device, generated from the drawing.
import { byId, portNames, linkMode, isHost, maskStr, validPrefix, trunkPort, ipToInt, netOf, intToIp } from "./net.js";

export function configFor(topo, dev) {
  const ids = byId(topo);
  const ports = portNames(topo);
  const vname = (id) => topo.vlans.find((v) => v.id === id)?.name || `VLAN${id}`;
  const L = [];
  const myLinks = topo.links.filter((l) => l.a === dev.id || l.b === dev.id);
  const other = (l) => ids.get(l.a === dev.id ? l.b : l.a);

  if (dev.type === "router") {
    const tp = trunkPort(topo, dev);
    L.push("enable", "configure terminal", `hostname ${dev.name}`, "!");
    for (const l of myLinks) {
      const p = ports.get(`${l.id}:${dev.id}`);
      L.push(`interface ${p}`, ` description Ke ${other(l).name}`, " no shutdown", "!");
    }
    for (const s of dev.subifs || []) {
      L.push(`interface ${tp}.${s.vlan}`, ` description ${vname(s.vlan)}`, ` encapsulation dot1Q ${s.vlan}`);
      L.push(validPrefix(s.prefix) && ipToInt(s.ip) != null ? ` ip address ${s.ip} ${maskStr(+s.prefix)}` : " ! alamat IP belum ditetapkan");
      L.push("!");
    }
    L.push("! Pilihan: DHCP untuk setiap VLAN (gateway dikecualikan)");
    for (const s of dev.subifs || []) {
      const ip = ipToInt(s.ip);
      if (ip == null || !validPrefix(s.prefix)) continue;
      L.push(`ip dhcp excluded-address ${s.ip}`, `ip dhcp pool ${vname(s.vlan).replace(/\s+/g, "_")}`, ` network ${intToIp(netOf(ip, +s.prefix))} ${maskStr(+s.prefix)}`, ` default-router ${s.ip}`, "!");
    }
    L.push("end", "write memory");
  } else if (dev.type === "switch") {
    L.push("enable", "configure terminal", `hostname ${dev.name}`, "!");
    for (const v of topo.vlans) L.push(`vlan ${v.id}`, ` name ${v.name.replace(/\s+/g, "_")}`);
    L.push("!");
    for (const l of myLinks) {
      const o = other(l);
      const p = ports.get(`${l.id}:${dev.id}`);
      const m = linkMode(dev, o);
      L.push(`interface ${p}`, ` description Ke ${o.name}`);
      if (m.mode === "access") {
        L.push(" switchport mode access", ` switchport access vlan ${m.vlan}`);
        if (isHost(o)) L.push(" spanning-tree portfast");
      } else L.push(" switchport mode trunk", ` switchport trunk allowed vlan ${topo.vlans.map((v) => v.id).join(",")}`);
      L.push(" no shutdown", "!");
    }
    L.push("end", "write memory");
  } else if (dev.type === "ap") {
    L.push(`! ${dev.name}: access point (tetapan ringkas)`, `SSID        : ${vname(dev.vlan)}`, `VLAN        : ${dev.vlan}`, "Uplink      : Eth0 (port access pada switch)", "Keselamatan : WPA2/WPA3-Enterprise disyorkan untuk kampus");
  } else {
    L.push(`! ${dev.name} (${dev.type === "server" ? "IP statik" : "IP statik atau DHCP"})`, `Alamat IP       : ${dev.ip || "-"}`, `Subnet mask     : ${validPrefix(dev.prefix) ? maskStr(+dev.prefix) : "-"}`, `Default gateway : ${dev.gw || "-"}`, `VLAN (port)     : ${dev.vlan ?? "-"}`);
  }
  return L.join("\n");
}
