/* "Music player": the household's music library, played out of this screen's
 * own speaker, with a way to ask for new songs.
 *
 *   now playing        -> cover, big title, artist, a progress line, and
 *                         previous / play-pause / next, volume - and +
 *   the library        -> "New" albums and playlists to tap (an album or
 *                         playlist becomes the queue), and a search box
 *   ask for a song     -> second tab: search the song finder, one big
 *                         "Get it" button, then a status chip per request:
 *                         Looking / Downloading / Ready (tap to play) /
 *                         Didn't work
 *   song arrives       -> a toast "Your song is ready" with a Play button
 *   library silent     -> grey card "Can't reach the music library"
 *
 * Data: /api/music/* on the display server (lib/music.js); audio and covers
 * come through Studio, so the screen never holds a password.
 * ES5 only, like render.js; tests/es5.test.js applies. Sizes in em.
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear;

  var ICONS = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
    prev: 'M6 6h2v12H6zM9.5 12l8.5 6V6z',
    next: 'M16 6h2v12h-2zM6 18l8.5-6L6 6z',
    quieter: 'M3 9v6h4l5 5V4L7 9zM15 11h6v2h-6z',
    louder: 'M3 9v6h4l5 5V4L7 9zM17 8h2v3h3v2h-3v3h-2v-3h-3v-2h3z',
    search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    note: 'M12 3v10.6A4 4 0 1 0 14 17V7h4V3z'
  };
  function icon(parent, name, cls) {
    var s = el('span', 'mu-ic' + (cls ? ' ' + cls : ''), parent);
    s.innerHTML = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="' + ICONS[name] + '"/></svg>';
    return s;
  }
  function text(parent, tag, cls, value) { var e = el(tag, cls, parent); e.textContent = value || ''; return e; }
  function mmss(s) {
    if (!s || !isFinite(s) || s < 0) return '0:00';
    s = Math.floor(s);
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }
  var STATUS = { searching: 'Looking for it', waiting: 'Waiting in line', downloading: 'Downloading', adding: 'Adding to your music', ready: 'Ready', failed: "Didn't work" };

  function musicWidget(box, stage) {
    var props = {}, propSig = '', built = null, tab = 'play', typed = { play: null, ask: null };
    var audio = null, queue = [], qi = -1, playing = false, failedAt = 0;
    var home = null, homeErr = '', homeAt = 0, results = null, resultsFor = '', found = null, foundFor = '', busy = '';
    var known = {}, toastSong = null, toastUntil = 0, pollTimer = null;

    function tap(node, fn) {
      node.onclick = function (e) { if (stage.editing) return; if (e && e.stopPropagation) e.stopPropagation(); fn(e); };
    }
    function api(method, path, body, cb) {
      if (stage.editing || !stage.api) { cb(new Error('editing'), {}); return; }
      stage.api(method, path, body, cb);
    }
    function coverUrl(id) { return id ? 'api/music/cover/' + encodeURIComponent(id) : ''; }
    function coverImg(parent, id) { var d = el('div', 'mu-img', parent); d.style.backgroundImage = 'url("' + coverUrl(id) + '")'; }
    function artImg(parent, url) { var d = el('div', 'mu-img', parent); d.style.backgroundImage = 'url("api/music/art?u=' + encodeURIComponent(url) + '")'; }

    // ---------- audio ----------
    function ensureAudio() {
      if (audio) return audio;
      audio = document.createElement('audio');
      audio.preload = 'auto';
      audio.volume = Math.max(0.05, Math.min(1, (props.volume || 60) / 100));
      audio.addEventListener('playing', function () { playing = true; failedAt = 0; drawNow(); });
      audio.addEventListener('pause', function () { playing = false; drawNow(); });
      audio.addEventListener('ended', function () { if (qi < queue.length - 1) playAt(qi + 1); else { playing = false; drawNow(); } });
      audio.addEventListener('timeupdate', drawProgress);
      audio.addEventListener('error', function () {
        playing = false; failedAt = stage.now(); drawNow();
        // Skip a song that won't play, once, after a moment.
        var at = qi;
        setTimeout(function () { if (qi === at && qi < queue.length - 1) playAt(qi + 1); }, 3000);
      });
      box.appendChild(audio);
      return audio;
    }
    function playAt(i) {
      if (i < 0 || i >= queue.length) return;
      qi = i; failedAt = 0;
      var a = ensureAudio();
      a.src = 'api/music/stream/' + encodeURIComponent(queue[i].id);
      var p = a.play();
      if (p && p['catch']) p['catch'](function () { playing = false; drawNow(); });
      drawNow();
    }
    function playList(songs, start) { queue = songs.slice(0, 200); playAt(start || 0); }
    function toggle() {
      if (!queue.length) { if (home && home.newest && home.newest.length) openAlbum(home.newest[0].id, true); return; }
      var a = ensureAudio();
      if (a.paused) { if (!a.src) playAt(qi < 0 ? 0 : qi); else { var p = a.play(); if (p && p['catch']) p['catch'](function () {}); } } else a.pause();
    }
    function step(d) {
      if (!queue.length) return;
      if (d < 0 && audio && audio.currentTime > 4) { audio.currentTime = 0; return; }
      playAt(Math.max(0, Math.min(queue.length - 1, qi + d)));
    }
    function volume(d) {
      var a = ensureAudio();
      a.volume = Math.max(0.05, Math.min(1, Math.round((a.volume + d) * 20) / 20));
      drawNow();
    }

    // ---------- data ----------
    function loadHome() {
      api('GET', 'api/music/home', null, function (err, d) {
        homeAt = stage.now();
        if (err) { homeErr = (d && d.error) || "Can't reach the music library"; drawAll(); return; }
        homeErr = '';
        var before = home;
        home = d;
        for (var i = 0; i < (d.requests || []).length; i++) {
          var r = d.requests[i];
          // A request that just landed: tell whoever asked.
          if (before && known[r.id] && known[r.id] !== 'ready' && r.status === 'ready' && r.songId) {
            toastSong = { id: r.songId, title: r.title, artist: r.artist, cover: r.cover };
            toastUntil = stage.now() + 120000;
          }
          known[r.id] = r.status;
        }
        drawAll();
        schedulePoll();
      });
    }
    function pendingCount() {
      var n = 0, rs = (home && home.requests) || [];
      for (var i = 0; i < rs.length; i++) if (rs[i].status === 'searching' || rs[i].status === 'waiting' || rs[i].status === 'downloading' || rs[i].status === 'adding') n++;
      return n;
    }
    function schedulePoll() {
      if (pollTimer) clearTimeout(pollTimer);
      // Quick while a song is on its way; otherwise refresh the lists now and then.
      pollTimer = setTimeout(loadHome, pendingCount() ? 15000 : 600000);
    }
    function openAlbum(id, autoplay) {
      busy = 'Loading…'; drawList();
      api('GET', 'api/music/album/' + encodeURIComponent(id), null, function (err, d) {
        busy = '';
        if (err) { busy = "Couldn't open that album"; drawList(); return; }
        results = { title: d.name + (d.artist ? ' · ' + d.artist : ''), songs: d.songs || [], albums: [] };
        resultsFor = '';
        if (autoplay && results.songs.length) playList(results.songs, 0);
        drawAll();
      });
    }
    function openPlaylist(id) {
      busy = 'Loading…'; drawList();
      api('GET', 'api/music/playlist/' + encodeURIComponent(id), null, function (err, d) {
        busy = '';
        if (err) { busy = "Couldn't open that playlist"; drawList(); return; }
        results = { title: d.name, songs: d.songs || [], albums: [] };
        resultsFor = '';
        drawAll();
      });
    }
    function search(q) {
      q = String(q || '').replace(/^\s+|\s+$/g, '');
      if (!q) { results = null; drawList(); return; }
      busy = 'Searching…'; drawList();
      api('GET', 'api/music/search?q=' + encodeURIComponent(q), null, function (err, d) {
        busy = '';
        if (err) { busy = "Search didn't work"; drawList(); return; }
        results = { title: 'Songs for “' + q + '”', songs: d.songs || [], albums: d.albums || [] };
        resultsFor = q;
        drawList();
      });
    }
    function find(q) {
      q = String(q || '').replace(/^\s+|\s+$/g, '');
      if (!q) return;
      busy = 'Looking…'; found = null; drawAsk();
      api('GET', 'api/music/find?q=' + encodeURIComponent(q), null, function (err, d) {
        busy = '';
        if (err) { busy = (d && d.error) || "Couldn't look that up"; drawAsk(); return; }
        found = d.tracks || [];
        foundFor = q;
        drawAsk();
      });
    }
    function ask(t, btn) {
      btn.disabled = true; btn.textContent = 'Asking…';
      api('POST', 'api/music/request', { key: t.key }, function (err, d) {
        if (err) { btn.disabled = false; btn.textContent = 'Try again'; return; }
        var r = d.request;
        if (r) {
          known[r.id] = r.status;
          if (!home) home = { requests: [] };
          var rs = [r];
          for (var i = 0; i < (home.requests || []).length; i++) if (home.requests[i].id !== r.id) rs.push(home.requests[i]);
          home.requests = rs.slice(0, 8);
        }
        btn.textContent = r && r.status === 'ready' ? 'Already here' : 'Asked!';
        drawRequests();
        schedulePoll();
      });
    }

    // ---------- drawing ----------
    function build() {
      clear(box);
      var root = el('div', 'mu-root', box);
      root.style.borderTopColor = props.accent || '#8e6bff';
      var head = el('div', 'mu-head', root);
      text(head, 'div', 'mu-title', props.title || 'Music');
      var tabs = el('div', 'mu-tabs', head);
      var tPlay = text(tabs, 'button', 'mu-tab', 'Play');
      var tAsk = text(tabs, 'button', 'mu-tab', 'Ask for a song');
      tap(tPlay, function () { tab = 'play'; drawAll(); });
      tap(tAsk, function () { tab = 'ask'; drawAll(); });

      var play = el('div', 'mu-pane', root);
      var now = el('div', 'mu-now', play);
      var art = el('div', 'mu-art', now);
      var info = el('div', 'mu-info', now);
      var title = text(info, 'div', 'mu-song', '');
      var artist = text(info, 'div', 'mu-artist', '');
      var bar = el('div', 'mu-bar', info), fill = el('div', 'mu-fill', bar);
      fill.style.background = props.accent || '#8e6bff';
      var times = el('div', 'mu-times', info), tCur = text(times, 'span', '', '0:00'), tLen = text(times, 'span', '', '');
      var ctl = el('div', 'mu-ctl', now);
      var bPrev = el('button', 'mu-btn', ctl); icon(bPrev, 'prev');
      var bPlay = el('button', 'mu-btn mu-big', ctl);
      bPlay.style.background = props.accent || '#8e6bff';
      var bNext = el('button', 'mu-btn', ctl); icon(bNext, 'next');
      var vol = el('div', 'mu-vol', ctl);
      var bDown = el('button', 'mu-btn mu-small', vol); icon(bDown, 'quieter');
      var vText = text(vol, 'span', 'mu-voltext', '');
      var bUp = el('button', 'mu-btn mu-small', vol); icon(bUp, 'louder');
      tap(bPrev, function () { step(-1); });
      tap(bPlay, toggle);
      tap(bNext, function () { step(1); });
      tap(bDown, function () { volume(-0.1); });
      tap(bUp, function () { volume(0.1); });

      var sRow = el('form', 'mu-searchrow', play);
      icon(sRow, 'search', 'mu-sic');
      var sIn = el('input', 'mu-input', sRow);
      sIn.type = 'search'; sIn.placeholder = 'Search your music'; sIn.value = typed.play !== null ? typed.play : resultsFor;
      sIn.oninput = function () { typed.play = sIn.value; };
      var sGo = text(sRow, 'button', 'mu-go', 'Search');
      sRow.onsubmit = function (e) { e.preventDefault(); if (sIn.blur) sIn.blur(); search(sIn.value); return false; };
      sGo.type = 'submit';
      sIn.onclick = sGo.onclick = function (e) { e.stopPropagation(); };
      var list = el('div', 'mu-list', play);

      var askPane = el('div', 'mu-pane', root);
      var aRow = el('form', 'mu-searchrow', askPane);
      icon(aRow, 'search', 'mu-sic');
      var aIn = el('input', 'mu-input', aRow);
      aIn.type = 'search'; aIn.placeholder = 'Song or artist you want'; aIn.value = typed.ask !== null ? typed.ask : foundFor;
      aIn.oninput = function () { typed.ask = aIn.value; };
      var aGo = text(aRow, 'button', 'mu-go', 'Look');
      aRow.onsubmit = function (e) { e.preventDefault(); if (aIn.blur) aIn.blur(); find(aIn.value); return false; };
      aGo.type = 'submit';
      aIn.onclick = aGo.onclick = function (e) { e.stopPropagation(); };
      var reqs = el('div', 'mu-reqs', askPane);
      var aList = el('div', 'mu-list', askPane);

      var toast = el('div', 'mu-toast', root);
      var offline = el('div', 'mu-offline', root);

      built = { root: root, tPlay: tPlay, tAsk: tAsk, play: play, ask: askPane, art: art, title: title, artist: artist, fill: fill,
        tCur: tCur, tLen: tLen, bPlay: bPlay, vText: vText, list: list, aList: aList, reqs: reqs, toast: toast, offline: offline };
    }

    function drawProgress() {
      if (!built) return;
      var a = audio, cur = a ? a.currentTime : 0, s = queue[qi], len = (a && isFinite(a.duration) && a.duration) || (s && s.secs) || 0;
      built.fill.style.width = len ? Math.min(100, cur / len * 100) + '%' : '0%';
      built.tCur.textContent = mmss(cur);
      built.tLen.textContent = len ? mmss(len) : '';
    }
    function drawNow() {
      if (!built) return;
      var s = queue[qi];
      clear(built.art);
      if (s && s.cover) coverImg(built.art, s.cover); else icon(built.art, 'note', 'mu-noart');
      built.title.textContent = s ? s.title : stage.editing ? 'Song title' : 'Pick something to play';
      built.artist.textContent = failedAt && s ? "Can't play this one" : s ? s.artist : stage.editing ? 'Artist' : '';
      clear(built.bPlay);
      icon(built.bPlay, playing ? 'pause' : 'play');
      built.vText.textContent = Math.round((audio ? audio.volume : (props.volume || 60) / 100) * 100) + '%';
      drawProgress();
    }
    function songRow(parent, songs, i) {
      var s = songs[i], row = el('div', 'mu-row', parent);
      if (queue[qi] && queue[qi].id === s.id) row.className += ' mu-on';
      var c = el('div', 'mu-thumb', row);
      if (s.cover) coverImg(c, s.cover); else icon(c, 'note', 'mu-noart');
      var t = el('div', 'mu-rowtext', row);
      text(t, 'div', 'mu-rowtitle', s.title);
      text(t, 'div', 'mu-rowsub', s.artist + (s.album ? ' · ' + s.album : ''));
      text(row, 'div', 'mu-rowlen', s.secs ? mmss(s.secs) : '');
      tap(row, function () { playList(songs, i); drawList(); });
    }
    function tile(parent, name, sub, coverId, fn) {
      var t = el('div', 'mu-tile', parent), c = el('div', 'mu-tileart', t);
      if (coverId) coverImg(c, coverId); else icon(c, 'note', 'mu-noart');
      text(t, 'div', 'mu-tilename', name);
      if (sub) text(t, 'div', 'mu-tilesub', sub);
      tap(t, fn);
    }
    function drawList() {
      if (!built) return;
      var L = built.list, i;
      clear(L);
      if (busy && tab === 'play') { text(L, 'div', 'mu-note', busy); return; }
      if (results) {
        var head = el('div', 'mu-listhead', L);
        text(head, 'span', '', results.title);
        var back = text(head, 'button', 'mu-link', 'Back');
        tap(back, function () { results = null; resultsFor = ''; drawAll(); });
        if (results.albums && results.albums.length) {
          var ar = el('div', 'mu-tiles', L);
          for (i = 0; i < results.albums.length; i++) (function (a) { tile(ar, a.name, a.artist, a.cover, function () { openAlbum(a.id); }); })(results.albums[i]);
        }
        if (!results.songs.length) text(L, 'div', 'mu-note', 'No songs found. Ask for it on the other tab!');
        for (i = 0; i < results.songs.length; i++) songRow(L, results.songs, i);
        return;
      }
      if (stage.editing) { text(L, 'div', 'mu-note', 'New albums and playlists show here on the screen.'); return; }
      if (!home) return;
      if (home.playlists && home.playlists.length) {
        text(L, 'div', 'mu-listhead', 'Playlists');
        var pr = el('div', 'mu-tiles', L);
        for (i = 0; i < home.playlists.length; i++) (function (p) { tile(pr, p.name, p.count + ' songs', p.cover, function () { openPlaylist(p.id); }); })(home.playlists[i]);
      }
      if (home.newest && home.newest.length) {
        text(L, 'div', 'mu-listhead', 'New in the library');
        var nr = el('div', 'mu-tiles', L);
        for (i = 0; i < home.newest.length; i++) (function (a) { tile(nr, a.name, a.artist, a.cover, function () { openAlbum(a.id); }); })(home.newest[i]);
      }
    }
    function drawAsk() {
      if (!built) return;
      var L = built.aList, i;
      clear(L);
      if (busy && tab === 'ask') { text(L, 'div', 'mu-note', busy); return; }
      if (!found) { text(L, 'div', 'mu-note', stage.editing ? 'People type a song here and tap Get it.' : 'Type a song name, then tap Get it. Adding the singer helps, like “weezer africa”.'); return; }
      if (!found.length) { text(L, 'div', 'mu-note', 'Nothing found. Try fewer words, or just the singer.'); return; }
      for (i = 0; i < found.length; i++) (function (t) {
        var row = el('div', 'mu-row', L), c = el('div', 'mu-thumb', row), tx = el('div', 'mu-rowtext', row);
        if (t.art) artImg(c, t.art); else icon(c, 'note', 'mu-noart');
        text(tx, 'div', 'mu-rowtitle', t.title);
        text(tx, 'div', 'mu-rowsub', t.artist + (t.album ? ' · ' + t.album : '') + (t.year ? ' · ' + t.year : ''));
        var b = text(row, 'button', 'mu-get', 'Get it');
        b.style.background = props.accent || '#8e6bff';
        tap(b, function () { ask(t, b); });
      })(found[i]);
    }
    function drawRequests() {
      if (!built) return;
      var R = built.reqs, rs = (home && home.requests) || [];
      clear(R);
      if (!rs.length) return;
      text(R, 'div', 'mu-listhead', 'Songs you asked for');
      for (var i = 0; i < rs.length; i++) (function (r) {
        var row = el('div', 'mu-req', R), c = el('div', 'mu-thumb', row);
        if (r.cover) coverImg(c, r.cover); else if (r.art) artImg(c, r.art); else icon(c, 'note', 'mu-noart');
        text(row, 'span', 'mu-reqname', r.title + ' · ' + r.artist);
        var label = r.status === 'failed' && r.note ? r.note : STATUS[r.status] || r.status;
        if (r.status === 'downloading' && r.percent) label += ' ' + r.percent + '%';
        var chip = text(row, 'span', 'mu-chip mu-' + r.status, label);
        if (r.status === 'ready' && r.songId) {
          chip.textContent = 'Ready · Play';
          tap(row, function () { playList([{ id: r.songId, title: r.title, artist: r.artist, cover: r.cover }], 0); tab = 'play'; drawAll(); });
        }
      })(rs[i]);
    }
    function drawToast() {
      if (!built) return;
      var T = built.toast;
      clear(T);
      if (!toastSong || stage.now() > toastUntil) { T.style.display = 'none'; return; }
      T.style.display = '';
      text(T, 'span', 'mu-toasttext', 'Your song is ready: ' + toastSong.title);
      var b = text(T, 'button', 'mu-get', 'Play');
      b.style.background = props.accent || '#8e6bff';
      tap(b, function () { var s = toastSong; toastSong = null; playList([s], 0); tab = 'play'; drawAll(); });
      var x = text(T, 'button', 'mu-link', 'Later');
      tap(x, function () { toastSong = null; drawToast(); });
    }
    function drawAll() {
      if (!built) return;
      var canAsk = props.requests !== false && (stage.editing || (home && home.canRequest));
      if (!canAsk && tab === 'ask') tab = 'play';
      built.tAsk.style.display = canAsk ? '' : 'none';
      built.tPlay.className = 'mu-tab' + (tab === 'play' ? ' mu-sel' : '');
      built.tAsk.className = 'mu-tab' + (tab === 'ask' ? ' mu-sel' : '');
      built.play.style.display = tab === 'play' ? '' : 'none';
      built.ask.style.display = tab === 'ask' ? '' : 'none';
      // Silent library: say so, never a list that might be stale.
      built.offline.style.display = homeErr && !stage.editing ? '' : 'none';
      built.offline.textContent = homeErr ? homeErr + '. Trying again…' : '';
      drawNow(); drawList(); drawAsk(); drawRequests(); drawToast();
    }

    return {
      update: function (p) {
        var first = !built, sig = JSON.stringify(p || {});
        props = p || {};
        box.style.fontSize = (props.size || 2.4) * stage.height / 100 + 'px';
        // A resize (the on-screen keyboard opening) only rescales: rebuilding
        // would drop the focused search box and close the keyboard.
        if (built && sig === propSig) return;
        propSig = sig;
        build();
        if (audio) audio.volume = audio.volume || (props.volume || 60) / 100;
        drawAll();
        if (first && !stage.editing) loadHome();
      },
      tick: function () {
        // Keep trying while the library is silent; hide an old toast.
        if (homeErr && stage.now() - homeAt > 30000) loadHome();
        if (toastSong && stage.now() > toastUntil) { toastSong = null; drawToast(); }
      },
      destroy: function () {
        if (pollTimer) clearTimeout(pollTimer);
        if (audio) { try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (e) { /* gone */ } audio = null; }
      }
    };
  }
  CVRender.register('music', musicWidget);
})();
