/* Ticker: a strip of scores and headlines scrolling past, like the bottom of a
 * sports channel.
 *
 * Data: stage.data.scores from lib/scores.js ({ leagues: { id: { ok, games } } }),
 *       stage.data.news (headline feeds) and stage.data.topics (topic -> feeds).
 *
 *   per league, in order: games on now (your teams first), today's finals,
 *   what's coming up (time in the screen's zone, and the TV channel)
 *   then, per ticked topic, its newest headlines
 *   your teams (props.teams, scoreboard abbreviations) are highlighted, or the
 *   only games shown when onlyTeams is on
 *   nothing set up        -> "Pick leagues or topics in the widget settings" (Studio only)
 *   nothing to show yet   -> a quiet still line, never an old score dressed as live
 *
 * New data waits for the strip to finish its pass, so nothing jumps mid-read.
 * The strip slides by a CSS transition (the compositor moves it), not per-frame
 * script: per-frame moves cost a weak mini PC half a core.
 * In Studio the strip stands still. ES5 only (tests/es5.test.js).
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, clear = U.clear;
  function el(tag, o) { var e = U.el(tag, o.className); if (o.text !== undefined) e.textContent = o.text; return e; }
  var NAMES = { nfl: 'NFL', nba: 'NBA', wnba: 'WNBA', mlb: 'MLB', nhl: 'NHL', mls: 'MLS', ncaaf: 'College football', ncaamb: 'Men’s college hoops', ncaawb: 'Women’s college hoops' };
  var STALE_MS = 30 * 60000;      // scores older than this are not shown as current
  var NEWS_MAX_AGE = 36 * 3600000;

  function clock(ms, stage) {
    var off = stage.tzOffsetMin || 0, g = CVRender.localParts(ms, off), n = CVRender.localParts(stage.now(), off);
    var h = g.h % 12 === 0 ? 12 : g.h % 12, t = h + ':' + U.pad(g.mi) + (g.h < 12 ? ' AM' : ' PM');
    var same = g.y === n.y && g.mo === n.mo && g.d === n.d;
    return same ? t : U.DAYS[g.wd].slice(0, 3) + ' ' + t;
  }
  function mineList(s) {
    var out = {}, parts = String(s || '').toUpperCase().split(/[\s,;\/]+/);
    for (var i = 0; i < parts.length; i++) if (parts[i]) out[parts[i]] = true;
    return out;
  }

  // Everything the strip shows, as plain data: [{ kind: 'label'|'game'|'head'|'note', ... }].
  function build(props, stage) {
    var out = [], now = stage.now(), mine = mineList(props.teams), any = false, i, j;
    var sc = stage.data.scores, leagues = props.leagues || [];
    for (i = 0; i < leagues.length; i++) {
      var id = leagues[i].league, L = sc && sc.leagues && sc.leagues[id];
      if (!L || !L.at || now - L.at > STALE_MS || !L.games) continue;
      var live = [], fin = [], next = [];
      for (j = 0; j < L.games.length; j++) {
        var g = L.games[j], m = !!(mine[g.home.abbr] || mine[g.away.abbr]);
        if (props.onlyTeams && !m) continue;
        var row = { kind: 'game', g: g, mine: m };
        if (g.state === 'in') live.push(row);
        else if (g.state === 'post') { if (now - g.at < 20 * 3600000) fin.push(row); }
        else if (g.at - now < 36 * 3600000) next.push(row);
      }
      var mineFirst = function (a, b) { return (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || a.g.at - b.g.at; };
      live.sort(mineFirst); fin.sort(mineFirst); next.sort(mineFirst);
      var games = live.concat(fin, next);
      if (!games.length) continue;
      out.push({ kind: 'label', text: NAMES[id] || id.toUpperCase() });
      out = out.concat(games);
      any = true;
    }
    var news = stage.data.news, topics = stage.data.topics || {}, per = props.headlines || 3;
    for (i = 0; i < (props.topics || []).length; i++) {
      var tp = topics[props.topics[i].topic];
      if (!tp || !news || !news.feeds) continue;
      var heads = [], seen = {};
      for (j = 0; j < tp.feeds.length; j++) {
        var f = news.feeds[tp.feeds[j]];
        if (!f || !f.ok) continue;
        for (var k = 0; k < f.items.length; k++) {
          var it = f.items[k], key = String(it.title || '').toLowerCase();
          if (!it.title || seen[key] || (it.at && now - it.at > NEWS_MAX_AGE)) continue;
          seen[key] = true;
          heads.push({ kind: 'head', text: it.title, at: it.at || 0 });
        }
      }
      heads.sort(function (a, b) { return b.at - a.at; });
      heads = heads.slice(0, per);
      if (!heads.length) continue;
      out.push({ kind: 'label', text: tp.name });
      out = out.concat(heads);
      any = true;
    }
    if (any) return { mode: 'items', items: out };
    if (!leagues.length && !(props.topics || []).length) return { mode: 'setup' };
    return { mode: 'none' };
  }

  function team(t, cls) {
    return el('span', { className: 'tk-team' + (t.win ? ' tk-win' : '') + (cls || ''), text: t.abbr || '?' });
  }
  function gameEl(r, stage) {
    var g = r.g, n = el('span', { className: 'tk-item tk-game tk-' + g.state + (r.mine ? ' tk-mine' : '') });
    if (g.state === 'in') n.appendChild(el('span', { className: 'tk-dot', text: '●' }));
    if (g.state === 'pre') {
      n.appendChild(team(g.away));
      n.appendChild(el('span', { className: 'tk-at', text: '@' }));
      n.appendChild(team(g.home));
      n.appendChild(el('span', { className: 'tk-when', text: clock(g.at, stage) + (g.tv ? ' · ' + g.tv : '') }));
      return n;
    }
    n.appendChild(team(g.away));
    n.appendChild(el('span', { className: 'tk-score' + (g.away.win ? ' tk-win' : ''), text: g.away.score === null ? '' : g.away.score }));
    n.appendChild(team(g.home));
    n.appendChild(el('span', { className: 'tk-score' + (g.home.win ? ' tk-win' : ''), text: g.home.score === null ? '' : g.home.score }));
    n.appendChild(el('span', { className: 'tk-when', text: g.detail || (g.state === 'post' ? 'Final' : '') }));
    return n;
  }

  function tickerWidget(box, stage) {
    var props = {}, track = el('div', { className: 'tk-track' }), still = el('div', { className: 'tk-still' });
    var timer = null, width = 0, pending = true, shown = '';
    box.className = 'cv-widget cv-ticker';
    box.appendChild(track);
    box.appendChild(still);

    function paint() {
      var d = build(props, stage), sig = JSON.stringify(d);
      pending = false;
      if (sig === shown && width) return;
      shown = sig;
      clear(track);
      still.textContent = '';
      if (d.mode !== 'items') {
        still.textContent = d.mode === 'setup' ? (stage.editing ? 'Pick leagues or topics in the widget settings' : '') : 'Scores and headlines will run here';
        width = 0;
        return;
      }
      for (var i = 0; i < d.items.length; i++) {
        var it = d.items[i];
        if (it.kind === 'label') track.appendChild(el('span', { className: 'tk-label', text: it.text }));
        else if (it.kind === 'game') track.appendChild(gameEl(it, stage));
        else track.appendChild(el('span', { className: 'tk-item tk-head', text: it.text }));
      }
      width = track.offsetWidth;
    }
    function place(px, secs) {
      track.style.transition = secs ? 'transform ' + secs.toFixed(2) + 's linear' : 'none';
      track.style.transform = 'translate3d(' + Math.round(px) + 'px,0,0)';
    }
    // One pass: start just off the right edge, and let the compositor slide the
    // strip past (a CSS transition) instead of moving it from script every frame,
    // which cost a weak mini PC half a core. New data is painted between passes.
    function pass() {
      clearTimeout(timer);
      if (pending || !width) paint();
      var bw = box.clientWidth || 1;
      if (!width) { place(0, 0); timer = setTimeout(pass, 15000); return; }
      place(bw, 0);
      void track.offsetWidth;   // let the start position take before the slide
      var fs = parseFloat(box.style.fontSize) || 20, secs = (bw + width) / ((props.speed || 4) * fs * 0.9);
      place(-width, secs);
      timer = setTimeout(pass, secs * 1000 + 400);
    }
    function size() {
      box.style.fontSize = (props.size || 2.6) * stage.height / 100 + 'px';
      var hex = /^#[0-9a-f]{6}$/i.test(props.bg || '') ? props.bg : '#0d1117', v = parseInt(hex.slice(1), 16);
      var a = props.bgOpacity === undefined ? 0.9 : props.bgOpacity / 100;
      box.style.backgroundColor = 'rgba(' + (v >> 16) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
      track.style.lineHeight = box.clientHeight + 'px';
      still.style.lineHeight = box.clientHeight + 'px';
    }
    function stop() { clearTimeout(timer); timer = null; }

    return {
      update: function (p) {
        props = p || {};
        stop();
        shown = '';
        setTimeout(function () {
          size();
          paint();
          if (stage.editing) { place(0, 0); return; }
          pass();
        }, 0);
      },
      // New data waits for the end of the pass; an empty strip takes it at once.
      data: function () {
        pending = true;
        if (stage.editing) { paint(); place(0, 0); }
        else if (!width && timer !== null) pass();
      },
      tick: function () { if (!width) paint(); },
      destroy: stop
    };
  }

  CVRender.register('ticker', tickerWidget);
})();
