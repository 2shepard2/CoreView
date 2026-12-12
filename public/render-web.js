/* Web page: a website a grown-up picked in Studio, shown and usable by touch.
 *
 *   no address           -> "Pick a website for this widget in Studio" (grey, still)
 *   loading              -> "Loading example.com…" until the site has loaded
 *   never loads (45 s)   -> "Can't reach example.com" (the site stays hidden)
 *   loaded               -> the site, at the chosen zoom, with an optional back button
 *   in Studio            -> a plain card naming the site (editor, thumbnails, preview)
 *
 * Kept loaded: a site is slow to start (a calendar app takes seconds), so when
 * its view is left the site is hidden, not thrown away, and coming back is
 * instant. It lives in a layer under the widgets (moving a frame in the page
 * would reload it); the widget's own box stays see-through, and holds only the
 * back button. At most KEEP hidden sites are kept; the oldest goes first, and
 * one nobody has opened for RELEASE_HOURS is let go (no memory held overnight
 * for nothing; it loads again next time).
 *
 * A touch inside the site never reaches this page, so the screen's "if nobody
 * touches it" timer would pull people out mid-scroll. When the site takes the
 * focus (someone touched it) we count that as a touch and keep counting for
 * keepMinutes; then we take the focus back, and the next touch starts again.
 *
 * Sites that forbid being shown inside another page stay blank: the browser
 * gives this page no way to tell, so the Studio description says so.
 * ES5 only (tests/es5.test.js).
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear;
  var KEEP = 2, RELEASE_HOURS = 6;
  var kept = [];   // { key, layer, frame, note, shown, hiddenAt, loadedAt, usedAt, giveUp, url }

  function hostOf(url) {
    var m = /^https?:\/\/([^\/?#:]+)/i.exec(url || '');
    return m ? m[1].replace(/^www\./i, '') : '';
  }
  function now() { return new Date().getTime(); }
  function say(site, text) { site.note.textContent = text; site.note.style.display = text ? '' : 'none'; }

  function load(site) {
    if (site.giveUp) clearTimeout(site.giveUp);
    site.frame.style.visibility = 'hidden';
    say(site, 'Loading ' + hostOf(site.url) + '…');
    site.frame.src = site.url;
    site.loadedAt = now();
    site.giveUp = setTimeout(function () { say(site, 'Can’t reach ' + hostOf(site.url)); }, 45000);
  }

  function drop(site) {
    if (site.giveUp) clearTimeout(site.giveUp);
    if (site.layer.parentNode) site.layer.parentNode.removeChild(site.layer);
    for (var i = 0; i < kept.length; i++) if (kept[i] === site) { kept.splice(i, 1); return; }
  }

  // The site for this address and zoom: a hidden kept one, or a new one.
  function siteFor(stageEl, url, zoom) {
    var key = url + '|' + zoom, i, site = null;
    for (i = 0; i < kept.length; i++) if (kept[i].key === key && !kept[i].shown && kept[i].layer.parentNode === stageEl) { site = kept[i]; break; }
    if (!site) {
      site = { key: key, url: url, shown: false, hiddenAt: 0, loadedAt: 0, usedAt: 0, giveUp: null };
      site.layer = el('div', 'wp-layer');
      site.note = el('div', 'wp-note', site.layer);
      site.frame = document.createElement('iframe');
      site.frame.className = 'wp-frame';
      // No popups or taking over the whole screen: a kiosk has no way back from either.
      site.frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-presentation');
      site.frame.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture');
      site.frame.setAttribute('allowfullscreen', '');
      site.frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      var z = zoom / 100;
      site.frame.style.width = 100 / z + '%';
      site.frame.style.height = 100 / z + '%';
      site.frame.style.webkitTransform = 'scale(' + z + ')';
      site.frame.style.transform = 'scale(' + z + ')';
      site.frame.onload = function () {
        if (site.giveUp) { clearTimeout(site.giveUp); site.giveUp = null; }
        say(site, '');
        site.frame.style.visibility = '';
      };
      site.layer.appendChild(site.frame);
      // Under every widget, so moving widget boxes never moves (and reloads) the frame.
      stageEl.insertBefore(site.layer, stageEl.firstChild);
      kept.push(site);
      load(site);
    }
    site.shown = true;
    site.layer.style.display = '';
    // Too many hidden sites: let the oldest go.
    var hidden = [];
    for (i = 0; i < kept.length; i++) if (!kept[i].shown) hidden.push(kept[i]);
    hidden.sort(function (a, b) { return a.hiddenAt - b.hiddenAt; });
    while (hidden.length > KEEP) drop(hidden.shift());
    return site;
  }

  setInterval(function () {
    var old = now() - RELEASE_HOURS * 3600000;
    for (var i = kept.length - 1; i >= 0; i--) if (!kept[i].shown && kept[i].hiddenAt < old) drop(kept[i]);
  }, 600000);

  function webWidget(box, stage) {
    var props = {}, url = '', site = null, note = null, sig = null;
    var root = el('div', 'wp-root', box);

    function focused() { return !!site && document.activeElement === site.frame; }
    function hide() {
      if (!site) return;
      if (focused()) { site.frame.blur(); window.focus(); }
      site.shown = false;
      site.hiddenAt = now();
      site.layer.style.display = 'none';
      site = null;
    }
    // The layer sits where the widget's box is.
    function follow() {
      if (!site) return;
      var b = box.style, l = site.layer.style;
      if (l.left !== b.left) l.left = b.left;
      if (l.top !== b.top) l.top = b.top;
      if (l.width !== b.width) l.width = b.width;
      if (l.height !== b.height) l.height = b.height;
    }

    function build() {
      clear(root);
      hide();
      box.className = box.className.replace(/ wp-live/g, '');
      box.style.fontSize = (props.size || 2.08) * stage.height / 100 + 'px';
      if (!url || stage.editing || !stage.liveSites) {
        note = el('div', url ? 'wp-note wp-card' : 'wp-note wp-empty', root);
        note.textContent = url ? 'Web page: ' + hostOf(url) : 'Pick a website for this widget in Studio';
        return;
      }
      box.className += ' wp-live';
      site = siteFor(box.parentNode, url, Math.max(50, Math.min(200, props.zoom || 100)));
      site.layer.style.fontSize = box.style.fontSize;
      follow();
      if (props.backView) {
        var back = el('button', 'wp-back wp-' + (props.backCorner || 'bl'), root);
        back.textContent = props.backLabel || '‹ Home';
        back.onclick = function (e) { e.stopPropagation(); stage.goView(props.backView); };
      }
    }

    // Someone touched the site: the window loses the focus to the frame.
    function onBlur() {
      setTimeout(function () {
        if (focused()) { site.usedAt = now(); if (stage.poke) stage.poke(); }
      }, 0);
    }
    window.addEventListener('blur', onBlur, false);

    var timer = setInterval(function () {
      if (!site) return;
      follow();
      var t = now(), keep = (props.keepMinutes || 5) * 60000;
      if (focused()) {
        if (t - site.usedAt < keep) { if (stage.poke) stage.poke(); }
        else { site.frame.blur(); window.focus(); }
        return;
      }
      var every = (props.reloadMinutes || 0) * 60000;
      if (every && t - site.loadedAt >= every && t - site.usedAt >= keep) load(site);
    }, 1000);

    // A new widget's box joins the page just after its first update: wait for it.
    var waiting = null;
    function sync() {
      if (!box.parentNode && url && stage.liveSites && !stage.editing) {
        if (!waiting) waiting = setTimeout(function () { waiting = null; if (box.parentNode) sync(); }, 0);
        return;
      }
      var s = JSON.stringify([url, props.zoom, props.backView, props.backLabel, props.backCorner, props.size]);
      if (s !== sig) { sig = s; build(); } else follow();
    }

    box.onclick = function (e) { if (!stage.editing) e.stopPropagation(); };

    return {
      update: function (p) {
        props = p || {};
        url = props.url || '';
        sync();
      },
      destroy: function () {
        clearInterval(timer);
        if (waiting) clearTimeout(waiting);
        window.removeEventListener('blur', onBlur, false);
        hide();
      }
    };
  }
  CVRender.register('webpage', webWidget);
})();
