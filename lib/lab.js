// The lab at a glance, for the Terrarium widget: Proxmox hosts and their
// guests, service probes, the tank pool, internet speed and firing alerts,
// all from Prometheus. Refreshed every 30 s while a view needs it;
// the result is household data key "lab" (lib/household.js pushes it).
//
// Queries, with the labels they rely on:
//   node_uname_info{instance,nodename}          host names (node_exporter)
//   node_cpu_seconds_total, node_memory_*        host CPU / memory
//   node_hwmon_temp_celsius                      hottest sensor per host
//   pve_guest_info{id,name,node,type}, pve_up    guests (pve-exporter; every
//                                                node reports the cluster, so
//                                                series are deduped by id)
//   probe_success{job=~"blackbox_.*",service,category,importance,host}
//   node_filesystem_*{mountpoint="/tank"}        the tank pool
//   node_zfs_zpool_state                         pools not online
//   myspeed_download / _upload / _ping           internet speed
//   <storageMetric>_{up,size_bytes,avail_bytes}{name}   extra stores ("nas",
//                                                "ssd-backup"), e.g. from a
//                                                node_exporter textfile script
//   pve_disk_*{id=~"storage/<node>/local-zfs"}    each host's own pool
//   nvme_*, smartmon_device_smart_healthy         each host's disks
//   /api/v1/alerts                               firing alerts
//   <upsMetric>_{up,load_percent,battery_charge_percent,battery_runtime_seconds,
//     on_battery,low_battery,forced_shutdown,input_voltage}   the UPS (optional)
//   <backupMetric>_*  (see backupQueries)         the backup server (optional)

