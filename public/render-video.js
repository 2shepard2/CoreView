/* Live TV and Video clips: YouTube channels picked by topic (lib/topics.js)
 * or added by the household, played through YouTube's own embedded player.
 *
 * Live TV
 *   nothing picked        -> "Pick topics or channels for Live TV in Studio" (grey)
 *   first seconds         -> "Finding what's live…"
 *   no channel answers    -> "Can't reach YouTube" (grey, still)
 *   none live right now   -> "Nothing is live right now" and which channels it watches
 *   live                  -> the first live channel plays (muted, captions, unless set
 *                            otherwise); buttons under it switch channels
 *   in Studio             -> the live picture as a still, with its name
 *   a touch on the picture (the player takes the focus) keeps the view on screen for
 *   keepMinutes, like the Web page widget: the page never sees touches inside a player
 *
 * Video clips
 *   tiles: picture, title (two lines), "Channel · 2 h ago"; channels take turns
 *                            (newest first within each), Shorts skipped
 *   tap a tile            -> it plays big over the screen; "Close" or the end of the video
 *                            closes it; while it plays the screen doesn't drift to its idle view
 *   a channel not answering -> left out, "1 channel not answering" in grey
 *   none answering        -> "Can't reach YouTube"
 *
 * Data: stage.data.topics (topic -> channels), stage.data.live (lib/live.js),
 * stage.data.news (channel video feeds, lib/news.js). Thumbnails come through
 * the server (api/video/<id>.jpg). Players only load on real screens
 * (stage.liveSites); Studio shows stills. ES5 only.
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear;
  var FRESH = 20 * 60000;     // an answer older than this means the source isn't answering
  var GRACE = 25000;          // after the screen starts, give the first check this long
  var PLAYER = 'https://www.youtube-nocookie.com/embed/';

  function channelId(s) {
    var t = String(s || '').replace(/^\s+|\s+$/g, '');
    if (/^UC[0-9A-Za-z_-]{22}$/.test(t)) return t;
    var m = /youtube\.com\/channel\/(UC[0-9A-Za-z_-]{22})(?:[\/?#]|$)/i.exec(t);
    return m ? m[1] : '';
  }
  // Every channel a widget follows: its topics' channels, then its own (same order as the server).
  function channelsOf(props, stage) {
    var out = [], seen = {}, topics = stage.data.topics || {}, i, j, t, id;
    function add(cid, name) { if (cid && !seen[cid]) { seen[cid] = true; out.push({ id: cid, name: name }); } }
    for (i = 0; i < (props.topics || []).length; i++) {
      t = topics[props.topics[i].topic];
      for (j = 0; t && j < t.channels.length; j++) add(t.channels[j].id, t.channels[j].name);
    }
    for (i = 0; i < (props.channels || []).length; i++) {
      id = channelId(props.channels[i].channel);
      add(id, props.channels[i].name || '');
    }
    return out;
  }
  function ago(ms) {
    var m = Math.floor(ms / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.floor(m / 60) + ' h ago';
    return Math.floor(m / 1440) + ' d ago';
  }
  function note(parent, cls, words) { var e = el('div', cls, parent); e.textContent = words; return e; }
  function thumb(id) { return 'api/video/' + id + '.jpg'; }
  function playerUrl(video, o) {
    return PLAYER + video + '?autoplay=1&playsinline=1&rel=0&modestbranding=1&enablejsapi=1' +
      (o.sound ? '' : '&mute=1') + (o.captions ? '&cc_load_policy=1&cc_lang_pref=en' : '');
  }
  function frame(parent, cls) {
    var f = document.createElement('iframe');
    f.className = cls;
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
    f.setAttribute('allowfullscreen', '');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    parent.appendChild(f);
    return f;
  }

  // ---------------- Live TV ----------------
  function liveWidget(box, stage) {
    var props = {}, sig = null, born = stage.now(), picked = null, playing = '';
    // Built once: moving a playing frame in the page would reload it.
    var root = el('div', 'vt-root', box);
    var screen = el('div', 'vt-screen', root);
    var player = null, still = null, badge = null;
    var msg = el('div', 'vt-msg', screen);
    var bar = el('div', 'vt-bar', root);

    function read() {
      var list = channelsOf(props, stage), d = stage.data.live, now = stage.now(), out = { mode: 'live', live: [], idle: [], cur: null };
      if (!list.length) { out.mode = 'setup'; return out; }
      if (!d || !d.channels) { out.mode = now - born < GRACE ? 'wait' : 'down'; return out; }
      var answered = 0, i, c, s;
      for (i = 0; i < list.length; i++) {
        c = list[i]; s = d.channels[c.id];
        if (!s || !s.at || now - s.at > FRESH) continue;
        answered++;
        if (s.video) out.live.push({ id: c.id, name: c.name || s.title, video: s.video, title: s.title });
        else out.idle.push(c.name || c.id);
      }
      if (!answered) { out.mode = now - born < GRACE ? 'wait' : 'down'; return out; }
      if (!out.live.length) { out.mode = 'none'; return out; }
      for (i = 0; i < out.live.length; i++) if (out.live[i].id === picked) out.cur = out.live[i];
      if (!out.cur) out.cur = out.live[0];
      return out;
    }
    function show(node, on) { if (node) node.style.display = on ? '' : 'none'; }

    function render() {
      var d = read(), s = JSON.stringify([d, props.buttons, props.size, props.sound, props.captions, stage.editing]);
      if (s === sig) return;
      sig = s;
      box.style.fontSize = (props.size || 1.8) * stage.height / 100 + 'px';
      var live = stage.liveSites && !stage.editing, video = d.mode === 'live' ? d.cur.video : '';
      clear(msg); clear(bar);
      show(msg, d.mode !== 'live');
      if (d.mode === 'setup') note(msg, 'vt-big vt-grey', 'Pick topics or channels for Live TV in Studio');
      else if (d.mode === 'wait') note(msg, 'vt-big', 'Finding what\u2019s live\u2026');
      else if (d.mode === 'down') note(msg, 'vt-big vt-grey', 'Can\u2019t reach YouTube');
      else if (d.mode === 'none') {
        note(msg, 'vt-big', 'Nothing is live right now');
        note(msg, 'vt-small vt-grey', 'Watching: ' + d.idle.slice(0, 6).join(', ') + (d.idle.length > 6 ? '\u2026' : ''));
      }
      // The player only reloads for a new video or new sound/caption settings.
      var want = video && live ? video + '|' + !!props.sound + '|' + (props.captions !== false) : '';
      if (want !== playing) {
        playing = want;
        if (player) { screen.removeChild(player); player = null; }
        if (want) { player = frame(screen, 'vt-player'); player.src = playerUrl(video, { sound: props.sound, captions: props.captions !== false }); }
      }
      if (video && !live) {
        if (!still) { still = el('img', 'vt-still', screen); still.alt = ''; badge = el('div', 'vt-badge', screen); }
        if (still.getAttribute('src') !== thumb(video)) still.src = thumb(video);
        badge.textContent = 'LIVE \u00b7 ' + d.cur.name;
      }
      show(still, video && !live); show(badge, video && !live);
      var buttons = props.buttons !== false && d.mode === 'live';
      show(bar, buttons);
      root.className = 'vt-root' + (buttons ? ' vt-has-bar' : '');
      for (var i = 0; buttons && i < d.live.length; i++) {
        var b = el('button', 'vt-chan' + (d.live[i].id === d.cur.id ? ' vt-on' : ''), bar);
        b.textContent = d.live[i].name;
        b.setAttribute('data-ch', d.live[i].id);
        b.onclick = function (e) {
          e.stopPropagation();
          if (stage.editing) return;
          picked = this.getAttribute('data-ch');
          sig = null;
          render();
        };
      }
    }
    box.onclick = function (e) { if (!stage.editing) e.stopPropagation(); };
    var usedAt = 0;
    function focused() { return !!player && document.activeElement === player; }
    function onBlur() { setTimeout(function () { if (focused()) { usedAt = new Date().getTime(); if (stage.poke) stage.poke(); } }, 0); }
    window.addEventListener('blur', onBlur, false);
    var keeper = setInterval(function () {
      if (!focused()) return;
      if (new Date().getTime() - usedAt < (props.keepMinutes || 30) * 60000) { if (stage.poke) stage.poke(); }
      else { player.blur(); window.focus(); }
    }, 5000);
    return {
      update: function (p) { props = p || {}; sig = null; render(); },
      data: render,
      tick: render,
      destroy: function () {
        clearInterval(keeper);
        window.removeEventListener('blur', onBlur, false);
        if (player && player.parentNode) player.parentNode.removeChild(player);
        player = null;
      }
    };
  }

  // ---------------- Video clips ----------------
  var FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=';

  function clipsWidget(box, stage) {
    var props = {}, sig = null, born = stage.now(), overlay = null, pokeTimer = null;

    function read() {
      var list = channelsOf(props, stage), d = stage.data.news, now = stage.now(), out = { mode: 'clips', clips: [], bad: 0 };
      if (!list.length) { out.mode = 'setup'; return out; }
      if (!d || !d.feeds) { out.mode = now - born < GRACE ? 'wait' : 'down'; return out; }
      var maxAge = (props.maxAgeHours || 72) * 3600000, all = [], seen = {}, answered = 0, i, j, f, it;
      for (i = 0; i < list.length; i++) {
        f = d.feeds[FEED + list[i].id];
        if (!f || !f.ok || !f.at || now - f.at > 40 * 60000) { out.bad++; continue; }
        answered++;
        for (j = 0; j < f.items.length; j++) {
          it = f.items[j];
          if (!it.video || it.short || seen[it.video] || (it.at && now - it.at > maxAge)) continue;
          seen[it.video] = true;
          all.push({ video: it.video, title: it.title, at: it.at || 0, src: list[i].name || f.title });
        }
      }
      if (!answered) { out.mode = now - born < GRACE ? 'wait' : 'down'; return out; }
      // Channels take turns (newest first within each), so one busy channel
      // can't fill the row; each round is ordered newest first.
      all.sort(function (a, b) { return b.at - a.at; });
      var per = {}, rounds = [], r;
      for (i = 0; i < all.length; i++) {
        r = per[all[i].src] = (per[all[i].src] || 0) + 1;
        (rounds[r - 1] = rounds[r - 1] || []).push(all[i]);
      }
      all = [];
      for (i = 0; i < rounds.length; i++) all = all.concat(rounds[i]);
      all = all.slice(0, props.count || 6);
      if (!all.length) { out.mode = 'empty'; return out; }
      for (i = 0; i < all.length; i++) out.clips.push({ video: all[i].video, title: all[i].title, meta: [all[i].src, all[i].at ? ago(Math.max(0, now - all[i].at)) : ''].filter(Boolean).join(' · ') });
      return out;
    }

    function close() {
      if (pokeTimer) { clearInterval(pokeTimer); pokeTimer = null; }
      window.removeEventListener('message', onMessage, false);
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      overlay = null;
    }
    // YouTube's player reports its state by postMessage once told we're listening; 0 = ended.
    function onMessage(e) {
      if (!overlay || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
      var m = null;
      try { m = JSON.parse(e.data); } catch (_e) { return; }
      if (m && ((m.event === 'onStateChange' && m.info === 0) || (m.event === 'infoDelivery' && m.info && m.info.playerState === 0))) close();
    }
    function play(clip) {
      close();
      var host = box.parentNode || box;
      overlay = el('div', 'vc-over', host);
      var stageBox = el('div', 'vc-stage', overlay);
      var f = frame(stageBox, 'vc-player');
      f.onload = function () { try { f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'); } catch (_e) { /* the player still plays */ } };
      f.src = playerUrl(clip.video, { sound: props.sound !== false, captions: false });
      var bar = el('div', 'vc-overbar', overlay);
      note(bar, 'vc-overtitle', clip.title);
      var x = el('button', 'vc-close', bar);
      x.textContent = 'Close';
      x.onclick = function (e) { e.stopPropagation(); close(); };
      overlay.onclick = function (e) { e.stopPropagation(); };
      overlay.style.fontSize = Math.min(stage.width, stage.height) / 1080 * 22 + 'px';
      window.addEventListener('message', onMessage, false);
      // Watching counts as using the screen: no drifting to the idle view mid-video.
      pokeTimer = setInterval(function () { if (stage.poke) stage.poke(); }, 5000);
    }

    function render() {
      var d = read(), s = JSON.stringify([d, props, box.clientWidth, box.clientHeight]);
      if (s === sig) return;
      sig = s;
      clear(box);
      U.styleBox(box, props, stage);
      box.style.fontSize = (props.size || 1.8) * stage.height / 100 + 'px';
      box.className = 'cv-widget vc-box' + (props.outline ? ' cv-outline' : '');
      if (props.title) note(box, 'vc-title cv-acc', props.title);
      if (d.mode === 'setup') { note(box, 'vc-msg vc-grey', 'Pick topics or channels for Video clips in Studio'); return; }
      if (d.mode === 'wait') { note(box, 'vc-msg', 'Getting the latest videos…'); return; }
      if (d.mode === 'down') { note(box, 'vc-msg vc-grey', 'Can’t reach YouTube'); return; }
      if (d.mode === 'empty') { note(box, 'vc-msg', 'No new videos'); }
      var grid = el('div', 'vc-grid', box), i;
      // Columns from the box's shape: tiles about 13em wide, but never so wide
      // that one row (picture + two lines + source) is taller than the box.
      var fs = parseFloat(box.style.fontSize) || 16, gw = grid.clientWidth || box.clientWidth, gh = grid.clientHeight || box.clientHeight;
      var tallest = Math.max(4 * fs, (gh - 4 * fs) / 0.5625);
      var cols = Math.max(1, Math.min(8, Math.max(Math.floor(gw / (13 * fs)), Math.ceil(gw / tallest))));
      for (i = 0; i < d.clips.length; i++) {
        var c = d.clips[i], tile = el('div', 'vc-tile', grid);
        tile.style.width = (100 / cols) + '%';
        var pic = el('div', 'vc-pic', tile), img = el('img', 'vc-img', pic);
        img.src = thumb(c.video);
        img.alt = '';
        el('div', 'vc-playicon', pic);
        note(tile, 'vc-head', c.title);
        note(tile, 'vc-meta', c.meta);
        tile.setAttribute('data-i', String(i));
        tile.onclick = function (e) {
          e.stopPropagation();
          if (stage.editing || !stage.liveSites) return;
          play(d.clips[+this.getAttribute('data-i')]);
        };
      }
      // Only whole tiles: drop ones that don't fit the box.
      var gb = grid.getBoundingClientRect();
      while (grid.children.length > 1 && grid.clientHeight > 0 && grid.lastChild.getBoundingClientRect().bottom > gb.bottom + 1) grid.removeChild(grid.lastChild);
      if (d.bad) note(box, 'vc-note', d.bad + (d.bad === 1 ? ' channel' : ' channels') + ' not answering');
    }
    return {
      update: function (p) { props = p || {}; sig = null; render(); },
      data: render,
      tick: render,
      destroy: close
    };
  }

  CVRender.register('livetv', liveWidget);
  CVRender.register('clips', clipsWidget);
})();
