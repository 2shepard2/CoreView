/* Music visualizer: the song playing on the house speakers, drawn as it plays.
 *
 *   pulse   the album cover in the middle, sound bursting out around it
 *   bars    a glowing skyline of bars with its reflection
 *   warp    flying through stars that surge with the beat
 *   mix     a different one of these for every song
 *
 * Colours come from the cover itself (coverColors).
 *
 * A tap goes to the next look and names it. That screen remembers it until the
 * look is changed in Studio.
 *
 *   nothing playing         -> a slow, dim ripple and "Waiting for music"
 *   music server silent     -> grey, still, "Can't hear the music system"
 *
 * stage.viz (render.js) holds what the server sent: state (track, colours) and
 * frames [at, level, bands] / hits [at, strength, beat], stamped with the
 * moment the speaker plays them. Each picture looks up "now" and blends the two
 * frames around it. If a screen can't keep up, the canvas gets coarser.
 * ES5 only (tests/es5.test.js).
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var el = CVRender.util.el;
  var LOOKS = ['pulse', 'bars', 'warp'], STORE = 'cv-visualizer-look', TAU = Math.PI * 2;
  var NAMES = { pulse: 'Album pulse', bars: 'Glowing bars', warp: 'Star flight', mix: 'Surprise me' };
  var PALETTES = {
    neon: [[255, 45, 149], [0, 229, 255]],
    sunset: [[255, 94, 58], [255, 200, 60]],
    ocean: [[0, 119, 255], [64, 240, 200]],
    violet: [[124, 77, 255], [255, 105, 210]]
  };
  var SILVER = [[148, 158, 176], [244, 247, 255]];
  var FALLBACK = ['neon', 'violet', 'ocean', 'sunset'];

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rgba(c, a) { return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + a + ')'; }
  function mix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  function brighten(c) { var hi = Math.max(c[0], c[1], c[2], 1), k = Math.max(1, 225 / hi); return [c[0] * k, c[1] * k, c[2] * k]; }

  // The two colours a person would name on a cover, from its pixels (RGBA).
  // What stands out counts, not what fills the most space: an orange jacket
  // beats a grey sky. A cover with no real colour gives silver and white.
  function coverColors(px) {
    var N = 24, sum = [], total = 0, i, j, r, g, b, hi, lo, sat, h, w;
    for (i = 0; i < N; i++) sum.push([0, 0, 0, 0, 0]);
    for (i = 0; i + 3 < px.length; i += 4) {
      total++;
      r = px[i]; g = px[i + 1]; b = px[i + 2];
      hi = Math.max(r, g, b); lo = Math.min(r, g, b);
      sat = hi ? (hi - lo) / hi : 0;
      if (hi < 70 || sat < 0.35) continue;
      h = hi === r ? ((g - b) / (hi - lo) + 6) % 6 : hi === g ? (b - r) / (hi - lo) + 2 : (r - g) / (hi - lo) + 4;
      w = sat * sat * hi / 255;
      j = Math.floor(h * N / 6) % N;
      sum[j][0] += r * w; sum[j][1] += g * w; sum[j][2] += b * w; sum[j][3] += w; sum[j][4]++;
    }
    function around(k, at) { return sum[(k + N - 1) % N][at] + sum[k][at] + sum[(k + 1) % N][at]; }
    function best(from) {
      var top = -1, k, d;
      for (k = 0; k < N; k++) {
        d = from < 0 ? N : Math.min((k - from + N) % N, (from - k + N) % N);
        if (d >= 4 && (top < 0 || around(k, 3) > around(top, 3))) top = k;
      }
      return top;
    }
    function colour(k) { // the average is duller than what the eye remembers: enrich it
      var w3 = around(k, 3) || 1, c = brighten([around(k, 0) / w3, around(k, 1) / w3, around(k, 2) / w3]), hi3 = Math.max(c[0], c[1], c[2]);
      return [Math.max(0, hi3 - (hi3 - c[0]) * 1.25), Math.max(0, hi3 - (hi3 - c[1]) * 1.25), Math.max(0, hi3 - (hi3 - c[2]) * 1.25)];
    }
    var one = best(-1), two;
    if (around(one, 4) < total * 0.03) return SILVER;
    two = best(one);
    // A small second colour is an accent; a trace of one is noise.
    if (around(two, 4) < total * 0.015 || around(two, 3) < around(one, 3) * 0.08) return [colour(one), mix(colour(one), [255, 255, 255], 0.55)];
    return [colour(one), colour(two)];
  }
  CVRender.util.coverColors = coverColors;

  function visualizerWidget(box, stage) {
    var props = {}, canvas = el('canvas', 'vz-canvas', box), ctx = canvas.getContext('2d');
    var cap = el('div', 'vz-cap', box), thumb = el('div', 'vz-thumb', cap), words = el('div', 'vz-words', cap);
    var titleEl = el('div', 'vz-title', words), artistEl = el('div', 'vz-artist', words);
    var track = el('div', 'vz-track', words), fill = el('div', 'vz-fill', track);
    var note = el('div', 'vz-note', box), label = el('div', 'vz-label', box), labelTimer = null;
    var raf = null, last = 0, W = 0, H = 0, boxW = 0, boxH = 0, res = 1, slow = 0, quick = 0;
    var bars = [], caps = [], gain = [], level = 0, bass = 0, bassAvg = 0, kick = 0, lastT = 0, spin = 0;
    var rings = [], stars = [], ringAt = 0, c1 = PALETTES.neon[0], c2 = PALETTES.neon[1], look = 'pulse';
    var shown = '', cover = null, coverId = null, coverOk = false, coverPal = null, playing = false, mode = '', barFill = null, lastFill = -1;

    function size() {
      boxW = box.clientWidth; boxH = box.clientHeight;
      var bw = boxW || 1, bh = boxH || 1;
      W = Math.max(1, Math.round(Math.min(960, bw) * res)); H = Math.max(1, Math.round(W * bh / bw));
      canvas.width = W; canvas.height = H;
      barFill = null; stars = [];
      for (var i = 0; i < 220; i++) stars.push({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: 0.05 + Math.random() * 0.95, c: Math.random() });
    }

    // ---------- the look: Studio's choice, or this screen's own (tapped) ----------
    var tapped = null;
    function chosen() { return tapped || props.style || 'mix'; }
    function recall() {
      tapped = null;
      if (stage.editing) return;
      try {
        var s = JSON.parse(window.localStorage.getItem(STORE) || 'null');
        if (s && s.studio === (props.style || 'mix') && NAMES[s.look]) tapped = s.look;
      } catch (e) { /* no storage: the choice lasts until the page reloads */ }
    }
    box.onclick = function (e) {
      if (stage.editing) return;
      e.stopPropagation();
      if (mode === 'dead') return;
      // One fixed round, so every look is reachable whatever "Surprise me" shows.
      var order = LOOKS.concat('mix');
      tapped = order[(order.indexOf(chosen()) + 1) % order.length];
      try { window.localStorage.setItem(STORE, JSON.stringify({ studio: props.style || 'mix', look: tapped })); } catch (err) { /* see recall */ }
      shown = '';
      label.textContent = NAMES[tapped];
      label.className = 'vz-label vz-on';
      clearTimeout(labelTimer);
      labelTimer = setTimeout(function () { label.className = 'vz-label'; }, 1600);
    };

    // ---------- the song ----------
    // A gapless song change is announced early: show it when it is heard.
    var current = null, next = null;
    function song(now) {
      var v = stage.viz, t = v.state && v.state.track;
      if (t !== next) { next = t; }
      if (!next) current = null;
      else if (!current || next.at <= now + 50 || (next.title === current.title && next.artist === current.artist)) current = next;
      return current;
    }
    function setSong(t) {
      var key = t ? [t.title, t.artist, t.art, props.palette, chosen()].join('|') : 'none';
      if (key === shown) return;
      shown = key;
      titleEl.textContent = t ? t.title : '';
      artistEl.textContent = t ? t.artist : '';
      var name = t ? t.title + t.artist : '';
      look = chosen() === 'mix' ? LOOKS[hash(name) % LOOKS.length] : chosen();
      if (coverId !== (t && t.art)) {
        coverId = t && t.art; coverOk = false; cover = null; coverPal = null;
        thumb.style.backgroundImage = '';
        if (coverId) {
          var img = new Image(), id = coverId;
          img.onload = function () {
            if (id !== coverId) return;
            cover = img; coverOk = true; coverPal = readCover(img);
            thumb.style.backgroundImage = 'url("' + img.src + '")';
            paint(name); layout();
          };
          img.src = stage.vizArtUrl(id);
        }
      }
      paint(name);
      layout();
    }
    function readCover(img) {
      try {
        var c = document.createElement('canvas'), x;
        c.width = c.height = 64;
        x = c.getContext('2d');
        x.drawImage(img, 0, 0, 64, 64);
        return coverColors(x.getImageData(0, 0, 64, 64).data);
      } catch (e) { return null; }
    }
    function paint(name) {
      // No cover (yet): a set of its own for each song.
      var pal = PALETTES[props.palette] || coverPal || PALETTES[FALLBACK[hash(name) % FALLBACK.length]];
      c1 = pal[0]; c2 = pal[1];
      barFill = null;
    }
    function layout() {
      cap.style.display = props.showTitle === false || !titleEl.textContent ? 'none' : '';
      // Pulse has the cover in the middle already.
      thumb.style.display = coverOk && look !== 'pulse' ? '' : 'none';
    }

    // ---------- the sound at this moment ----------
    function listen(t, dt) {
      var fr = stage.viz.frames, i = 0, a, b, k, n, j, v;
      while (i < fr.length && fr[i][0] <= t) i++;
      a = i ? fr[i - 1] : null; b = fr[i] || null;
      var live = !!a && t - a[0] < 400;
      n = live ? a[2].length : bars.length || 24;
      k = live && b && b[0] - a[0] < 200 ? (t - a[0]) / (b[0] - a[0]) : 0;
      var fall = dt / 420, low = 0;
      for (j = 0; j < n; j++) {
        v = live ? (k ? a[2][j] + (b[2][j] - a[2][j]) * k : a[2][j]) / 255 : 0;
        // Each band against its own recent loudest, so treble isn't always tiny
        // and quiet songs still fill the screen.
        gain[j] = Math.max(0.3, v, (gain[j] || 0.6) - dt / 60000);
        v = clamp((v / gain[j] - 0.42) / 0.58, 0, 1) * (0.55 + 0.45 * clamp(gain[j] / 0.6, 0, 1));
        v = Math.pow(v, 1.25);
        bars[j] = Math.max(v, (bars[j] || 0) - fall);
        caps[j] = Math.max(bars[j], (caps[j] || 0) - dt / 1600);
        if (j < 4) low += bars[j] / 4;
      }
      bars.length = caps.length = n;
      var lv = live ? clamp((a[1] / 255 - 0.35) / 0.5, 0, 1) : 0;
      level += (lv - level) * clamp(dt / 120, 0, 1);
      if (low - bassAvg > 0.22) kick = Math.max(kick, clamp((low - bassAvg) * 1.6, 0, 1));
      bassAvg += (low - bassAvg) * clamp(dt / 300, 0, 1);
      bass = low;
      var hits = stage.viz.hits;
      for (j = 0; j < hits.length; j++) if (hits[j][0] > lastT && hits[j][0] <= t && t - hits[j][0] < 250) {
        v = hits[j][2] ? 0.8 : hits[j][1] / 255;
        if (v > 0.35) kick = Math.max(kick, v);
      }
      lastT = t;
      if (kick > 0.6 && t - ringAt > 220) { ringAt = t; rings.push({ r: 0, a: kick }); if (rings.length > 6) rings.shift(); }
      return live;
    }

    // ---------- pictures ----------
    function backdrop(cx, cy) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#050508';
      ctx.fillRect(0, 0, W, H);
      var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * (0.55 + 0.12 * bass));
      g.addColorStop(0, rgba(mix(c1, c2, 0.3), 0.1 + 0.22 * bass + 0.12 * kick));
      g.addColorStop(1, rgba(c1, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    function pulse(dt) {
      var cx = W / 2, cy = H * (props.showTitle === false ? 0.5 : 0.44), S = Math.min(W, H);
      var R = S * 0.2 * (1 + 0.07 * kick + 0.03 * bass), n = bars.length, i, r, a, len, j;
      backdrop(cx, cy);
      ctx.globalCompositeOperation = 'lighter';
      for (i = rings.length - 1; i >= 0; i--) {
        r = rings[i]; r.r += dt / 1100;
        if (r.r >= 1) { rings.splice(i, 1); continue; }
        ctx.strokeStyle = rgba(c2, (1 - r.r) * 0.45 * r.a);
        ctx.lineWidth = S * 0.012 * (1 - r.r) + 1;
        ctx.beginPath(); ctx.arc(cx, cy, R + r.r * S * 0.55, 0, TAU); ctx.stroke();
      }
      spin += dt / 14000 + kick * dt / 9000;
      ctx.lineCap = 'round';
      // The bands run once down each side, so the burst is always symmetrical;
      // three spokes per band, blended, keep the ring full.
      var spokes = n * 3, step = Math.PI / spokes;
      ctx.lineWidth = Math.max(1.5, (R * 1.1) * step * 0.62);
      for (i = 0; i < spokes; i++) {
        j = Math.floor(i / 3); a = (i % 3) / 3;
        len = bars[j] * (1 - a) + (bars[Math.min(n - 1, j + 1)]) * a;
        len = S * (0.012 + 0.26 * len);
        ctx.strokeStyle = rgba(mix(c1, c2, i / spokes), 0.9);
        ctx.beginPath();
        for (var side = -1; side <= 1; side += 2) {
          var an = Math.PI / 2 + side * (i + 0.5) * step + spin * 0.6;
          var x = Math.cos(an), y = Math.sin(an);
          ctx.moveTo(cx + x * R * 1.07, cy + y * R * 1.07);
          ctx.lineTo(cx + x * (R * 1.07 + len), cy + y * (R * 1.07 + len));
        }
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();
      if (coverOk) ctx.drawImage(cover, cx - R, cy - R, R * 2, R * 2);
      else {
        var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
        g.addColorStop(0, rgba(c2, 0.35 + 0.6 * bass)); g.addColorStop(1, rgba(c1, 0.25 + 0.4 * bass));
        ctx.fillStyle = g; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      }
      ctx.restore();
      ctx.strokeStyle = rgba(c2, 0.55 + 0.45 * kick);
      ctx.lineWidth = Math.max(1.5, S * 0.006);
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
    }

    function skyline() {
      var n = bars.length, count = n * 2, base = H * 0.66, top = H * 0.58, gap = W * 0.92 / count, x0 = W * 0.04, i, j, h, x;
      backdrop(W / 2, base);
      if (!barFill) {
        barFill = ctx.createLinearGradient(0, base - top, 0, base);
        barFill.addColorStop(0, rgba(c2, 1)); barFill.addColorStop(1, rgba(c1, 1));
      }
      for (i = 0; i < count; i++) {
        // Bass in the middle, treble at both edges.
        j = i < n ? n - 1 - i : i - n;
        h = Math.max(H * 0.006, bars[j] * top);
        x = x0 + i * gap;
        ctx.globalAlpha = 1;
        ctx.fillStyle = barFill;
        ctx.fillRect(x, base - h, gap * 0.7, h);
        ctx.globalAlpha = 0.16 + 0.1 * kick;
        ctx.fillRect(x, base + H * 0.008, gap * 0.7, h * 0.32);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#ffffff';
        if (caps[j] > 0.03) ctx.fillRect(x, base - caps[j] * top - H * 0.012, gap * 0.7, Math.max(1, H * 0.005));
      }
      ctx.globalAlpha = 1;
    }

    function warp(dt) {
      var cx = W / 2, cy = H * 0.47, i, s, px, py, qx, qy, z, a, speed = 0.00006 + 0.0005 * level + 0.0011 * kick;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(4,4,9,' + (0.5 - 0.2 * kick) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      var R = Math.min(W, H) * (0.1 + 0.22 * bass + 0.1 * kick), g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.6);
      g.addColorStop(0, rgba(mix(c2, [255, 255, 255], 0.4), 0.35 * bass + 0.25 * kick));
      g.addColorStop(0.35, rgba(c1, 0.22 * bass + 0.12)); g.addColorStop(1, rgba(c1, 0));
      ctx.fillStyle = g; ctx.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
      ctx.lineCap = 'round';
      for (i = 0; i < stars.length; i++) {
        s = stars[i]; z = s.z;
        s.z -= dt * speed;
        if (s.z <= 0.03) { s.x = Math.random() * 2 - 1; s.y = Math.random() * 2 - 1; s.z = 1; continue; }
        px = cx + s.x / s.z * cx * 0.5; py = cy + s.y / s.z * cx * 0.5;
        if (px < -W * 0.2 || px > W * 1.2 || py < -H * 0.2 || py > H * 1.2) { s.x = Math.random() * 2 - 1; s.y = Math.random() * 2 - 1; s.z = 1; continue; }
        z = Math.min(1, z + dt * speed * 1.5);
        qx = cx + s.x / z * cx * 0.5; qy = cy + s.y / z * cx * 0.5;
        // Each star follows one band: that part of the music lights it up.
        a = clamp((1 - s.z) * (0.35 + 0.9 * (bars[Math.floor(s.c * bars.length)] || 0)), 0.05, 1);
        ctx.strokeStyle = rgba(mix(c1, c2, s.c), a);
        ctx.lineWidth = Math.max(1, (1 - s.z) * W * 0.006);
        ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(px + 0.5, py); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    function resting(now, dead) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#050508';
      ctx.fillRect(0, 0, W, H);
      ctx.lineWidth = Math.max(1, H * 0.004);
      for (var k = 0; k < 3; k++) {
        ctx.beginPath();
        for (var x = 0; x <= W; x += 8) {
          var y = H * 0.5 + (dead ? 0 : Math.sin(x / W * (4 + k) + now / 2600 + k * 2) * H * 0.05 * (k + 1) / 2);
          if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.strokeStyle = dead ? 'rgba(120,120,125,0.35)' : rgba(k % 2 ? c2 : c1, 0.28 - k * 0.06);
        ctx.stroke();
      }
    }

    // ---------- loop ----------
    function setMode(m) {
      if (m === mode) return;
      mode = m;
      note.textContent = m === 'dead' ? 'Can\'t hear the music system' : m === 'rest' ? 'Waiting for music' : '';
      note.style.display = m === 'live' ? 'none' : '';
      if (m !== 'live') cap.style.display = 'none'; else layout();
    }
    function draw(clock) {
      if (box.clientWidth !== boxW || box.clientHeight !== boxH) size();
      var dt = last ? clamp(clock - last, 1, 100) : 16, now = stage.now(), t = now - (props.nudge || 0);
      last = clock;
      var s = stage.viz.state;
      if (!s || !s.ok) { setMode('dead'); resting(now, true); return; }
      var tr = song(t);
      if (tr) setSong(tr);
      var live = listen(t, dt);
      kick = Math.max(0, kick - dt / 260);
      if (!tr || (!s.playing && !live && level < 0.02)) { setMode('rest'); resting(now, false); return; }
      setMode('live');
      if (look === 'bars') skyline(); else if (look === 'warp') warp(dt); else pulse(dt);
      var part = tr.duration && tr.startedAt ? clamp((t - tr.startedAt) / tr.duration, 0, 1) : 0, pc = Math.round(part * 1000) / 10;
      if (pc !== lastFill) { lastFill = pc; track.style.visibility = part ? '' : 'hidden'; fill.style.width = pc + '%'; }
    }
    function loop(clock) {
      raf = window.requestAnimationFrame(loop);
      var gapMs = last ? clock - last : 16, busy = window.performance && window.performance.now ? window.performance.now() : 0;
      if (gapMs < 14) return;
      draw(clock);
      if (!busy || mode !== 'live') return;
      // Too heavy for this screen for about two seconds: draw it coarser.
      if (window.performance.now() - busy > 22 || (gapMs > 45 && gapMs < 400)) slow++; else slow = Math.max(0, slow - 0.5);
      if (slow > 50 && res > 0.4) { slow = 0; res *= 0.7; size(); }
    }
    function stop() { if (raf) window.cancelAnimationFrame(raf); raf = null; }

    // The editor shows one still, made-up moment.
    function still() {
      size();
      bars = []; caps = [];
      for (var i = 0; i < 24; i++) { bars.push(0.25 + 0.65 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45))); caps.push(Math.min(1, bars[i] + 0.06)); }
      bass = 0.6; kick = 0.5; level = 0.6; rings = [{ r: 0.3, a: 0.8 }, { r: 0.6, a: 0.7 }];
      shown = ''; setSong({ title: 'Song title', artist: 'Artist', art: null });
      mode = ''; setMode('live'); fill.style.width = '40%';
      if (look === 'bars') skyline(); else if (look === 'warp') { ctx.fillStyle = '#050508'; ctx.fillRect(0, 0, W, H); warp(60); } else pulse(16);
    }

    return {
      update: function (p) {
        props = p || {};
        shown = ''; stop(); recall();
        box.style.fontSize = (props.size || 4) * stage.height / 100 + 'px';
        if (stage.editing) { still(); return; }
        size();
        last = 0;
        raf = window.requestAnimationFrame(loop);
      },
      destroy: function () { stop(); clearTimeout(labelTimer); coverId = null; }
    };
  }

  CVRender.register('visualizer', visualizerWidget);
})();
