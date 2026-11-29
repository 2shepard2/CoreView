// Drive times for the Drive times widget: TomTom routing with live traffic,
// from home to each destination a published view lists.
//
// A destination ("to") is a Home Assistant zone (zone.office), a "lat,lon"
// pair, or an address or business name (looked up once with TomTom's search,
// nearest to home, and kept), or a Home Assistant travel-time sensor
// (sensor.*: Waze Travel Time, Google Travel Time...). A sensor row reads the
// sensor's minutes and its `distance` attribute (taken as miles; HA reports
// it in the household's units) and needs no TomTom key. Sensors have no
// "no traffic" time, so Studio keeps the fastest time it has seen for each
// one over the past week and reports it as `free` once it has 6 hours of
// readings.
// Routes refresh every 10 minutes from 5 AM to 10 PM and hourly overnight,
// which keeps a household well inside TomTom's free daily allowance.
const DAY_MS = 10 * 60e3, NIGHT_MS = 60 * 60e3;
const SENSOR = /^sensor\.[a-z0-9_]+$/, WEEK_MS = 7 * 864e5, WARM_MS = 6 * 36e5;

function parseLatLon(s) {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(String(s || ""));
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

// states: () => HA states map (zones; zone.home is the default start).
function createDrives({ key = () => "", states = () => ({}), fetchImpl = fetch, log = () => {}, now = () => new Date(), gap = 400 } = {}) {
  const pause = (ms) => new Promise((r) => setTimeout(r, gap ? ms : 0));
  const geocoded = new Map(); // address -> { lat, lon } | null
  let last = 0, lastSet = "", remoteErr = null, result = { ok: false, routes: {}, error: "Not checked yet" };
  const seen = new Map(); // sensor -> [{ t, m }] readings, for the fastest-time baseline

  function fromSensor(id) {
    const st = states()[id];
    const m = st ? Number(st.state) : NaN;
    if (!Number.isFinite(m) || m <= 0) return null;
    const t = Date.now(), a = st.attributes || {};
    const list = (seen.get(id) || []).filter((x) => t - x.t < WEEK_MS);
    if (!list.length || list[list.length - 1].m !== m || t - list[list.length - 1].t > 10 * 60e3) list.push({ t, m });
    seen.set(id, list);
    const out = { minutes: Math.round(m), miles: Number.isFinite(Number(a.distance)) ? Math.round(Number(a.distance) * 10) / 10 : null, at: t };
    if (t - list[0].t >= WARM_MS) out.free = Math.min(out.minutes, Math.round(Math.min(...list.map((x) => x.m))));
    return out;
  }

  function zone(id) {
    const s = states()[id];
    const a = s && s.attributes;
    return a && Number.isFinite(a.latitude) && Number.isFinite(a.longitude) ? { lat: a.latitude, lon: a.longitude } : null;
  }

  // TomTom answers 403 both for an API the key may not use and for an account
  // out of credits (detailedError.code "InsufficientFunds", seen 2026-11).
  async function tomtomRefusal(r, what, api) {
    if (r.status !== 403) return `TomTom ${api.toLowerCase()} said ${r.status}`;
    let code = "";
    try { const j = await r.json(); code = String(((j && j.detailedError) || {}).code || ""); } catch (_e) { /* no body */ }
    if (/insufficient|funds|credit|quota|limit/i.test(code)) return `TomTom is out of credits for this key (${code}); try a Home Assistant travel-time sensor instead`;
    return `The TomTom key isn't allowed to ${what} (turn on the ${api} API for it)`;
  }

  async function where(to) {
    if (/^zone\.[a-z0-9_]+$/.test(to)) return zone(to);
    const ll = parseLatLon(to);
    if (ll) return ll;
    if (geocoded.has(to)) return geocoded.get(to);
    const home = zone("zone.home");
    const near = home ? `&lat=${home.lat}&lon=${home.lon}` : "";
    // Fuzzy search: addresses and business names ("Costco, Verrado Way, Buckeye"), nearest to home first.
    const r = await fetchImpl(`https://api.tomtom.com/search/2/search/${encodeURIComponent(to)}.json?limit=1${near}&key=${encodeURIComponent(key())}`,
      { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(await tomtomRefusal(r, "look up addresses", "Search"));
    const hit = ((await r.json()).results || [])[0];
    const pos = hit ? { lat: hit.position.lat, lon: hit.position.lon } : null;
    geocoded.set(to, pos);
    return pos;
  }

  async function route(from, dest, retry = true) {
    const r = await fetchImpl(`https://api.tomtom.com/routing/1/calculateRoute/${from.lat},${from.lon}:${dest.lat},${dest.lon}/json?traffic=true&computeTravelTimeFor=all&routeType=fastest&key=${encodeURIComponent(key())}`,
      { signal: AbortSignal.timeout(12000) });
    // The free tier allows a few requests a second: wait and try once more.
    if (r.status === 429 && retry) { await pause(1500); return route(from, dest, false); }
    if (!r.ok) throw new Error(await tomtomRefusal(r, "plan routes", "Routing"));
    const s = (((await r.json()).routes || [])[0] || {}).summary;
    if (!s) throw new Error("No route found");
    return {
      minutes: Math.round(s.travelTimeInSeconds / 60),
      usual: Math.round((s.historicTrafficTravelTimeInSeconds || s.noTrafficTravelTimeInSeconds || s.travelTimeInSeconds) / 60),
      free: Math.round((s.noTrafficTravelTimeInSeconds || s.travelTimeInSeconds) / 60),
      delay: Math.round((s.trafficDelayInSeconds || 0) / 60),
      miles: Math.round(s.lengthInMeters / 160.934) / 10
    };
  }

  // dests: the "to" strings in use. Returns the result if it changed, else null.
  // Sensor rows are read every call (local, free); TomTom rows keep the pace.
  async function refresh(dests, { force = false } = {}) {
    const list = [...new Set(dests)].sort(), set = list.join("|");
    const hour = now().getHours(), every = hour >= 5 && hour < 22 ? DAY_MS : NIGHT_MS;
    if (!list.length) { last = 0; lastSet = ""; remoteErr = null; return null; }
    const sensors = list.filter((to) => SENSOR.test(to)), remote = list.filter((to) => !SENSOR.test(to));
    const routes = {};
    let sensorErr = null, changed = force || set !== lastSet;
    for (const to of sensors) {
      const r = fromSensor(to), prev = result.routes[to];
      if (r) routes[to] = r;
      else {
        sensorErr = sensorErr || `Home Assistant has no travel time from ${to} right now`;
        routes[to] = prev && prev.minutes !== undefined ? { ...prev, stale: true } : { error: "No travel time from that sensor" };
      }
      const x = routes[to], y = prev || {};
      if (x.minutes !== y.minutes || x.free !== y.free || x.miles !== y.miles || x.stale !== y.stale || x.error !== y.error) changed = true;
    }
    const due = remote.length > 0 && (force || set !== lastSet || Date.now() - last >= every);
    lastSet = set;
    if (!remote.length) remoteErr = null;
    else if (!due) for (const to of remote) routes[to] = result.routes[to] || { error: "Not checked yet" };
    else {
      changed = true; last = Date.now(); remoteErr = null;
      const home = zone("zone.home");
      // Nothing to ask TomTom yet: try again next minute.
      if (!key() || !home) {
        last = 0;
        remoteErr = !key() ? "No TomTom key yet" : "Waiting for Home Assistant's home location (zone.home)";
        for (const to of remote) routes[to] = { error: remoteErr };
      } else {
        let n = 0;
        for (const to of remote) {
          try {
            const dest = await where(to);
            if (n++) await pause(gap);
            routes[to] = dest ? { ...(await route(home, dest)), at: Date.now() } : { error: "Couldn't find that place" };
          } catch (e) {
            remoteErr = remoteErr || e.message;
            const prev = result.routes[to];
            routes[to] = prev && prev.minutes !== undefined ? { ...prev, stale: true } : { error: e.message };
          }
        }
      }
      if (remoteErr) log(`drive times: ${remoteErr}`);
    }
    if (!changed) return null;
    const error = sensorErr || remoteErr;
    if (sensorErr && sensorErr !== (result.error || null)) log(`drive times: ${sensorErr}`);
    result = { ok: !error, routes, error, at: Date.now() };
    return result;
  }

  return { refresh, snapshot: () => result, parseLatLon };
}

module.exports = { createDrives, parseLatLon };
