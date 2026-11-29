/* Daybreak: a quiet landscape that keeps the time of day.
 *
 *   sun         crosses an invisible arc from sunrise (left) to sunset
 *               (right) at the house, highest halfway through daylight; it
 *               rises from and sets behind the hills
 *   moon        takes over on the same arc from sunset to sunrise, drawn in
 *               its real phase, bright side tilted as it is seen from home
 *   sky         one flat colour per landscape by day, deep blue at night,
 *               blending through a warm dusk/dawn over about an hour around
 *               sunrise and sunset; stars fade in; the land darkens at night
 *   weather     big temperature top left, then conditions and today's high
 *               and low; bottom labels: sunrise/sunset time, or the moon phase
 *
 * Where: Home Assistant's home zone (zone.home latitude/longitude), so the
 * screen needs no location of its own. Missing home zone = no sun or moon and
 * "Waiting for home location"; missing weather = "—" and "Can't reach
 * weather", never an old number shown as if live.
 *
 * ES5 only (tests/es5.test.js). Inline SVG, no emoji, no style attributes.
 * The text drifts a few pixels each hour so always-on screens don't burn in.
 *
 * Sun and moon maths: a trimmed copy of SunCalc,
 * (c) 2011-2015, Vladimir Agafonkin, BSD 2-Clause licence,
 * https://github.com/mourner/suncalc . Redistribution with this notice:
 *   Redistribution and use in source and binary forms, with or without
 *   modification, are permitted provided that the following conditions are
 *   met: 1. Redistributions of source code must retain the above copyright
 *   notice, this list of conditions and the following disclaimer.
 *   2. Redistributions in binary form must reproduce the above copyright
 *   notice, this list of conditions and the following disclaimer in the
 *   documentation and/or other materials provided with the distribution.
 *   THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
 *   IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 *   THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 *   PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
 *   CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 *   EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 *   PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 *   PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 *   LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
 *   NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 *   SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
(function () {
  'use strict';
  if (typeof CVRender === 'undefined') return;
  var U = CVRender.util, el = U.el, clear = U.clear;

  // ---- SunCalc (trimmed: sunrise/sunset, sun altitude, moon tilt and phase)
  var Sun = (function () {
    var PI = Math.PI, sin = Math.sin, cos = Math.cos, tan = Math.tan, asin = Math.asin, atan = Math.atan2, acos = Math.acos,
      rad = PI / 180, dayMs = 864e5, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397, J0 = 0.0009;
    function toDays(ms) { return ms / dayMs - 0.5 + J1970 - J2000; }
    function fromJulian(j) { return (j + 0.5 - J1970) * dayMs; }
    function rightAscension(l, b) { return atan(sin(l) * cos(e) - tan(b) * sin(e), cos(l)); }
    function declination(l, b) { return asin(sin(b) * cos(e) + cos(b) * sin(e) * sin(l)); }
    function altitude(H, phi, dec) { return asin(sin(phi) * sin(dec) + cos(phi) * cos(dec) * cos(H)); }
    function siderealTime(d, lw) { return rad * (280.16 + 360.9856235 * d) - lw; }
    function solarMeanAnomaly(d) { return rad * (357.5291 + 0.98560028 * d); }
    function eclipticLongitude(M) { return M + rad * (1.9148 * sin(M) + 0.02 * sin(2 * M) + 0.0003 * sin(3 * M)) + rad * 102.9372 + PI; }
    function sunCoords(d) { var L = eclipticLongitude(solarMeanAnomaly(d)); return { dec: declination(L, 0), ra: rightAscension(L, 0) }; }
    function moonCoords(d) {
      var L = rad * (218.316 + 13.176396 * d), M = rad * (134.963 + 13.064993 * d), F = rad * (93.272 + 13.229350 * d),
        l = L + rad * 6.289 * sin(M), b = rad * 5.128 * sin(F);
      return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * cos(M) };
    }
    return {
      // Sunrise and sunset (ms) for the solar day nearest ms; NaN in polar day/night.
      times: function (ms, lat, lng) {
        var lw = rad * -lng, phi = rad * lat, d = toDays(ms), n = Math.round(d - J0 - lw / (2 * PI)),
          ds = J0 + lw / (2 * PI) + n, M = solarMeanAnomaly(ds), L = eclipticLongitude(M), dec = declination(L, 0),
          noon = J2000 + ds + 0.0053 * sin(M) - 0.0069 * sin(2 * L),
          w = acos((sin(-0.833 * rad) - sin(phi) * sin(dec)) / (cos(phi) * cos(dec))),
          a = J0 + (w + lw) / (2 * PI) + n, set = J2000 + a + 0.0053 * sin(M) - 0.0069 * sin(2 * L);
        return { rise: fromJulian(noon - (set - noon)), set: fromJulian(set) };
      },
      sunAltitude: function (ms, lat, lng) {
        var lw = rad * -lng, d = toDays(ms), c = sunCoords(d);
        return altitude(siderealTime(d, lw) - c.ra, rad * lat, c.dec);
      },
      moon: function (ms, lat, lng) {
        var d = toDays(ms), s = sunCoords(d), m = moonCoords(d), sdist = 149598000,
          phi = acos(sin(s.dec) * sin(m.dec) + cos(s.dec) * cos(m.dec) * cos(s.ra - m.ra)),
          inc = atan(sdist * sin(phi), m.dist - sdist * cos(phi)),
          angle = atan(cos(s.dec) * sin(s.ra - m.ra), sin(s.dec) * cos(m.dec) - cos(s.dec) * sin(m.dec) * cos(s.ra - m.ra)),
          H = siderealTime(d, rad * -lng) - m.ra,
          pa = atan(sin(H), tan(rad * lat) * cos(m.dec) - sin(m.dec) * cos(H));
        // tilt: zenith angle of the bright limb, anticlockwise, in degrees
        return { fraction: (1 + cos(inc)) / 2, phase: 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / PI, tilt: (angle - pa) / rad };
      }
    };
  })();

  var MIN = 60000, DAY = 864e5;
  var NIGHT = '#182438', DUSK = '#c27a5c', DARK = '#0b1526', INK = '#f0e3c7', SUN = '#ffaf65';
  // Day skies, one per landscape. The desert's is a step lighter than the
  // fieldbook mock-up so day and night read differently.
  var SKY = { desert: '#2a5866', tide: '#244356', pines: '#354560', mesa: '#54374d', dunes: '#7b5656', marsh: '#396368', glacier: '#3a546c', canyon: '#764957' };
  // Landscapes on an 800x450 canvas: [path, colour], bottom layer last.
  var LAND = {
    desert: [['M0 300 L110 255 195 286 345 213 490 282 653 208 800 271', '#32515a'], ['M0 363 Q205 246 406 342 T800 315', '#52706e']],
    tide: [['M0 262 H800', '#366372'], ['M0 309 Q81 281 165 318 T371 341 Q242 356 194 390 H0', '#234754'], ['M0 376 Q174 310 247 357 T498 389 Q617 369 800 344', '#173440']],
    pines: [['M0 304L165 223 264 281 407 181 544 275 670 211 800 284', '#606e88'], ['M0 329 Q171 241 376 316 T800 283', '#454f69'], ['TREES', '#24394a'], ['M0 337 Q160 308 339 342 T800 333', '#24394a']],
    mesa: [['M0 303 L111 285 138 236 249 236 274 288 405 303 464 237 501 232 513 213 600 213 638 286 800 257', '#ac6961'], ['M0 334L173 298 346 328 484 308 666 321 800 292', '#874e51'], ['M0 382Q147 318 313 358T617 357L800 332', '#643f48']],
    dunes: [['M0 300 Q150 308 310 208 Q430 308 600 264 T800 231', '#d39f6e'], ['M0 322 Q190 231 385 325 Q560 349 710 260 L800 282', '#b97752'], ['M0 366 Q232 301 412 357 T800 325', '#875149']],
    marsh: [['M0 287 Q168 258 323 283 T630 275 L800 279', '#899d89'], ['M0 303 Q229 273 414 307 T800 299', '#52827d'], ['M0 347 Q250 291 445 325 Q518 337 366 362 Q242 393 580 357 T800 353 L800 450 H0', '#334e49']],
    glacier: [['M0 298 L155 194 242 249 361 171 524 293 654 219 800 284', '#a2bcc6'], ['M0 315 L155 194 119 257 193 242 241 277 361 171 332 248 393 221 508 302 800 272', '#627e97'], ['M0 316 Q207 294 418 314 T800 301', '#426c80'], ['M0 354 L164 341 209 346 103 358 304 368 87 373 0 369', '#789ba5']],
    canyon: [['M0 205 L125 214 151 239 244 238 260 274 410 284 520 267 558 233 693 231 718 194 800 192', '#c38a71'], ['M0 254 L101 250 132 274 201 277 248 308 409 328 549 292 652 284 677 254 800 244', '#a55950'], ['M0 292 L103 298 193 337 363 366 508 345 611 306 800 283', '#79454b'], ['M0 353 Q176 318 321 368 T620 364 L800 334', '#533b46']]
  };
  var TREES = (function () {
    var d = '';
    for (var j = 0; j < 49; j++) {
      var x = j * 17, y = 328 + 16 * Math.sin(j * 0.23), h = 29 + (j * 37) % 49;
      d += 'M' + (x - 20) + ' ' + (y + 26) + ' l20 -' + h + ' 20 ' + h + 'Z';
    }
    return d;
  })();

  function hex(c) { c = c.replace('#', ''); return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)]; }
  function mix(a, b, t) {
    var x = hex(a), y = hex(b), o = '#';
    for (var i = 0; i < 3; i++) { var v = Math.round(x[i] + (y[i] - x[i]) * t).toString(16); o += v.length < 2 ? '0' + v : v; }
    return o;
  }
  function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // Where we are in the day: which interval (day or night), how far through
  // it, and how night-like the sky is (0 = day, 1 = night) with twilight.
  function skyAt(now, lat, lng) {
    var ev = [], i, k, t;
    for (i = -1; i <= 1; i++) {
      t = Sun.times(now + i * DAY, lat, lng);
      if (isFinite(t.rise)) ev.push({ kind: 'rise', time: t.rise });
      if (isFinite(t.set)) ev.push({ kind: 'set', time: t.set });
    }
    ev.sort(function (a, b) { return a.time - b.time; });
    var prev = null, next = null;
    for (i = 0; i < ev.length; i++) { if (ev[i].time <= now) prev = ev[i]; else if (!next) next = ev[i]; }
    var s;
    if (prev && next && prev.kind !== next.kind) {
      s = { night: prev.kind === 'set', start: prev.time, end: next.time, progress: (now - prev.time) / (next.time - prev.time) };
    } else {
      // Polar day or night: no rise or set to measure from.
      var dark = Sun.sunAltitude(now, lat, lng) < 0;
      s = { night: dark, progress: (((now / DAY + lng / 360 + (dark ? 0.5 : 0)) % 1) + 1) % 1 };
    }
    // Twilight: the sky turns from about 15 min before sunset to 45 min
    // after, and back from 45 min before sunrise to 15 min after.
    s.dark = s.night ? 1 : 0;
    for (k = 0; k < ev.length; k++) {
      var dt = now - ev[k].time;
      if (dt < -45 * MIN || dt > 45 * MIN) continue;
      s.dark = ev[k].kind === 'set' ? clamp((dt + 15 * MIN) / (60 * MIN)) : 1 - clamp((dt + 45 * MIN) / (60 * MIN));
    }
    return s;
  }

  function moonName(m) {
    var waxing = m.phase < 0.5;
    if (m.fraction < 0.02) return 'New moon';
    if (m.fraction > 0.98) return 'Full moon';
    if (Math.abs(m.fraction - 0.5) < 0.04) return waxing ? 'First quarter' : 'Last quarter';
    if (m.fraction > 0.5) return waxing ? 'Waxing gibbous' : 'Waning gibbous';
    return waxing ? 'Waxing crescent' : 'Waning crescent';
  }
  function moonSvg(x, y, m, dark) {
    var r = 29, rx = (Math.abs(1 - 2 * m.fraction) * r).toFixed(2);
    var lit = 'M0 -' + r + ' A' + r + ' ' + r + ' 0 0 1 0 ' + r + ' A' + rx + ' ' + r + ' 0 0 ' + (m.fraction > 0.5 ? 1 : 0) + ' 0 -' + r + 'Z';
    return '<g transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + (-90 - m.tilt).toFixed(1) + ')">' +
      '<circle r="' + r + '" fill="' + mix('#45556e', DARK, dark * 0.2) + '"/><path d="' + lit + '" fill="#fff0cd"/></g>';
  }

  function daybreakWidget(box, stage) {
    var props = {}, sig = null, lastMinute = -1;
    var root = el('div', 'db-root', box);

    function clock(ms) {
      var p = CVRender.localParts(ms, stage.tzOffsetMin), m = String(p.mi);
      return (p.h % 12 || 12) + ':' + (m.length < 2 ? '0' + m : m) + (p.h < 12 ? ' AM' : ' PM');
    }
    function home() {
      var s = U.stateOf(stage, 'zone.home'), a = s && s.attributes;
      return a && typeof a.latitude === 'number' && typeof a.longitude === 'number' ? { lat: a.latitude, lng: a.longitude } : null;
    }
    function weather() {
      if (!props.entity) return { none: true };
      var w = U.stateOf(stage, props.entity), a = (w && w.attributes) || {};
      if (!w || w.state === 'unavailable' || w.state === 'unknown' || typeof a.temperature !== 'number') return { missing: true };
      var fc = stage.data && stage.data['fc:' + props.entity], d0 = fc && fc.daily && fc.daily[0], line = '';
      var cond = U.WEATHER[w.state];
      line = cond ? cond[1] : String(w.state).replace(/-/g, ' ');
      if (d0 && typeof d0.temp === 'number' && typeof d0.low === 'number') line += '  ·  H ' + Math.round(d0.temp) + '°  L ' + Math.round(d0.low) + '°';
      return { temp: Math.round(a.temperature), line: line };
    }

    function render() {
      var now = stage.now(), minute = Math.floor(now / MIN);
      var W = Math.round(450 * Math.max(1.2, Math.min(2.7, (box.clientWidth || stage.width || 16) / (box.clientHeight || stage.height || 9))));
      var where = home(), wx = weather(), scene = SKY[props.scene] ? props.scene : 'desert';
      var s = where ? skyAt(now, where.lat, where.lng) : null;
      var key = JSON.stringify([props, W, minute, where, wx, stage.editing]);
      if (key === sig) return;
      sig = key; lastMinute = minute;

      var dark = s ? s.dark : 0.35, glow = s ? (1 - Math.abs(2 * s.dark - 1)) * 0.28 : 0, k = (props.size || 1);
      var sx = W / 800, out = [];
      out.push('<svg class="db-svg" viewBox="0 0 ' + W + ' 450" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">');
      out.push('<rect width="' + W + '" height="450" fill="' + mix(mix(SKY[scene], NIGHT, dark), DUSK, glow) + '"/>');
      if (dark > 0.05) {
        out.push('<g fill="#a7b5c6" opacity="' + dark.toFixed(2) + '">');
        for (var j = 0; j < 48; j++) out.push('<circle cx="' + ((14 + (j * 137) % 775) * sx).toFixed(1) + '" cy="' + (12 + (j * 53) % 175) + '" r="' + (j % 5 === 0 ? 1.4 : 0.8) + '"/>');
        out.push('</g>');
      }
      // Sun or moon on the same invisible arc; the ends sit low enough that
      // the hills hide them, so they rise and set rather than pop in.
      if (s) {
        var p = s.progress, x = W * (0.245 + 0.695 * p), y = 345 - 235 * 4 * p * (1 - p);
        if (s.night) out.push(moonSvg(x, y, Sun.moon(now, where.lat, where.lng), dark));
        else out.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="38" fill="' + mix(SUN, '#ff8a5c', glow * 1.5) + '"/>');
      }
      out.push('<g transform="translate(0 144) scale(' + sx.toFixed(4) + ' 0.68)">');
      var layers = LAND[scene];
      for (var i = 0; i < layers.length; i++) {
        var d = layers[i][0] === 'TREES' ? TREES : /H0$/.test(layers[i][0]) ? layers[i][0] + 'Z' : layers[i][0] + ' V450 H0Z';
        out.push('<path d="' + d + '" fill="' + mix(layers[i][1], DARK, dark * 0.5) + '"/>');
      }
      out.push('</g>');

      // Words. A faint dark outline keeps them readable on pale ice or sand.
      var h = CVRender.localParts(now, stage.tzOffsetMin).h, dx = [0, 5, 10, 5][h % 4], dy = [0, 3, 0, -3][h % 4];
      function words(x, y, size, value, family, anchor) {
        var a = ' x="' + x + '" y="' + y + '" font-size="' + (size * k).toFixed(1) + '" font-family="' + family + '"' + (anchor ? ' text-anchor="' + anchor + '"' : '');
        return '<text' + a + ' fill="none" stroke="' + DARK + '" stroke-opacity="0.35" stroke-width="' + (3 * k).toFixed(1) + '" stroke-linejoin="round">' + esc(value) + '</text>' +
          '<text' + a + ' fill="' + INK + '">' + esc(value) + '</text>';
      }
      var serif = esc(CVRender.FONTS.fraunces).replace(/"/g, "'"), mono = esc(CVRender.FONTS.mono).replace(/"/g, "'");
      out.push('<g transform="translate(' + dx + ' ' + dy + ')" letter-spacing="1">');
      if (wx.temp !== undefined) {
        out.push(words(37, 82 + 74 * k, 82, wx.temp + '°', serif));
        if (props.showConditions !== false) out.push(words(40, 82 + 74 * k + 31 * k, 14, wx.line.toUpperCase(), mono));
      } else if (wx.missing) {
        out.push(words(37, 82 + 74 * k, 82, '—', serif));
        out.push(words(40, 82 + 74 * k + 31 * k, 14, "CAN'T REACH WEATHER", mono));
      } else if (stage.editing) out.push(words(40, 110, 14, 'CHOOSE A WEATHER ENTITY', mono));
      var left = '', right = '';
      if (!s) left = 'WAITING FOR HOME LOCATION';
      else if (s.night) { left = moonName(Sun.moon(now, where.lat, where.lng)).toUpperCase(); if (s.end) right = 'SUNRISE   ' + clock(s.end); }
      else { if (s.start) left = clock(s.start) + '   SUNRISE'; if (s.end) right = 'SUNSET   ' + clock(s.end); }
      if (left) out.push(words(40, 404, 17, left, mono));
      if (right) out.push(words(W - 50, 404, 17, right, mono, 'end'));
      out.push('</g></svg>');
      root.innerHTML = out.join('');
    }

    return {
      update: function (p) { props = p || {}; sig = null; render(); },
      states: render,
      data: render,
      tick: function () { if (Math.floor(stage.now() / MIN) !== lastMinute) render(); }
    };
  }
  CVRender.register('daybreak', daybreakWidget);
})();
