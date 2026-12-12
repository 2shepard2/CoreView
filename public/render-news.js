/* Headlines: news from the RSS/Atom feeds the household picked.
 *
 *   headline            -> bold text, newest first, two lines at most
 *   under it            -> "Source · 2 h ago" in small grey (no date: just the source)
 *   list layout         -> as many headlines as fit, up to "How many"
 *   one-at-a-time       -> one big headline, a new one every N seconds, small dots
 *   a feed not answering-> its headlines are left out, "1 source not answering" in grey
 *   no source answers   -> "Can't reach the news sources", grey, nothing else
 *   answers, but nothing new -> "No recent headlines"
 *
 * Data: stage.data.news from lib/news.js ({ feeds: { url: { ok, at, title, items } } }),
 * plus the feeds of any ticked topics (stage.data.topics, lib/topics.js).
 * Headlines are text only: a wall screen can't open links. ES5 only.
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear;
  var MAX_AGE_OK = 40 * 60000;   // a feed that answered longer ago than this isn't answering any more
  var GRACE = 20000;             // after the screen starts, give the first fetch this long

  function ago(ms) {
    var m = Math.floor(ms / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.floor(m / 60) + ' h ago';
    return Math.floor(m / 1440) + ' d ago';
  }
  function host(url) { var m = /^https?:\/\/([^\/?#:]+)/i.exec(url || ''); return m ? m[1].replace(/^www\./, '') : ''; }
  function key(t) { return t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/^ | $/g, ''); }

  function newsWidget(box, stage) {
    var props = {}, sig = null, born = stage.now(), lastIdx = -1;

    // Everything the picture depends on, as plain data.
    function read() {
      var rows = (props.feeds || []).slice(), d = stage.data.news, now = stage.now(), topics = stage.data.topics || {};
      for (var t = 0; t < (props.topics || []).length; t++) {
        var tp = topics[props.topics[t].topic];
        for (var u = 0; tp && u < tp.feeds.length; u++) rows.push({ url: tp.feeds[u], label: '' });
      }
      var out = { mode: 'items', rows: [], bad: 0, idx: 0, n: 0 };
      if (!rows.length) { out.mode = 'setup'; return out; }
      if (!d || !d.feeds) { out.mode = now - born < GRACE ? 'wait' : 'down'; return out; }
      var maxAge = (props.maxAgeHours || 48) * 3600000, all = [], seen = {}, answered = 0, i, j, f, r, it;
      var done = {};
      for (i = 0; i < rows.length; i++) {
        r = rows[i];
        if (done[r.url]) continue;
        done[r.url] = true;
        f = d.feeds[r.url];
        if (!f || !f.ok || !f.at || now - f.at > MAX_AGE_OK) { out.bad++; continue; }
        answered++;
        for (j = 0; j < f.items.length; j++) {
          it = f.items[j];
          if (it.at && now - it.at > maxAge) continue;
          all.push({ head: it.title, at: it.at || 0, src: r.label || f.title || host(r.url) });
        }
      }
      if (!answered) { out.mode = 'down'; return out; }
      // Newest first; headlines with no date go last.
      all.sort(function (a, b) { return b.at - a.at; });
      var list = [];
      for (i = 0; i < all.length; i++) {
        var k = key(all[i].head);
        if (seen[k]) continue;
        seen[k] = true;
        list.push(all[i]);
      }
      list = list.slice(0, props.count || 5);
      if (!list.length) { out.mode = 'empty'; return out; }
      for (i = 0; i < list.length; i++) {
        var when = list[i].at ? ago(Math.max(0, now - list[i].at)) : '';
        out.rows.push({ head: list[i].head, meta: [list[i].src, when].filter(Boolean).join(' · ') });
      }
      out.n = out.rows.length;
      if (props.layout === 'ticker') {
        var per = Math.max(4, props.seconds || 12) * 1000;
        out.idx = Math.floor(now / per) % out.n;
      }
      return out;
    }

    function note(parent, cls, words) { var e = el('div', cls, parent); e.textContent = words; return e; }

    function render() {
      var d = read(), s = JSON.stringify([d, props, box.clientWidth, box.clientHeight]); // size too: rows are trimmed to fit
      if (s === sig) return;
      sig = s;
      clear(box);
      U.styleBox(box, props, stage);
      box.style.fontSize = (props.size || 2.4) * stage.height / 100 + 'px';
      box.className = 'cv-widget nw-box' + (props.outline ? ' cv-outline' : '');
      if (props.title) note(box, 'nw-title cv-acc', props.title);
      if (d.mode === 'setup') { if (stage.editing) note(box, 'nw-msg', 'Add news feeds or topics in the widget settings'); return; }
      if (d.mode === 'wait') { note(box, 'nw-msg', 'Getting the news…'); return; }
      if (d.mode === 'down') { note(box, 'nw-msg nw-grey', "Can't reach the news sources"); return; }
      if (d.mode === 'empty') {
        note(box, 'nw-msg', 'No recent headlines');
        if (d.bad) note(box, 'nw-note', d.bad + (d.bad === 1 ? ' source' : ' sources') + ' not answering');
        return;
      }
      var list = el('div', 'nw-list', box), i, row, r;
      if (props.layout === 'ticker') {
        r = d.rows[d.idx];
        row = el('div', 'nw-one' + (d.idx !== lastIdx && lastIdx !== -1 ? ' nw-fade' : ''), list);
        note(row, 'nw-big', r.head);
        note(row, 'nw-meta', r.meta);
        lastIdx = d.idx;
        if (d.n > 1) {
          var dots = el('div', 'nw-dots', box);
          for (i = 0; i < d.n && i < 12; i++) el('span', 'nw-dot' + (i === d.idx ? ' nw-dot-on' : ''), dots);
        }
      } else {
        for (i = 0; i < d.rows.length; i++) {
          row = el('div', 'nw-row', list);
          note(row, 'nw-head', d.rows[i].head);
          note(row, 'nw-meta', d.rows[i].meta);
        }
        // Show only the headlines that fit whole; never a cut-off one.
        while (list.children.length > 1 && list.clientHeight > 0 && list.lastChild.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom) list.removeChild(list.lastChild);
      }
      if (d.bad) note(box, 'nw-note', d.bad + (d.bad === 1 ? ' source' : ' sources') + ' not answering');
    }
    return {
      update: function (p) { props = p || {}; sig = null; lastIdx = -1; render(); },
      data: render,
      tick: render
    };
  }
  CVRender.register('news', newsWidget);
})();
