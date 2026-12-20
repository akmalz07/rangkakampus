// Checks the network logic against hand-worked answers. Run: npm test
import assert from "node:assert/strict";
import { vlsm, intToIp, ping, checks, autoAssign, ipToInt } from "../js/net.js";
import { PRESETS } from "../js/presets.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };

t("VLSM, largest first, aligned", () => {
  const p = vlsm("172.16.10.0/24", [{ id: 10, name: "A", hosts: 25 }, { id: 20, name: "L", hosts: 50 }, { id: 30, name: "W", hosts: 100 }, { id: 99, name: "S", hosts: 10 }]);
  assert.ok(p.ok);
  assert.deepEqual(p.rows.map((r) => [r.vlan.id, intToIp(r.net), r.prefix, intToIp(r.gw), intToIp(r.bcast)]), [
    [30, "172.16.10.0", 25, "172.16.10.1", "172.16.10.127"],
    [20, "172.16.10.128", 26, "172.16.10.129", "172.16.10.191"],
    [10, "172.16.10.192", 27, "172.16.10.193", "172.16.10.223"],
    [99, "172.16.10.224", 28, "172.16.10.225", "172.16.10.239"],
  ]);
  assert.equal(p.free, 16);
});
t("VLSM, 62 hosts + gateway does not fit /26", () => {
  const p = vlsm("10.0.0.0/24", [{ id: 1, name: "X", hosts: 62 }]);
  assert.equal(p.rows[0].prefix, 25);
});
t("VLSM, too big", () => assert.equal(vlsm("10.0.0.0/26", [{ id: 1, name: "X", hosts: 100 }]).ok, false));

const good = PRESETS.campus.make();
t("Correct campus has no errors", () => assert.deepEqual(checks(good).filter((i) => i.level === "error"), []));
t("Ping same VLAN", () => assert.ok(ping(good, "pc3", good.devices.find((d) => d.id === "pc4").ip).ok));
t("Ping across VLANs through router", () => {
  const r = ping(good, "pc1", good.devices.find((d) => d.id === "lt1").ip);
  assert.ok(r.ok);
  assert.ok(r.request.hops.includes("r1"));
});
t("Ping gateway", () => assert.ok(ping(good, "pc1", "172.16.10.193").ok));

const bad = PRESETS.broken.make();
const errs = checks(bad).filter((i) => i.level === "error").map((i) => i.title);
console.log(errs);
t("Broken campus finds all four faults", () => {
  assert.ok(errs.some((e) => e.startsWith("IP bertindih")));
  assert.ok(errs.some((e) => e.includes("gateway salah")));
  assert.ok(errs.some((e) => e.includes("Laptop2 dalam VLAN 20")));
  assert.ok(errs.some((e) => e.includes("SRV-DNS: IP di luar subnet")));
});
t("Wrong gateway fails ping off-subnet", () => assert.equal(ping(bad, "pc5", "172.16.10.194").ok, false));
t("VLAN mismatch fails", () => assert.equal(ping(bad, "lt2", "172.16.10.130").ok, false));
console.log(ping(bad, "pc5", "172.16.10.194").request.steps.map((s) => s.text).join("\n"));
console.log(`${n} tests passed`);
