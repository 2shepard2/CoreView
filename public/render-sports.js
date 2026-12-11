/* Sports ("Team scores"): how the family's teams are doing, from Home Assistant's
 * Team Tracker sensors (HACS integration vasqued2/ha-teamtracker).
 *
 *   PRE  (game scheduled)  -> "Next: vs Bears", the day and time, TV channel, record
 *   IN   (live)            -> LIVE marker, both scores large, period and clock,
 *                             a quiet last-play line
 *   POST (final)           -> "Final", both scores, winner bright, loser dimmed
 *   BYE                    -> grey "No game this week"
 *   NOT_FOUND              -> grey "Can't find this team"
 *   missing / unavailable  -> grey "Can't hear Home Assistant" (never an old score)
 *
 * Layouts: "list" = one row per team (up to 6); "spotlight" = one big card for
 * the most interesting team (a live game first, then the soonest game, then the
 * latest result).
 *
 * Logos: Team Tracker's logos are https URLs to ESPN, and display pages run
 * under img-src 'self' data: blob:, so a team is drawn as a round badge in
 * its own colour with its abbreviation instead. ES5 only (tests/es5.test.js).
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear;
  var GONE = { unavailable: 1, unknown: 1, '': 1 };

  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function num(v) { return v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v); }

  // "3rd quarter · 4:12", "Halftime", "2nd period", baseball: Team Tracker puts the inning in `clock`.
  function periodText(a) {
    var sport = str(a.sport).toLowerCase(), q = str(a.quarter), clock = str(a.clock);
    if (/half/i.test(clock) || /half/i.test(q) && !/^\d+$/.test(q)) return 'Halftime';
    if (sport === 'baseball' || sport === 'softball') return clock || (q ? 'Inning ' + q : '');
    var unit = sport === 'hockey' ? 'period' : sport === 'soccer' ? 'half' : sport === 'volleyball' || sport === 'tennis' ? 'set'
      : sport === 'basketball' && /ncaam|ncaaw/i.test(str(a.league)) ? 'half' : 'quarter';
    var label = /^\d+$/.test(q) ? ordinal(+q) + ' ' + unit : q;
    return label + (label && clock ? ' · ' : '') + clock;
  }

  function normColor(c) {
    var s = str(c);
    if (/^[0-9a-f]{6}$/i.test(s)) s = '#' + s;
    return /^#[0-9a-f]{6}$/i.test(s) ? s : null;
  }
  function firstColor(list) {
    if (!list || typeof list === 'string') list = list ? [list] : [];
    for (var i = 0; i < list.length; i++) { var c = normColor(list[i]); if (c) return c; }
    return null;
  }
  function textOn(hex) {
    var v = parseInt(hex.slice(1), 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255;
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#14171c' : '#ffffff';
  }

  function dayIndex(p) { return Math.round(Date.UTC(p.y, p.mo, p.d) / 86400000); }
  // "Today 1:30 PM", "Tomorrow 7:00 PM", "Sat 1:30 PM", "Dec 20 1:30 PM", in the screen's time zone.
  function whenLabel(iso, stage) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return { text: '', ms: null };
    var off = stage.tzOffsetMin || 0, g = CVRender.localParts(ms, off), n = CVRender.localParts(stage.now(), off);
    var diff = dayIndex(g) - dayIndex(n);
    var day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff > 1 && diff < 7 ? U.DAYS[g.wd].slice(0, 3) : U.MONTHS[g.mo].slice(0, 3) + ' ' + g.d;
    var h = g.h % 12 === 0 ? 12 : g.h % 12;
    return { text: day + ' ' + h + ':' + U.pad(g.mi) + (g.h < 12 ? ' AM' : ' PM'), ms: ms };
  }

  // One team, as plain data (no DOM). kind: pre, live, post, bye, notfound, gone.
  function model(row, s, stage) {
    var a = (s && s.attributes) || {}, st = s ? str(s.state) : '';
    var m = { kind: 'gone', name: str(row.name) || str(a.team_name) || str(a.friendly_name) || 'Team', abbr: str(a.team_abbr) };
    if (!s || GONE[st] || GONE[st.toLowerCase()]) return m;
    var rank = num(a.team_rank);
    m.color = firstColor(a.team_colors);
    m.oppAbbr = str(a.opponent_abbr); m.oppName = str(a.opponent_name) || m.oppAbbr; m.oppColor = firstColor(a.opponent_colors);
    m.league = str(a.league);
    m.rank = rank && rank > 0 && rank < 100 ? rank : null;
    m.record = str(a.team_record);
    m.vs = str(a.team_homeaway) === 'away' ? 'at' : 'vs';
    if (st === 'BYE') { m.kind = 'bye'; return m; }
    if (st !== 'PRE' && st !== 'IN' && st !== 'POST') { m.kind = 'notfound'; return m; }
    var when = whenLabel(a.date, stage);
    m.when = when.text; m.ms = when.ms; m.tv = str(a.tv_network);
    if (st === 'PRE') { m.kind = 'pre'; return m; }
    var ts = num(a.team_score), os = num(a.opponent_score);
    m.score = ts === null ? '–' : String(ts); m.oppScore = os === null ? '–' : String(os);
    if (st === 'IN') {
      m.kind = 'live'; m.period = periodText(a);
      m.down = str(a.down_distance_text); m.last = str(a.last_play);
      return m;
    }
    m.kind = 'post';
    m.outcome = a.team_winner === true ? 'won' : a.opponent_winner === true ? 'lost'
      : ts !== null && os !== null ? (ts > os ? 'won' : ts < os ? 'lost' : 'tied') : '';
    return m;
  }

  // The most interesting team: live first, then the soonest game, then the latest result.
  function spotlightIndex(models, now) {
    var best = -1, bestKey = 1e18, i, k, m;
    for (i = 0; i < models.length; i++) {
      m = models[i];
      if (m.kind === 'live') return i;
      if (m.kind === 'pre') k = 1e12 + (m.ms === null ? 1e11 : Math.max(0, m.ms - now));
      else if (m.kind === 'post') k = 2e12 + (m.ms === null ? 1e11 : Math.max(0, now - m.ms));
      else k = 3e12 + i;
      if (k < bestKey) { bestKey = k; best = i; }
    }
    return best;
  }

  function badge(parent, abbr, color, big) {
    var b = el('div', 'sp-badge' + (big ? ' sp-badge-big' : '') + (abbr && abbr.length > 3 ? ' sp-badge-long' : ''), parent);
    var c = color || '#5b6573';
    b.style.background = c; b.style.color = textOn(c);
    el('span', 'sp-badge-t', b).textContent = abbr || '?';
    return b;
  }
  function scoreBlock(parent, text, label, cls) {
    var b = el('div', 'sp-sc ' + (cls || ''), parent);
    el('div', 'sp-num', b).textContent = text;
    el('div', 'sp-lab', b).textContent = label || '';
    return b;
  }
  function titleOf(m) { return (m.rank ? '#' + m.rank + ' ' : '') + m.name; }
  function greyLine(m) {
    return m.kind === 'bye' ? 'No game this week' : m.kind === 'notfound' ? "Can't find this team" : "Can't hear Home Assistant";
  }
  function nextLine(m) {
    var oppo = m.oppName ? m.vs + ' ' + m.oppName : '';
    var bits = [oppo, m.when, m.tv].filter(function (x) { return x; });
    return bits.length ? 'Next: ' + bits.join(' · ') : 'Game coming up';
  }
  function liveMark(parent) {
    var l = el('span', 'sp-live', parent);
    el('i', 'sp-dot', l);
    el('span', 'sp-live-t', l).textContent = 'LIVE';
    return l;
  }
  function outcomeWord(m) { return m.outcome === 'won' ? 'Won' : m.outcome === 'lost' ? 'Lost' : m.outcome === 'tied' ? 'Tied' : ''; }

  function drawRow(list, m) {
    var grey = m.kind === 'gone' || m.kind === 'bye' || m.kind === 'notfound';
    var row = el('div', 'sp-row sp-k-' + m.kind, list);
    badge(row, m.abbr || m.name.slice(0, 3).toUpperCase(), grey ? null : m.color, false);
    var main = el('div', 'sp-main', row);
    var top = el('div', 'sp-name', main);
    el('span', 'sp-name-t', top).textContent = titleOf(m);
    if (m.record && !grey) el('span', 'sp-rec', top).textContent = m.record;
    var sub = el('div', 'sp-sub', main);
    if (grey) sub.textContent = greyLine(m);
    else if (m.kind === 'pre') sub.textContent = nextLine(m);
    else if (m.kind === 'live') {
      liveMark(sub);
      el('span', 'sp-per', sub).textContent = [m.period, m.down].filter(function (x) { return x; }).join(' · ');
    } else {
      el('span', 'sp-final', sub).textContent = 'Final' + (outcomeWord(m) ? ' · ' + outcomeWord(m) : '');
    }
    if (m.kind === 'live' && m.last) el('div', 'sp-last', main).textContent = m.last;
    if (m.kind === 'live' || m.kind === 'post') {
      var sc = el('div', 'sp-scores', row);
      var cls = m.kind === 'post' ? (m.outcome === 'won' ? ' sp-win' : m.outcome === 'lost' ? ' sp-lose' : '') : '';
      scoreBlock(sc, m.score, m.abbr, m.kind === 'post' && m.outcome === 'lost' ? 'sp-dim' : cls ? 'sp-bright' : '');
      el('div', 'sp-dash', sc).textContent = '–';
      scoreBlock(sc, m.oppScore, m.oppAbbr, m.kind === 'post' && m.outcome === 'won' ? 'sp-dim' : cls ? 'sp-bright' : '');
    }
  }

  function drawSpot(root, m) {
    var grey = m.kind === 'gone' || m.kind === 'bye' || m.kind === 'notfound';
    var card = el('div', 'sp-spot sp-k-' + m.kind, root);
    var head = el('div', 'sp-spot-head', card);
    if (m.kind === 'live') liveMark(head);
    else if (m.kind === 'post') el('span', 'sp-final', head).textContent = 'Final';
    else if (m.kind === 'pre') el('span', 'sp-final', head).textContent = 'Next game';
    if (m.league && !grey) el('span', 'sp-league', head).textContent = m.league;
    var face = el('div', 'sp-face', card);
    var left = el('div', 'sp-side', face);
    badge(left, m.abbr || m.name.slice(0, 3).toUpperCase(), grey ? null : m.color, true);
    el('div', 'sp-side-name', left).textContent = titleOf(m);
    if (m.record && !grey) el('div', 'sp-side-rec', left).textContent = m.record;
    if (m.kind === 'live' || m.kind === 'post') {
      var won = m.outcome === 'won', lost = m.outcome === 'lost';
      var mid = el('div', 'sp-mid', face);
      el('div', 'sp-bignum' + (lost ? ' sp-dim' : ''), mid).textContent = m.score;
      el('div', 'sp-dash', mid).textContent = '–';
      el('div', 'sp-bignum' + (won ? ' sp-dim' : ''), mid).textContent = m.oppScore;
      var right = el('div', 'sp-side', face);
      badge(right, m.oppAbbr, m.oppColor, true);
      el('div', 'sp-side-name', right).textContent = m.oppName;
    } else if (m.kind === 'pre') {
      el('div', 'sp-vs', el('div', 'sp-mid', face)).textContent = m.vs;
      var r2 = el('div', 'sp-side', face);
      badge(r2, m.oppAbbr, m.oppColor, true);
      el('div', 'sp-side-name', r2).textContent = m.oppName;
    }
    var foot = el('div', 'sp-spot-foot', card);
    if (grey) foot.textContent = greyLine(m);
    else if (m.kind === 'pre') foot.textContent = [m.when, m.tv].filter(function (x) { return x; }).join(' · ');
    else if (m.kind === 'live') foot.textContent = [m.period, m.down].filter(function (x) { return x; }).join(' · ');
    else foot.textContent = outcomeWord(m);
    if (m.kind === 'live' && m.last) el('div', 'sp-last', card).textContent = m.last;
  }

  function sportsWidget(box, stage) {
    var props = {}, sig = null;
    var root = el('div', 'sp-root', box);
    function render() {
      var rows = (props.teams || []).filter(function (r) { return r && r.entity; });
      var models = rows.map(function (r) { return model(r, U.stateOf(stage, r.entity), stage); });
      var spot = props.layout === 'spotlight';
      var s = JSON.stringify([models, spot, props.size, stage.height, stage.editing]);
      if (s === sig) return;
      sig = s;
      box.style.fontSize = (props.size || 1.6) * (spot ? 2.6 : 1.8) * stage.height / 100 + 'px';
      clear(root);
      root.className = 'sp-root ' + (spot ? 'sp-spotlight' : 'sp-list');
      if (!models.length) {
        el('div', 'sp-empty', root).textContent = 'Add a team in Studio';
        return;
      }
      if (spot) drawSpot(root, models[spotlightIndex(models, stage.now())]);
      else for (var i = 0; i < models.length; i++) drawRow(root, models[i]);
    }
    return {
      update: function (p) { props = p || {}; sig = null; render(); },
      states: render,
      tick: render,
      resize: function () { sig = null; render(); }
    };
  }
  CVRender.register('sports', sportsWidget);
  // For tests: the per-team model without a DOM.
  CVRender.sportsModel = model;
  CVRender.sportsSpotlight = spotlightIndex;
})();
