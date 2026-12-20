// Ready-made topologies. All data is drawn by hand: there is no database,
// the design lives in the browser (localStorage) and can be exported as JSON.
import { autoAssign } from "./net.js";

export const VLAN_COLORS = ["#5d87ff", "#13deb9", "#ffae1f", "#fa896b", "#8b5cf6", "#49beff", "#ec4899", "#84cc16"];

function campus() {
  const d = (id, type, name, x, y, vlan = null) => ({ id, type, name, x, y, vlan, ip: "", prefix: "", gw: "" });
  const topo = {
    name: "Kampus contoh",
    base: "172.16.10.0/24",
    vlans: [
      { id: 10, name: "Pentadbiran", hosts: 25, color: VLAN_COLORS[0] },
      { id: 20, name: "Makmal", hosts: 50, color: VLAN_COLORS[1] },
      { id: 30, name: "WiFi Pelajar", hosts: 100, color: VLAN_COLORS[2] },
      { id: 99, name: "Server", hosts: 10, color: VLAN_COLORS[4] },
    ],
    devices: [
      d("r1", "router", "R1", 600, 70),
      d("sw0", "switch", "SW-Teras", 600, 200),
      d("sw1", "switch", "SW-Pentadbiran", 260, 350),
      d("sw2", "switch", "SW-Makmal", 600, 350),
      d("ap1", "ap", "AP-WiFi", 960, 350, 30),
      d("srv1", "server", "SRV-Web", 880, 160, 99),
      d("srv2", "server", "SRV-DNS", 1040, 160, 99),
      d("pc1", "pc", "PC-Admin1", 160, 520, 10),
      d("pc2", "pc", "PC-Admin2", 330, 520, 10),
      d("pc3", "pc", "PC-Lab1", 470, 520, 20),
      d("pc4", "pc", "PC-Lab2", 600, 520, 20),
      d("pc5", "pc", "PC-Lab3", 730, 520, 20),
      d("lt1", "laptop", "Laptop1", 890, 520, 30),
      d("lt2", "laptop", "Laptop2", 1040, 520, 30),
    ],
    links: [
      ["r1", "sw0"], ["sw0", "sw1"], ["sw0", "sw2"], ["sw0", "ap1"], ["sw0", "srv1"], ["sw0", "srv2"],
      ["sw1", "pc1"], ["sw1", "pc2"], ["sw2", "pc3"], ["sw2", "pc4"], ["sw2", "pc5"], ["ap1", "lt1"], ["ap1", "lt2"],
    ].map(([a, b], i) => ({ id: `l${i + 1}`, a, b })),
  };
  autoAssign(topo);
  return topo;
}

function broken() {
  const t = campus();
  t.name = "Kampus dengan ralat";
  const g = (id) => t.devices.find((x) => x.id === id);
  g("pc2").ip = g("pc1").ip; // duplicate address
  g("pc5").gw = "172.16.10.1"; // gateway of another VLAN
  g("lt2").vlan = 20; // laptop on the WiFi AP but set to the lab VLAN
  g("srv2").ip = "172.16.10.250"; // outside the server subnet
  return t;
}

const blank = () => ({ name: "Kosong", base: "192.168.0.0/24", vlans: [{ id: 10, name: "Pengguna", hosts: 20, color: VLAN_COLORS[0] }], devices: [], links: [] });

export const PRESETS = {
  campus: { label: "Kampus contoh (betul)", make: campus },
  broken: { label: "Kampus dengan 4 ralat", make: broken },
  blank: { label: "Kanvas kosong", make: blank },
};
