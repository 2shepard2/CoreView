/* The Terrarium: the lab at a glance as a living glass tank. One plant per
 * Proxmox host (leaves = running guests; it scorches when hot, sways faster
 * when busy, wilts when down, drops a leaf per stopped guest), a firefly per
 * service probe (down ones fall to the soil as red embers), the tank pool as
 * a water vial, and a bloom for the one service that matters (Immich).
 * Storage: a rack of vials (tank, the NAS, the backup SSD) and, under each
 * plant, roots for the host's own disks: they spread as its pool fills and
 * turn amber (worn, filling) or red (failing, degraded, full).
 * Backup server (optional): a stone seed vault beside the vials, holding a
 * jar of seeds (its datastore) and the jars of the stores that live in it.
 * Calm: a soft glow and "saved 6h ago". Amber: a guest's newest backup is
 * older than staleDays, a task failed today, or a jar is filling. Red: a
 * verify or the last backup failed, or a jar is full. Grey, dashed, "?":
 * the server or its metrics don't answer (never the last good picture).
 * UPS (optional): the grow light along the top of the glass. Its lit cells
 * are the load the UPS carries (10% each). Warm white on mains; amber and
 * pulsing on battery with the minutes left; red when the battery is low or
 * a shutdown is coming; dark and dashed with "not answering" without data.
 * Data: stage.data.lab from lib/lab.js (Prometheus).
 *
 * ES5 only, like render.js; tests/es5.test.js applies. Sizes are in em of
 * the widget (size 2.03 on a 492-high screen = 1em 10px).
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear, pad = U.pad, DAYS = U.DAYS, MONTHS = U.MONTHS;

  function text(parent, cls, value) { var e = el('div', cls, parent); e.textContent = value; return e; }
  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; } return h; }
  function rnd(seed) { var x = seed % 2147483647 || 1; return function () { x = (x * 16807) % 2147483647; return x / 2147483647; }; }
  function pct(n) { return n === null || n === undefined ? '—' : Math.round(n * 100) + '%'; }
  function nice(name) { return String(name || '').replace(/_/g, ' '); }

  // A host's own storage: ok | warn | bad, with the reason.
  function diskState(st) {
    if (!st) return { level: 'ok', why: '' };
    var bad = [], warn = [], i;
    if (st.poolsDegraded && st.poolsDegraded.length) bad.push('pool ' + st.poolsDegraded.join(', '));
    for (i = 0; i < (st.disks || []).length; i++) {
      var d = st.disks[i];
      if (d.healthy === false) bad.push(d.device + ' failing SMART');
      if (d.critical > 0) bad.push(d.device + ' critical warning');
      if (d.mediaErrors > 0) bad.push(d.device + ' media errors');
      if (d.wear !== null && d.wear >= 0.7) warn.push(d.device + ' ' + Math.round(d.wear * 100) + '% worn');
    }
    if (st.localUsed !== null && st.localUsed >= 0.95) bad.push('disk ' + Math.round(st.localUsed * 100) + '% full');
    else if (st.localUsed !== null && st.localUsed >= 0.85) warn.push('disk ' + Math.round(st.localUsed * 100) + '% full');
    return bad.length ? { level: 'bad', why: bad.join(', ') } : warn.length ? { level: 'warn', why: warn.join(', ') } : { level: 'ok', why: '' };
  }
  // Roots in the soil (viewBox 0 0 100 60): they spread with the pool's fill.
  function rootsSvg(used, level, seed) {
    var r = rnd(seed), n = 3 + Math.round(Math.max(0.05, used || 0) * 9), out = [];
    var col = level === 'bad' ? '#ff6b5a' : level === 'warn' ? '#e7a93c' : '#d8b98a';
    for (var i = 0; i < n; i++) {
      var dir = (i / Math.max(1, n - 1) - 0.5) * 2, len = 18 + (used || 0) * 34 + r() * 8;
      var x2 = 50 + dir * len * 0.9, y2 = 4 + len * (0.55 + r() * 0.35);
      out.push('<path d="M50,0 C' + (50 + dir * 4).toFixed(1) + ',' + (y2 * 0.4).toFixed(1) + ' ' + (50 + dir * len * 0.5).toFixed(1) + ',' + (y2 * 0.6).toFixed(1) + ' ' + x2.toFixed(1) + ',' + y2.toFixed(1) +
        '" stroke="' + col + '" stroke-width="' + (1.8 - i % 3 * 0.4).toFixed(1) + '" fill="none" stroke-linecap="round" opacity="0.75"/>');
    }
    return '<svg viewBox="0 0 100 60" preserveAspectRatio="none">' + out.join('') + '</svg>';
  }
  function ago(ms, now) {
    if (!ms) return 'never';
    var m = Math.max(0, Math.round((now - ms) / 60000));
    return m < 2 ? 'just now' : m < 90 ? m + ' min ago' : m < 36 * 60 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + ' days ago';
  }
  function minutes(sec) { return sec === null || sec === undefined ? '—' : Math.max(0, Math.round(sec / 60)) + ' min'; }
  function size(bytes) { return bytes === null || bytes === undefined ? '' : bytes >= 1e12 ? (bytes / 1e12).toFixed(1) + ' TB' : Math.round(bytes / 1e9) + ' GB'; }

  // ---------- one plant as SVG (viewBox 0 0 120 220, soil at y=220) ----------
  function plantSvg(p, seed) {
    var r = rnd(seed), leaves = p.leaves, h = 70 + leaves * 9.5, top = 220 - h, out = [];
    var stem = p.dead ? '#6b5236' : '#3f8f55', leafA = p.dead ? '#8a6a44' : '#58c477', leafB = p.dead ? '#6b5236' : '#2f8a4e';
    var tip = p.hot ? '#e7a93c' : leafA;
    var bend = (r() - 0.5) * 24;
    out.push('<path d="M60,220 C60,' + (220 - h * 0.4) + ' ' + (60 + bend) + ',' + (220 - h * 0.7) + ' ' + (60 + bend * 0.6) + ',' + top +
      '" fill="none" stroke="' + stem + '" stroke-width="3.2" stroke-linecap="round"/>');
    for (var i = 0; i < leaves; i++) {
      var t = 0.18 + 0.8 * i / Math.max(1, leaves - 1), y = 220 - h * t;
      var x = 60 + bend * Math.min(1, t * 1.2) * (t > 0.7 ? 0.6 / t * 0.9 : 1) * 0.9;
      var side = i % 2 ? 1 : -1, len = 42 - 20 * t + r() * 8, ang = side * (34 + r() * 22) + (p.dead ? side * 70 : 0);
      var c = i > leaves - 3 && p.hot ? tip : (i % 3 === 0 ? leafB : leafA);
      out.push('<g transform="translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ') rotate(' + (side > 0 ? ang - 90 : ang + 270) + ')">' +
        '<path d="M0,0 C' + (len * 0.25) + ',-' + (len * 0.32) + ' ' + (len * 0.75) + ',-' + (len * 0.3) + ' ' + len + ',0 C' + (len * 0.75) + ',' + (len * 0.22) + ' ' + (len * 0.25) + ',' + (len * 0.24) + ' 0,0Z" fill="' + c + '"/>' +
        '<path d="M2,0 L' + (len * 0.85) + ',0" stroke="rgba(0,0,0,0.18)" stroke-width="0.8"/></g>');
    }
    // The bloom: open when the precious service is up, a drooping bud when not.
    if (p.bloom !== null) {
      var bx = 60 + bend * 0.6, by = top;
      if (p.bloom) {
        for (var k = 0; k < 6; k++) out.push('<ellipse cx="' + bx + '" cy="' + (by - 7) + '" rx="4.5" ry="9" fill="#ff8fc0" transform="rotate(' + k * 60 + ' ' + bx + ' ' + by + ')"/>');
        out.push('<circle cx="' + bx + '" cy="' + by + '" r="4.2" fill="#ffd36b"/>');
      } else out.push('<ellipse cx="' + (bx + 5) + '" cy="' + (by + 6) + '" rx="4" ry="7" fill="#8f5a6e" transform="rotate(140 ' + (bx + 5) + ' ' + (by + 6) + ')"/>');
    }
    return '<svg viewBox="0 0 120 220" preserveAspectRatio="xMidYMax meet">' + out.join('') + '</svg>';
  }

  function terrariumWidget(box, stage, id) {
    var root = el('div', 'tr-root', box);
    var head = el('div', 'tr-head', root), tank = el('div', 'tr-tank', root), plinth = el('div', 'tr-plinth', root);
    el('div', 'tr-glass', tank);
    var lampEl = el('div', 'tr-lamp', tank);
    // Fireflies live in their own layer, rebuilt only when a service changes,
    // so they keep flying through data refreshes.
    var dyn = el('div', 'tr-dyn', tank), sky = el('div', 'tr-sky', tank);
    // Moss tufts and pebbles along the soil line (decoration, built once).
    var ground = el('div', 'tr-ground', tank), gr = rnd(7), gsvg = [];
    for (var gi = 0; gi < 26; gi++) {
      var gx = (gr() * 1000).toFixed(0), gh = 10 + gr() * 16, gc = gr() > 0.5 ? '#4f9b5a' : '#3d8550';
      gsvg.push('<path d="M' + gx + ',40 q-4,-' + gh + ' -9,-' + (gh + 4) + ' M' + gx + ',40 q1,-' + (gh + 6) + ' 2,-' + (gh + 9) + ' M' + gx + ',40 q5,-' + gh + ' 10,-' + (gh + 2) +
        '" stroke="' + gc + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>');
    }
    for (gi = 0; gi < 14; gi++) {
      var px = (gr() * 1000).toFixed(0), pr = 5 + gr() * 9, shade = 90 + Math.round(gr() * 50);
      gsvg.push('<ellipse cx="' + px + '" cy="' + (42 - pr * 0.25).toFixed(1) + '" rx="' + pr.toFixed(1) + '" ry="' + (pr * 0.62).toFixed(1) + '" fill="rgb(' + shade + ',' + (shade + 6) + ',' + (shade + 2) + ')"/>');
    }
    ground.innerHTML = '<svg viewBox="0 0 1000 48" preserveAspectRatio="none">' + gsvg.join('') + '</svg>';
    var props = {}, wasSilent = false, lastMinute = -1, skySig = null, timeEl = null, dateEl = null, cloudOffline = null;
    function clock() {
      var now = CVRender.localParts(stage.now(), stage.tzOffsetMin), h = now.h % 12 || 12;
      if (timeEl) timeEl.textContent = h + ':' + pad(now.mi) + (now.h < 12 ? ' AM' : ' PM');
      if (dateEl) dateEl.textContent = DAYS[now.wd] + ', ' + MONTHS[now.mo] + ' ' + now.d;
    }
    // Animation delays from the wall clock, so a redraw doesn't restart a sway.
    function phase(dur, offset) { return -(((stage.now() / 1000) + offset) % dur).toFixed(2) + 's'; }
    tank.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); servicesSheet(); };

    function lab() { return stage.data.lab || null; }
    function hostOf(svc, d) {
      // Which Proxmox host runs the service's guest (its host label is the guest name).
      for (var i = 0; i < d.hosts.length; i++) for (var j = 0; j < d.hosts[i].guests.length; j++) if (d.hosts[i].guests[j].name === svc.host) return d.hosts[i].name;
      return null;
    }
    // Small firewall boxes idle warm and spike under load: warn at 80 C, alarm at 90 C
    // instead of on every spike.
    var FW_WARM = 80, FW_HOT = 90;
    function firewallState(d) {
      var f = d.firewall, why = [], level = 'ok';
      if (!f) return null;
      var offline = !f.up || !d.at || stage.now() - d.at >= 180000;
      if (offline) return { level: 'bad', offline: true, why: 'offline / no fresh sample for 3 min' };
      if (f.temp !== null && f.temp >= FW_WARM) { why.push('temperature ' + Math.round(f.temp) + '°C'); level = f.temp >= FW_HOT ? 'bad' : 'warn'; }
      if (f.disk !== null && f.disk >= 0.8) { why.push('root disk ' + pct(f.disk)); if (level !== 'bad') level = f.disk >= 0.9 ? 'bad' : 'warn'; }
      if (f.swap !== null && f.swap > 0.5) { why.push('swap ' + pct(f.swap)); if (level === 'ok') level = 'warn'; }
      return { level: level, offline: false, why: why.join(' · ') || 'quiet' };
    }
    // A firing Prometheus alert for the firewall (name starts with LAB_FIREWALL_ALERT_PREFIX)
    // already counts; don't add the cloud's own.
    function firewallFiring(d) {
      var pre = d.firewall && d.firewall.alertPrefix;
      if (!pre) return false;
      for (var i = 0; i < (d.alerts || []).length; i++) if (String(d.alerts[i].name).indexOf(pre) === 0) return true;
      return false;
    }
    // Silent feed (no fresh lab sample for 3 min): the light and vault say so.
    function silent(d) { return !d.at || stage.now() - d.at >= 180000; }
    function powerState(d) {
      var p = d.power;
      if (!p) return null;
      if (silent(d) || !p.up) return { level: 'off', why: p.label + ' not answering' };
      if (p.shutdown || p.lowBattery) return { level: 'bad', why: p.label + ' battery low · ' + minutes(p.runtime) + ' left' };
      if (p.onBattery) return { level: 'warn', why: 'On battery · ' + minutes(p.runtime) + ' left' };
      return { level: 'ok', why: p.label + ' · ' + (p.load === null ? '—' : p.load + '%') + ' load' };
    }
    // The vault's stores (by name) from d.stores; the rack skips them.
    function vaultStores(d) {
      var out = [], v = d.vault;
      if (!v) return out;
      for (var i = 0; i < (d.stores || []).length; i++) if (v.stores.indexOf(d.stores[i].name) >= 0) out.push(d.stores[i]);
      return out;
    }
    function vaultState(d) {
      var v = d.vault, bad = [], warn = [], i, t = v && v.tasks || {};
      if (!v) return null;
      if (silent(d) || !v.up || !v.fresh) return { level: 'gone', why: v.label + ' not answering', short: 'not answering' };
      if (v.verifyFailed > 0) bad.push(v.verifyFailed + ' backup' + (v.verifyFailed > 1 ? 's' : '') + ' failed verify');
      if (t.backup && !t.backup.ok) bad.push('last backup failed');
      if (t.verify && !t.verify.ok) bad.push('last verify failed');
      if (v.used !== null && v.used >= 0.95) bad.push('seeds jar full');
      var seeds = bad.length ? 'bad' : 'ok';
      var jars = vaultStores(d);
      for (i = 0; i < jars.length; i++) {
        if (jars[i].up === false) bad.push(jars[i].label + ' not answering');
        else if (jars[i].used >= 0.95) bad.push(jars[i].label + ' full');
        else if (jars[i].used >= 0.85) warn.push(jars[i].label + ' ' + pct(jars[i].used) + ' full');
      }
      if (v.stale.length) warn.push(v.stale.length + ' backup' + (v.stale.length > 1 ? 's' : '') + ' overdue');
      if (v.used !== null && v.used >= 0.85 && v.used < 0.95) warn.push('seeds jar ' + pct(v.used) + ' full');
      for (var k in t) if (t.hasOwnProperty(k) && t[k].failures24h > 0 && (k !== 'backup' || t[k].ok) && (k !== 'verify' || t[k].ok)) warn.push(nice(k) + ' failed today');
      // The seeds jar carries backup trouble; a store's jar only its own fill.
      if (seeds === 'ok' && (v.stale.length || (v.used !== null && v.used >= 0.85))) seeds = 'warn';
      for (k in t) if (seeds === 'ok' && t.hasOwnProperty(k) && t[k].failures24h > 0) seeds = 'warn';
      if (bad.length) return { level: 'bad', seeds: seeds, why: bad.concat(warn).join(', '), short: bad[0] };
      if (warn.length) return { level: 'warn', seeds: seeds, why: warn.join(', '), short: warn[0] };
      return { level: 'ok', seeds: 'ok', why: 'saved ' + ago(v.lastBackupAt, stage.now()), short: 'saved ' + ago(v.lastBackupAt, stage.now()) };
    }
    function fwTitle(f) { return f.name ? f.label + ' · ' + f.name : f.label; }
    function fwName(f) { return f.name || f.label; }
    function firewallDetail(d) {
      var f = d.firewall, fs = firewallState(d);
      if (fs.offline) return fwName(f) + ' · ' + fs.why;
      return fwName(f) + ' · ' + fs.why + ' · CPU ' + (f.temp === null ? 'temperature unknown' : Math.round(f.temp) + '°C') +
        ' · root disk ' + pct(f.disk) + ' · memory ' + pct(f.mem) + ' (free + inactive available) · swap ' + pct(f.swap) +
        ' · load ' + (f.load === null ? '—' : f.load) + ' · uptime ' + (f.uptime === null ? '—' : Math.floor(f.uptime / 86400) + ' days');
    }
    function firewallCloud(d) {
      var f = d.firewall, fs = firewallState(d);
      if (!fs) return;
      cloudOffline = fs.offline;
      var cloud = el('button', 'tr-cloud tr-cloud-' + fs.level + (fs.offline ? ' tr-cloud-offline' : '') +
        (!fs.offline && f.disk !== null && f.disk >= 0.8 ? ' tr-cloud-heavy' : ''), dyn);
      cloud.type = 'button';
      cloud.title = firewallDetail(d);
      cloud.setAttribute('aria-label', 'Firewall: ' + cloud.title);
      var col = fs.offline ? '#637681' : f.temp !== null && f.temp >= FW_HOT ? '#f49981' : f.temp !== null && f.temp >= FW_WARM ? '#efca92' : f.disk !== null && f.disk >= 0.8 ? '#99a5aa' : '#d4e9e4';
      cloud.innerHTML = '<svg viewBox="0 0 180 94"><path d="M34 66 C8 66 9 31 35 31 C37 8 72 3 85 24 C103 0 143 13 141 36 C172 28 184 65 152 68 Z" fill="' + col + '"/>' +
        (fs.offline ? '<path d="M54 77 l-4 9 M90 77 l-4 9 M126 77 l-4 9" stroke="#8aa9bc" stroke-width="3" stroke-linecap="round"/>' : '') + '</svg>';
      text(cloud, 'tr-cloud-name', f.label);
      text(cloud, 'tr-cloud-state', fs.offline ? 'offline' : fs.level === 'ok' ? (f.temp === null ? 'temp unknown' : Math.round(f.temp) + '°C · quiet') : fs.why);
      // Five small beads carry memory pressure without making cache look alarming.
      if (!fs.offline && f.mem !== null) {
        var beads = el('div', 'tr-cloud-memory', cloud);
        for (var b = 0; b < 5; b++) el('i', b < Math.round(f.mem * 5) ? 'tr-memory-used' : '', beads);
      }
      cloud.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); firewallSheet(); };
    }
    function firewallSheet() {
      var d = lab();
      if (!d || !d.firewall) return;
      var owner = { widget: id }, body = stage.openSheet(fwTitle(d.firewall), owner);
      owner.redraw = function () {
        var current = lab();
        clear(body);
        if (current.firewall.note) text(body, 'hh-p', current.firewall.note);
        text(body, 'hh-p', firewallDetail(current));
      };
      owner.redraw();
    }
    function status(d) {
      var down = [], i;
      for (i = 0; i < d.hosts.length; i++) if (!d.hosts[i].up) down.push(d.hosts[i].name);
      for (i = 0; i < d.services.length; i++) if (!d.services[i].up) down.push(nice(d.services[i].name));
      for (i = 0; i < d.hosts.length; i++) if (d.hosts[i].up && diskState(d.hosts[i].storage).level === 'bad') down.push(d.hosts[i].name + ' disk');
      for (i = 0; i < (d.stores || []).length; i++) if (d.stores[i].up === false || d.stores[i].used >= 0.95) down.push(d.stores[i].label + (d.stores[i].up === false ? ' not answering' : ' full'));
      var fs = firewallState(d);
      if (fs && fs.level !== 'ok') down.push(d.firewall.label + ' ' + fs.why);
      var ps = powerState(d), vs = vaultState(d);
      if (ps && ps.level !== 'ok') down.push(ps.why);
      if (vs && vs.level !== 'ok') down.push(vs.level === 'gone' ? vs.why : d.vault.label + ': ' + vs.short);
      var guests = 0, run = 0;
      for (i = 0; i < d.hosts.length; i++) { guests += d.hosts[i].guests.length; run += d.hosts[i].running; }
      return { down: down, guests: guests, running: run };
    }

    // ---------- the seed vault (backup server) ----------
    function jar(parent, cls, label, used, gone, level) {
      var j = el('div', 'tr-jar ' + cls + (gone ? ' tr-jar-gone' : level && level !== 'ok' ? ' tr-jar-' + level : ''), parent);
      var fill = el('div', 'tr-jar-fill', j);
      fill.style.height = gone || used === null || used === undefined ? '0' : Math.round(used * 100) + '%';
      text(j, 'tr-jar-v', gone ? '?' : used === null || used === undefined ? '—' : Math.round(used * 100) + '%');
      text(j, 'tr-jar-l', label);
      return j;
    }
    function seedVault(d, rack) {
      var v = d.vault, vs = vaultState(d), gone = vs.level === 'gone';
      var box = el('button', 'tr-vault tr-vault-' + vs.level, rack);
      box.type = 'button';
      box.title = v.label + ': ' + vs.why;
      box.setAttribute('aria-label', 'Backups: ' + box.title);
      // Stone arch (viewBox 0 0 100 120): blocks, a keystone and a dark doorway.
      var stone = gone ? '#55605c' : vs.level === 'bad' ? '#8a5048' : vs.level === 'warn' ? '#8a7448' : '#6f7d72';
      var art = el('div', 'tr-vault-art', box);
      art.innerHTML = '<svg viewBox="0 0 100 120" preserveAspectRatio="none">' +
        '<path d="M4 120 L4 40 Q4 6 50 4 Q96 6 96 40 L96 120 Z" fill="' + stone + '"/>' +
        '<path d="M14 120 L14 44 Q14 18 50 16 Q86 18 86 44 L86 120 Z" fill="#101a17"/>' +
        '<path d="M4 58 H14 M86 58 H96 M4 80 H14 M86 80 H96 M4 102 H14 M86 102 H96 M22 14 L26 24 M78 14 L74 24" stroke="rgba(0,0,0,0.28)" stroke-width="1.6"/>' +
        '<path d="M44 3 H56 L54 15 H46 Z" fill="' + (gone ? '#6b7672' : '#93a397') + '"/></svg>';
      text(box, 'tr-vault-l', v.label);
      var shelf = el('div', 'tr-vault-shelf', box);
      jar(shelf, 'tr-jar-seeds', 'seeds', v.used, gone, vs.seeds);
      var stores = vaultStores(d);
      for (var i = 0; i < stores.length; i++) jar(shelf, 'tr-jar-store', stores[i].label, stores[i].used, gone || stores[i].up === false,
        stores[i].used >= 0.95 ? 'bad' : stores[i].used >= 0.85 ? 'warn' : 'ok');
      text(box, 'tr-vault-s', vs.short);
      box.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); vaultSheet(); };
    }
    // ---------- the grow light (UPS) ----------
    function growLight(d) {
      var ps = powerState(d);
      lampEl.className = 'tr-lamp' + (ps && ps.level !== 'ok' ? ' tr-lamp-' + ps.level : '');
      if (!ps) return;
      var p = d.power, light = el('button', 'tr-light tr-light-' + ps.level, dyn);
      light.type = 'button';
      light.title = ps.why;
      light.setAttribute('aria-label', 'Power: ' + ps.why);
      var bar = el('div', 'tr-light-bar', light), lit = ps.level === 'off' || p.load === null ? 0 : Math.max(1, Math.min(10, Math.round(p.load / 10)));
      for (var i = 0; i < 10; i++) el('i', i < lit ? 'tr-cell-on' : '', bar);
      text(light, 'tr-light-l', ps.why);
      light.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); powerSheet(); };
    }
    function render() {
      clear(head); clear(dyn); clear(plinth);
      var d = lab(), now = CVRender.localParts(stage.now(), stage.tzOffsetMin);
      // ---------- header ----------
      var left = el('div', 'tr-head-l', head);
      text(left, 'tr-title cv-acc', props.title || 'Terrarium');
      var line = el('div', 'tr-status', left);
      var right = el('div', 'tr-head-r', head);
      timeEl = el('div', 'tr-time', right); dateEl = el('div', 'tr-date', right);
      clock();
      var soil = el('div', 'tr-soil', dyn);
      if (!d || !d.hosts) {
        clear(sky); skySig = null;
        line.textContent = d && d.error ? 'Can\'t reach Prometheus: ' + d.error : stage.editing ? 'The lab appears here once Prometheus answers' : 'Waking up…';
        return;
      }
      firewallCloud(d);
      var st = status(d);
      if (st.down.length) { line.className = 'tr-status tr-bad'; line.textContent = 'Needs a look: ' + st.down.slice(0, 4).join(', ') + (st.down.length > 4 ? ' +' + (st.down.length - 4) : ''); }
      else line.textContent = 'All quiet · ' + d.services.length + ' services up · ' + st.running + ' of ' + st.guests + ' guests running';
      if (d.stale) line.textContent += ' · last seen a while ago';
      line.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); servicesSheet(); };
      line.className += ' tr-tappable';
      var net = d.internet || {};
      if (net.down !== null && net.down !== undefined) text(right, 'tr-net', '↓ ' + Math.round(net.down) + '  ↑ ' + Math.round(net.up) + ' Mbps · ' + net.ping + ' ms');

      // ---------- plants ----------
      var precious = String(props.precious || '').toLowerCase(), bloomHost = null, bloomUp = null, i;
      for (i = 0; i < d.services.length; i++) if (d.services[i].name.toLowerCase() === precious) { bloomHost = hostOf(d.services[i], d); bloomUp = d.services[i].up; }
      var n = d.hosts.length, bed = el('div', 'tr-bed', dyn);
      var labels = el('div', 'tr-labels', plinth);
      for (i = 0; i < n; i++) (function (hst, i) {
        var hot = hst.temp !== null && hst.temp >= (props.hotTemp || 85), busy = hst.cpu !== null && hst.cpu * 100 >= (props.busyCpu || 75);
        var slot = el('div', 'tr-slot', bed);
        slot.style.left = (i + 0.5) * 100 / n + '%';
        var sway = el('div', 'tr-sway' + (hst.up ? (busy ? ' tr-busy' : '') : ' tr-still'), slot);
        sway.style.webkitAnimationDelay = sway.style.animationDelay = phase(busy ? 2.4 : 6, hash(hst.name) % 60 / 10);
        sway.innerHTML = plantSvg({ leaves: Math.max(3, Math.min(15, Math.round((hst.up ? hst.running : hst.guests.length) * 1.3))), dead: !hst.up, hot: hot, bloom: hst.name === bloomHost ? bloomUp : null }, hash(hst.name));
        if (hot && hst.up) for (var k = 0; k < 3; k++) { var w = el('div', 'tr-heat', slot); w.style.left = 35 + k * 15 + '%'; w.style.webkitAnimationDelay = w.style.animationDelay = phase(2.1, k * 0.7); }
        // The plant's spot on the soil (the bed spans 2%..79% of the tank).
        var soilX = 2 + (i + 0.5) * 77 / n;
        // Roots: the host's own pool and disks.
        var ds = diskState(hst.storage), roots = el('div', 'tr-roots tr-roots-' + ds.level, soil);
        roots.style.left = soilX + '%';
        roots.innerHTML = rootsSvg(hst.storage ? hst.storage.localUsed : 0, ds.level, hash(hst.name + 'root'));
        // A fallen leaf per stopped guest (up to six).
        var stopped = hst.guests.length - hst.running, rr = rnd(hash(hst.name + 'leaf'));
        for (var f = 0; f < Math.min(6, stopped); f++) {
          var leaf = el('div', 'tr-fallen', soil);
          leaf.style.left = 'calc(' + soilX + '% + ' + ((rr() - 0.5) * 9).toFixed(1) + 'em)';
          leaf.style.top = (15 + rr() * 45) + '%';
          leaf.style.webkitTransform = leaf.style.transform = 'rotate(' + Math.round(rr() * 360) + 'deg)';
        }
        // Label on the plinth.
        var lab2 = el('div', 'tr-label' + (hst.up ? '' : ' tr-label-down'), labels);
        lab2.style.left = (i + 0.5) * 100 / n + '%';
        text(lab2, 'tr-hname', (hst.label || hst.name));
        var facts = el('div', 'tr-facts', lab2);
        if (!hst.up) facts.textContent = 'not answering';
        else {
          facts.appendChild(document.createTextNode(hst.running + ' guests · ' + pct(hst.cpu) + ' · '));
          var t = el('span', hot ? 'tr-hot' : '', facts);
          t.textContent = hst.temp === null ? '—' : hst.temp + '°';
        }
        var used = hst.storage && hst.storage.localUsed !== undefined ? hst.storage.localUsed : null, wear = null;
        for (var dk = 0; hst.storage && dk < hst.storage.disks.length; dk++) if (hst.storage.disks[dk].wear !== null) wear = Math.max(wear || 0, hst.storage.disks[dk].wear);
        if (hst.up && (used !== null || wear !== null)) {
          var disk = text(lab2, 'tr-disk tr-disk-' + ds.level, ds.level === 'bad' ? '⚠ ' + ds.why.split(', ')[0] :
            'disk ' + (used === null ? '—' : Math.round(used * 100) + '%') + (wear === null ? '' : ' · ' + Math.round(wear * 100) + '% worn'));
          disk.title = ds.why;
        }
        if (hst.name === bloomHost) text(lab2, 'tr-bloomtag' + (bloomUp ? '' : ' tr-bad'), (bloomUp ? '✿ ' : '✕ ') + nice(precious) + (bloomUp ? '' : ' is down'));
        var tapHost = function (e) { if (stage.editing) return; e.stopPropagation(); hostSheet(hst.name); };
        slot.onclick = tapHost; lab2.onclick = tapHost;
      })(d.hosts[i], i);

      // ---------- fireflies (up) and embers (down) ----------
      var sig = '', embers = 0;
      for (i = 0; i < d.services.length; i++) sig += d.services[i].name + (d.services[i].up ? '+' : '-');
      var rebuild = sig !== skySig;
      if (rebuild) { clear(sky); skySig = sig; }
      for (i = 0; i < d.services.length; i++) {
        var s = d.services[i], r2 = rnd(hash(s.name));
        if (s.up && rebuild) {
          var fly = el('div', 'tr-fly' + (s.core ? ' tr-core' : ''), sky);
          fly.style.left = (4 + r2() * 88) + '%'; fly.style.top = (6 + r2() * 46) + '%';
          var dur = (7 + r2() * 9).toFixed(1) + 's', del = (-r2() * 12).toFixed(1) + 's', path = 'tr-drift' + (1 + Math.floor(r2() * 3));
          fly.style.webkitAnimation = fly.style.animation = path + ' ' + dur + ' ease-in-out ' + del + ' infinite, tr-glow ' + (2 + r2() * 3).toFixed(1) + 's ease-in-out ' + del + ' infinite';
        } else if (!s.up) {
          var ember = el('div', 'tr-ember', soil);
          ember.style.left = (8 + (embers * 19) % 80) + '%';
          ember.style.top = (embers % 2 ? 50 : 22) + '%';
          text(ember, 'tr-ember-n', nice(s.name));
          embers++;
        }
      }

      // ---------- storage: a rack of vials ----------
      var rack = el('div', 'tr-rack', dyn), stores = d.stores || [{ name: 'tank', label: 'tank', up: true, used: (d.tank || {}).used }];
      var tankBad = ((d.tank || {}).poolsDegraded || []).length > 0;
      var inVault = d.vault ? d.vault.stores : [];
      for (i = 0; i < stores.length; i++) if (inVault.indexOf(stores[i].name) < 0) (function (sto) {
        var u = sto.used, lvl = sto.up === false || (sto.name === 'tank' && tankBad) || u >= 0.95 ? 'bad' : u >= 0.85 ? 'warn' : 'ok';
        var vial = el('div', 'tr-vial tr-vial-' + sto.name + (lvl === 'ok' ? '' : ' tr-vial-' + lvl) + (sto.up === false ? ' tr-vial-gone' : ''), rack);
        var water = el('div', 'tr-water', vial);
        water.style.height = u === null || u === undefined || sto.up === false ? '0' : Math.round(u * 100) + '%';
        text(vial, 'tr-vial-l', sto.label);
        text(vial, 'tr-vial-v', sto.up === false ? '?' : u === null || u === undefined ? '—' : Math.round(u * 100) + '%');
        vial.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); storageSheet(); };
      })(stores[i]);
      if (tankBad) text(dyn, 'tr-tag tr-bad-tag', 'pool ' + d.tank.poolsDegraded.join(', '));
      if (d.vault) seedVault(d, rack);
      growLight(d);

      // ---------- firing alerts: a paper tag on the glass ----------
      var firewallAlert = firewallState(d), alertCount = (d.alerts || []).length + (firewallAlert && firewallAlert.level !== 'ok' && !firewallFiring(d) ? 1 : 0);
      if (alertCount) {
        var tag = text(dyn, 'tr-tag', '⚠ ' + alertCount + ' alert' + (alertCount > 1 ? 's' : ''));
        tag.onclick = function (e) { if (stage.editing) return; e.stopPropagation(); alertsSheet(); };
      }
    }

    // ---------- sheets ----------
    function row(body, dotCls, label, value) {
      var r = el('div', 'tr-row', body);
      el('i', 'tr-dot ' + dotCls, r);
      text(r, 'tr-row-l', label);
      if (value) text(r, 'tr-row-v', value);
    }
    function hostSheet(name) {
      var d = lab(), hst = null, i;
      for (i = 0; i < d.hosts.length; i++) if (d.hosts[i].name === name) hst = d.hosts[i];
      if (!hst) return;
      var owner = { widget: id };
      var body = stage.openSheet(hst.name, owner);
      owner.redraw = function () {
        clear(body);
        text(body, 'hh-p', hst.up ? 'CPU ' + pct(hst.cpu) + ' · memory ' + pct(hst.mem) + ' · hottest sensor ' + (hst.temp === null ? '—' : hst.temp + '°C') +
          (hst.uptimeDays !== null ? ' · up ' + hst.uptimeDays + ' day' + (hst.uptimeDays === 1 ? '' : 's') : '') : 'Not answering Prometheus.');
        var st = hst.storage, ds = diskState(st);
        if (st) {
          text(body, 'tr-group', 'Storage');
          row(body, ds.level === 'bad' ? 'tr-down' : ds.level === 'warn' ? 'tr-warn' : 'tr-ok', 'local ZFS pool', st.localUsed === null ? '—' : Math.round(st.localUsed * 100) + '% full');
          for (var q = 0; q < st.disks.length; q++) {
            var dd = st.disks[q], dstate = diskState({ disks: [dd], localUsed: null, poolsDegraded: [] });
            row(body, dstate.level === 'bad' ? 'tr-down' : dstate.level === 'warn' ? 'tr-warn' : 'tr-ok', dd.device + (dd.model ? ' · ' + dd.model : ''),
              dstate.level === 'bad' ? dstate.why : (dd.wear !== null ? Math.round(dd.wear * 100) + '% worn' : dd.healthy ? 'SMART ok' : ''));
          }
          text(body, 'tr-group', 'Guests');
        }
        var list = el('div', 'tr-list', body);
        for (var j = 0; j < hst.guests.length; j++) {
          var g = hst.guests[j];
          row(list, g.up ? 'tr-ok' : 'tr-off', g.id + ' ' + g.name, (g.type === 'qemu' ? 'VM' : 'CT') + (g.up ? '' : ' · stopped'));
        }
      };
      owner.redraw();
    }
    function servicesSheet() {
      var d = lab();
      if (!d || !d.services) return;
      var body = stage.openSheet('Services');
      var groups = {}, order = [], i;
      for (i = 0; i < d.services.length; i++) {
        var s = d.services[i];
        if (!groups[s.category]) { groups[s.category] = []; order.push(s.category); }
        groups[s.category].push(s);
      }
      order.sort();
      var list = el('div', 'tr-list tr-cols', body);
      for (i = 0; i < order.length; i++) {
        text(list, 'tr-group', order[i]);
        var g = groups[order[i]].sort(function (a, b) { return a.up === b.up ? (a.name < b.name ? -1 : 1) : a.up ? 1 : -1; });
        for (var j = 0; j < g.length; j++) row(list, g[j].up ? 'tr-ok' : 'tr-down', nice(g[j].name) + (g[j].core ? ' ★' : ''), g[j].up ? '' : 'down');
      }
    }
    function storageSheet() {
      var d = lab(), body = stage.openSheet('Storage');
      var stores = d.stores || [];
      for (var i = 0; i < stores.length; i++) {
        var s2 = stores[i], u = s2.used;
        row(body, s2.up === false || u >= 0.95 ? 'tr-down' : u >= 0.85 ? 'tr-warn' : 'tr-ok', s2.label + ' · ' + s2.note,
          s2.up === false ? 'not answering' : (u === null ? '—' : Math.round(u * 100) + '% of ' + size(s2.size)));
      }
      text(body, 'tr-group', 'Hosts');
      for (i = 0; i < d.hosts.length; i++) {
        var h = d.hosts[i], ds = diskState(h.storage);
        row(body, ds.level === 'bad' ? 'tr-down' : ds.level === 'warn' ? 'tr-warn' : 'tr-ok', h.name, ds.why || (h.storage && h.storage.localUsed !== null ? 'disk ' + Math.round(h.storage.localUsed * 100) + '% · healthy' : ''));
      }
    }
    function vaultSheet() {
      var owner = { widget: id }, d0 = lab();
      if (!d0 || !d0.vault) return;
      var body = stage.openSheet(d0.vault.label + ' · backups', owner);
      owner.redraw = function () {
        var d = lab(), v = d.vault, vs = vaultState(d), now = stage.now(), t = v.tasks || {};
        clear(body);
        if (v.note) text(body, 'hh-p', v.note);
        text(body, 'hh-p', vs.level === 'gone' ? 'Can\'t hear ' + v.label + ': no fresh backup report, so nothing below is current.' :
          vs.level === 'ok' ? 'All quiet. ' + v.guests + ' guests have a backup; the newest was ' + ago(v.lastBackupAt, now) + '.' : vs.why);
        text(body, 'tr-group', 'Jars');
        row(body, v.used >= 0.95 ? 'tr-down' : v.used >= 0.85 ? 'tr-warn' : 'tr-ok', 'seeds · backup datastore',
          v.used === null ? '—' : Math.round(v.used * 100) + '% of ' + size(v.size) + (v.snapshots !== null ? ' · ' + v.snapshots + ' backups kept' : ''));
        var stores = vaultStores(d);
        for (var i = 0; i < stores.length; i++) row(body, stores[i].up === false || stores[i].used >= 0.95 ? 'tr-down' : stores[i].used >= 0.85 ? 'tr-warn' : 'tr-ok',
          stores[i].label + (stores[i].note ? ' · ' + stores[i].note : ''), stores[i].up === false ? 'not answering' : stores[i].used === null ? '—' : Math.round(stores[i].used * 100) + '% of ' + size(stores[i].size));
        text(body, 'tr-group', 'Jobs');
        var names = [['backup', 'last backup'], ['verify', 'verify'], ['verificationjob', 'verify job'], ['garbage_collection', 'clean-up (GC)'], ['prunejob', 'prune'], ['prune', 'prune'], ['syncjob', 'sync']];
        for (i = 0; i < names.length; i++) {
          var tk = t[names[i][0]];
          if (!tk) continue;
          row(body, !tk.ok ? 'tr-down' : tk.failures24h ? 'tr-warn' : 'tr-ok', names[i][1], (tk.ok ? 'ok · ' : 'FAILED · ') + ago(tk.at, now) + (tk.failures24h ? ' · ' + tk.failures24h + ' failed today' : ''));
        }
        if (v.stale.length) {
          text(body, 'tr-group', 'Not backed up in ' + v.staleDays + ' days');
          for (i = 0; i < v.stale.length; i++) row(body, 'tr-warn', v.stale[i].id + ' ' + v.stale[i].name, v.stale[i].days + ' days');
        }
      };
      owner.redraw();
    }
    function powerSheet() {
      var owner = { widget: id }, d0 = lab();
      if (!d0 || !d0.power) return;
      var body = stage.openSheet(d0.power.label + ' · power', owner);
      owner.redraw = function () {
        var d = lab(), p = d.power, ps = powerState(d);
        clear(body);
        if (p.note) text(body, 'hh-p', p.note);
        text(body, 'hh-p', ps.level === 'off' ? 'Can\'t hear the ' + p.label + ', so the light is dark. The power itself may be fine.' :
          p.onBattery ? 'The house power is out and the lab is running on the battery.' : 'On house power. The lit cells of the grow light are the load the ' + p.label + ' carries.');
        if (ps.level === 'off') return;
        row(body, ps.level === 'ok' ? 'tr-ok' : ps.level === 'warn' ? 'tr-warn' : 'tr-down', 'power', p.onBattery ? 'on battery' : 'house power' + (p.voltage !== null ? ' · ' + p.voltage + ' V' : ''));
        row(body, p.load >= 80 ? 'tr-warn' : 'tr-ok', 'load', p.load === null ? '—' : p.load + '%');
        row(body, p.lowBattery ? 'tr-down' : p.charge !== null && p.charge < 50 ? 'tr-warn' : 'tr-ok', 'battery', (p.charge === null ? '—' : p.charge + '%') + ' · ' + minutes(p.runtime) + ' of runtime');
        if (p.shutdown) row(body, 'tr-down', 'shutdown', 'the lab is shutting down');
      };
      owner.redraw();
    }
    function alertsSheet() {
      var d = lab(), body = stage.openSheet('Alerts'), fs = firewallState(d);
      if (fs && fs.level !== 'ok') row(body, fs.level === 'bad' ? 'tr-down' : 'tr-warn', fwTitle(d.firewall), fs.why);
      for (var i = 0; i < (d.alerts || []).length; i++) {
        var a = d.alerts[i];
        row(body, a.severity === 'critical' ? 'tr-down' : 'tr-warn', a.name + (a.instance ? ' · ' + a.instance : ''), a.severity);
        if (a.summary) text(body, 'tr-summary', a.summary);
      }
    }

    return {
      update: function (pr) { props = pr; box.style.fontSize = (props.size || 2.03) * stage.height / 100 + 'px'; render(); },
      data: render,
      tick: function () {
        var d = lab(), fs = d && firewallState(d);
        if (fs && fs.offline !== cloudOffline) render();
        else if (d && (d.power || d.vault) && silent(d) !== wasSilent) render();
        if (d) wasSilent = silent(d);
        var m = CVRender.localParts(stage.now(), stage.tzOffsetMin).mi;
        if (m !== lastMinute) { lastMinute = m; clock(); }
      }
    };
  }

  CVRender.register('terrarium', terrariumWidget);
})();