// storageMetric: prefix of the extra-store metrics (LAB_STORAGE_METRIC).
// hostPattern: regex for Proxmox host names (LAB_HOST_PATTERN, e.g. "^pve");
// hosts that match are shown even without guests, and the match is shortened
// to "host " in the label (pve01 -> host 01). Blank: hosts that run guests.
// Firewall (optional, the cloud in the sky): LAB_FIREWALL_SELECTOR is the
// Prometheus label selector of its node_exporter target, e.g.
// job="firewall",instance="10.0.0.1:9100". Blank: no firewall queries, no cloud.
// Its queries are isolated from the host queries. last_over_time keeps a
// vanished target for at most three minutes, but preserves up=0 immediately.
function firewallQueries(selector) {
  const sel = String(selector || "").trim().replace(/^\{|\}$/g, "");
  if (!sel) return null;
  return {
    up: `last_over_time(up{${sel}}[3m])`,
    temp: `max(node_cpu_temperature_celsius{${sel}})`,
    disk: `1 - node_filesystem_avail_bytes{${sel},mountpoint="/"} / node_filesystem_size_bytes{${sel},mountpoint="/"}`,
    mem: `1 - (node_memory_free_bytes{${sel}} + node_memory_inactive_bytes{${sel}}) / node_memory_size_bytes{${sel}}`,
    swap: `node_memory_swap_used_bytes{${sel}} / node_memory_swap_size_bytes{${sel}}`,
    load: `node_load1{${sel}}`,
    uptime: `time() - node_boot_time_seconds{${sel}}`
  };
}
// UPS (optional, the grow light): LAB_UPS_METRIC is the prefix of the UPS
// metrics above, e.g. from a NUT textfile script. Blank: no queries, no light.
function upsQueries(prefix) {
  const p = String(prefix || "").trim();
  if (!p) return null;
  return { up: `${p}_up`, load: `${p}_load_percent`, charge: `${p}_battery_charge_percent`, runtime: `${p}_battery_runtime_seconds`,
    onBattery: `${p}_on_battery`, lowBattery: `${p}_low_battery`, shutdown: `${p}_forced_shutdown`, voltage: `${p}_input_voltage` };
}
// Backup server (optional, the seed vault): LAB_BACKUP_METRIC is the prefix of
// a textfile written on the backup server (<prefix>.prom), e.g. a Proxmox
// Backup Server script: <prefix>_up, _datastore_{size,used}_bytes,
// _snapshots, _verify_failed, _guest_last_backup_timestamp_seconds{type,id},
// _last_task_{timestamp_seconds,ok}{type}, _task_failures_24h{type}.
// LAB_BACKUP_SELECTOR selects its node_exporter (e.g. instance="10.0.0.5").
function backupQueries(prefix, selector) {
  const p = String(prefix || "").trim(), sel = String(selector || "").trim().replace(/^\{|\}$/g, "");
  if (!p) return null;
  return { metricsUp: `${p}_up`, size: `sum(${p}_datastore_size_bytes)`, used: `sum(${p}_datastore_used_bytes)`,
    snapshots: `sum(${p}_snapshots)`, verifyFailed: `sum(${p}_verify_failed)`, guests: `${p}_guest_last_backup_timestamp_seconds`,
    taskAt: `${p}_last_task_timestamp_seconds`, taskOk: `${p}_last_task_ok`, failures: `${p}_task_failures_24h`,
    age: `time() - node_textfile_mtime_seconds{file=~".*/${p}[.]prom"${sel ? "," + sel : ""}}`,
    hostUp: sel ? `up{${sel}}` : "vector(1)" };
}
// firewall: { selector, label, name, note, alertPrefix } from LAB_FIREWALL_*.
// ups: { metric, label, note } from LAB_UPS_*. backup: { metric, selector, label,
// note, stores (extra-store names that live in the vault), staleDays } from LAB_BACKUP_*.
// poolNote: the line under the tank pool's vial (LAB_POOL_NOTE).
function createLab({ url, fetchImpl = fetch, log = () => {}, storageMetric = "coreview_storage", hostPattern = "", firewall = {}, poolNote = "", ups = {}, backup = {} }) {
  const FIREWALL_QUERIES = firewallQueries(firewall.selector);
  const UPS_QUERIES = upsQueries(ups.metric), BACKUP_QUERIES = backupQueries(backup.metric, backup.selector);
  // Optional sections: each query fails alone ([]), never the whole lab.
  const optional = (Q) => (Q ? Promise.all(Object.values(Q).map((q) => query(q).catch(() => []))) : null);
  const hostRe = hostPattern ? new RegExp(hostPattern) : null;
  const root = String(url || "").replace(/\/+$/, "");
  async function query(q) {
    const rsp = await fetchImpl(`${root}/api/v1/query?query=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(10000) });
    if (!rsp.ok) throw new Error(`Prometheus said ${rsp.status}`);
    const body = await rsp.json();
    return (body.data && body.data.result) || [];
  }
  const num = (r) => { const n = Number(r.value && r.value[1]); return Number.isFinite(n) ? n : null; };
  const byInstance = (rows) => { const o = {}; for (const r of rows) o[r.metric.instance] = num(r); return o; };
  const round = (n, d = 0) => (n === null || n === undefined ? null : Math.round(n * 10 ** d) / 10 ** d);

  async function snapshot() {
    if (!root) return { ok: false, error: "Prometheus isn't set up" };
    const [uname, nodeUp, cpu, mem, temp, uptime, guests, guestUp, probes, tankUsed, pools, down, upl, ping, alertsRsp,
      tankSize, storeUp, storeSize, storeAvail, localZfs, nvmeWear, nvmeSpare, nvmeSpareMin, nvmeCrit, nvmeErr, smart, diskInfo, firewallRows] = await Promise.all([
      query("node_uname_info"),
      query('up{job="node"}'),
      query('1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m]))'),
      query("1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes"),
      query("max by (instance) (node_hwmon_temp_celsius)"),
      query("time() - node_boot_time_seconds"),
      query("pve_guest_info{template=\"0\"}"),
      query('pve_up{id=~"(qemu|lxc)/.*"}'),
      query('probe_success{job=~"blackbox_.*"}'),
      query('1 - node_filesystem_avail_bytes{mountpoint="/tank"} / node_filesystem_size_bytes{mountpoint="/tank"}'),
      query('node_zfs_zpool_state{state!="online"} == 1'),
      query("myspeed_download"), query("myspeed_upload"), query("myspeed_ping"),
      fetchImpl(`${root}/api/v1/alerts`, { signal: AbortSignal.timeout(10000) }).then((r) => r.json()).catch(() => null),
      query('node_filesystem_size_bytes{mountpoint="/tank"}'),
      query(`${storageMetric}_up`), query(`${storageMetric}_size_bytes`), query(`${storageMetric}_avail_bytes`),
      query('pve_disk_usage_bytes{id=~"storage/.*/local-zfs"} / pve_disk_size_bytes'),
      query("nvme_percentage_used_ratio"), query("nvme_available_spare_ratio"), query("nvme_available_spare_threshold_ratio"),
      query("nvme_critical_warning_total"), query("nvme_media_errors_total"),
      query("smartmon_device_smart_healthy"),
      query('node_disk_info{device=~"nvme[0-9]+n[0-9]+|sd[a-z]+"}'),
      FIREWALL_QUERIES ? Promise.all(Object.values(FIREWALL_QUERIES).map((q) => query(q).catch(() => []))) : null
    ]);
    const [upsRows, backupRows] = await Promise.all([optional(UPS_QUERIES), optional(BACKUP_QUERIES)]);
    // Each host's own storage: its local ZFS pool and its disks' health.
    const zfsBy = {};
    for (const r of localZfs) { const node = String(r.metric.id).split("/")[1]; if (zfsBy[node] === undefined) zfsBy[node] = num(r); }
    const disksBy = {};
    const disk = (inst, dev) => {
      const list = disksBy[inst] = disksBy[inst] || [];
      let d = list.find((x) => x.device === dev);
      if (!d) { d = { device: dev, model: "", wear: null, spare: null, spareMin: null, critical: 0, mediaErrors: 0, healthy: null }; list.push(d); }
      return d;
    };
    for (const r of diskInfo) disk(r.metric.instance, r.metric.device).model = String(r.metric.model || "").replace(/_/g, " ");
    for (const r of nvmeWear) disk(r.metric.instance, r.metric.device).wear = num(r);
    for (const r of nvmeSpare) disk(r.metric.instance, r.metric.device).spare = num(r);
    for (const r of nvmeSpareMin) disk(r.metric.instance, r.metric.device).spareMin = num(r);
    for (const r of nvmeCrit) disk(r.metric.instance, r.metric.device).critical = num(r) || 0;
    for (const r of nvmeErr) disk(r.metric.instance, r.metric.device).mediaErrors = num(r) || 0;
    for (const r of smart) disk(r.metric.instance, String(r.metric.disk || "").replace(/^\/dev\//, "").replace(/^(nvme\d+)$/, "$1n1")).healthy = num(r) === 1;
    const degradedBy = {};
    for (const r of pools) (degradedBy[r.metric.instance] = degradedBy[r.metric.instance] || []).push(`${r.metric.zpool} (${r.metric.state})`);
    const cpuBy = byInstance(cpu), memBy = byInstance(mem), tempBy = byInstance(temp), upBy = byInstance(nodeUp), uptimeBy = byInstance(uptime);
    const running = {};
    for (const r of guestUp) running[r.metric.id] = num(r) === 1;
    const guestsBy = {}, seen = new Set();
    for (const r of guests) {
      const m = r.metric;
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      (guestsBy[m.node] = guestsBy[m.node] || []).push({ id: Number(String(m.id).split("/")[1]), name: m.name, type: m.type, up: Boolean(running[m.id]) });
    }
    // Proxmox hosts are the node_exporter hosts that pve-exporter knows as nodes.
    const hosts = [];
    for (const r of uname) {
      const name = r.metric.nodename, inst = r.metric.instance;
      if (!guestsBy[name] && !(hostRe && hostRe.test(name))) continue;
      const list = (guestsBy[name] || []).sort((a, b) => a.id - b.id);
      hosts.push({
        name, label: hostRe ? name.replace(hostRe, "host ") : name, up: upBy[inst] === 1, cpu: round(cpuBy[inst], 3), mem: round(memBy[inst], 3), temp: round(tempBy[inst]),
        uptimeDays: uptimeBy[inst] === null || uptimeBy[inst] === undefined ? null : Math.floor(uptimeBy[inst] / 86400),
        guests: list, running: list.filter((g) => g.up).length,
        storage: { localUsed: round(zfsBy[name] === undefined ? null : zfsBy[name], 3), disks: (disksBy[inst] || []).filter((d) => d.model || d.wear !== null),
          poolsDegraded: degradedBy[inst] || [] }
      });
    }
    hosts.sort((a, b) => (a.name < b.name ? -1 : 1));
    // One entry per service (DNS is probed twice, over UDP and TCP).
    const services = {}, svcList = [];
    for (const r of probes) {
      const m = r.metric, key = m.service || m.instance;
      const s = services[key] || (services[key] = { name: key, category: m.category || "other", core: m.importance === "core", host: m.host || "", up: true });
      if (num(r) !== 1) s.up = false;
    }
    for (const k of Object.keys(services).sort()) svcList.push(services[k]);
    const alerts = ((alertsRsp && alertsRsp.data && alertsRsp.data.alerts) || []).filter((a) => a.state === "firing")
      .map((a) => ({ name: a.labels.alertname, severity: a.labels.severity || "", instance: a.labels.instance || a.labels.service || "", summary: (a.annotations && (a.annotations.summary || a.annotations.description)) || "" }));
    const first = (rows) => (rows.length ? num(rows[0]) : null);
    return {
      ok: true, at: Date.now(), hosts, services: svcList,
      firewall: FIREWALL_QUERIES ? { ...Object.fromEntries(Object.keys(FIREWALL_QUERIES).map((k, i) => [k, k === "up" ? first(firewallRows[i]) === 1 : round(first(firewallRows[i]), 3)])),
        label: firewall.label || "Firewall", name: firewall.name || "", note: firewall.note || "", alertPrefix: firewall.alertPrefix || "" } : null,
      tank: { used: round(first(tankUsed), 3), poolsDegraded: pools.filter((r) => r.metric.zpool === "tank").map((r) => `${r.metric.zpool} (${r.metric.state})`) },
      stores: [
        { name: "tank", label: "tank", note: poolNote || "", up: tankUsed.length > 0, used: round(first(tankUsed), 3), size: first(tankSize) },
        // Extra stores are whatever <storageMetric>_up reports, in the order first
        // seen: a store that stops being measured disappears instead of showing
        // as "no answer" forever. "ssd-backup" keeps its short label "backup".
        ...[...new Set(storeUp.map((r) => r.metric.name).filter(Boolean))].map((n) => {
          const up = storeUp.find((r) => r.metric.name === n), size = storeSize.find((r) => r.metric.name === n), avail = storeAvail.find((r) => r.metric.name === n);
          const sz = size ? num(size) : null, av = avail ? num(avail) : null;
          const backup = n === "ssd-backup";
          return { name: n, label: backup ? "backup" : n, note: backup ? "backup SSD" : n === "nas" ? "cold store" : "",
            up: num(up) === 1, used: sz && av !== null ? round(1 - av / sz, 3) : null, size: sz };
        })
      ],
      internet: { down: round(first(down)), up: round(first(upl)), ping: round(first(ping)) },
      power: upsRows ? powerOf(upsRows) : null,
      vault: backupRows ? vaultOf(backupRows, guestsBy) : null,
      alerts
    };
  }
  function powerOf(rows) {
    const v = {};
    Object.keys(UPS_QUERIES).forEach((k, i) => { v[k] = rows[i].length ? num(rows[i][0]) : null; });
    return { up: v.up === 1, load: round(v.load), charge: round(v.charge), runtime: round(v.runtime), onBattery: v.onBattery === 1,
      lowBattery: v.lowBattery === 1, shutdown: v.shutdown === 1, voltage: round(v.voltage), label: ups.label || "UPS", note: ups.note || "" };
  }
  // The vault only vouches for guests that still exist: a retired guest's old
  // backups don't make it "stale", and guests never backed up on purpose are not listed.
  function vaultOf(rows, guestsBy) {
    const r = {};
    Object.keys(BACKUP_QUERIES).forEach((k, i) => { r[k] = rows[i]; });
    const one = (k) => (r[k].length ? num(r[k][0]) : null);
    const tasks = {};
    for (const x of r.taskAt) (tasks[x.metric.type] = tasks[x.metric.type] || {}).at = num(x);
    for (const x of r.taskOk) (tasks[x.metric.type] = tasks[x.metric.type] || {}).ok = num(x) === 1;
    for (const x of r.failures) (tasks[x.metric.type] = tasks[x.metric.type] || {}).failures24h = num(x) || 0;
    const live = {};
    for (const node of Object.keys(guestsBy)) for (const g of guestsBy[node]) live[(g.type === "qemu" ? "vm" : "ct") + "/" + g.id] = g.name;
    const now = Date.now() / 1000, staleAfter = (Number(backup.staleDays) || 8) * 86400, newest = {};
    for (const x of r.guests) {
      const key = x.metric.type + "/" + x.metric.id, t = num(x);
      if (t !== null && (newest[key] === undefined || t > newest[key])) newest[key] = t;
    }
    const keys = Object.keys(newest).filter((k) => live[k] !== undefined);
    const stale = keys.filter((k) => now - newest[k] > staleAfter).map((k) => ({ id: Number(k.split("/")[1]), name: live[k], days: Math.floor((now - newest[k]) / 86400) }));
    const lastBackup = keys.length ? Math.max(...keys.map((k) => newest[k])) : null;
    const age = one("age"), size = one("size"), used = one("used");
    return {
      up: one("hostUp") === 1, fresh: one("metricsUp") === 1 && age !== null && age < 900,
      used: size ? round(used / size, 3) : null, size, snapshots: one("snapshots"), guests: keys.length, verifyFailed: one("verifyFailed") || 0,
      lastBackupAt: lastBackup === null ? null : lastBackup * 1000, stale: stale.sort((a, b) => a.id - b.id),
      tasks: Object.fromEntries(Object.entries(tasks).map(([k, t]) => [k, { at: t.at ? t.at * 1000 : null, ok: t.ok !== false, failures24h: t.failures24h || 0 }])),
      stores: String(backup.stores || "").split(",").map((x) => x.trim()).filter(Boolean),
      staleDays: Number(backup.staleDays) || 8, label: backup.label || "Backups", note: backup.note || ""
    };
  }
  return {
    configured: () => Boolean(root),
    async refresh() {
      try { return await snapshot(); }
      catch (err) { log("lab:", err.message); return { ok: false, error: err.message }; }
    }
  };
}

module.exports = { createLab, firewallQueries, upsQueries, backupQueries };
