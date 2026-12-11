const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { cleanView, defaultsFor, viewNeeds, catalog } = require('../lib/widgets');

test('Team scores is in the palette, keeps its teams and subscribes to their sensors', () => {
  assert.equal(catalog().widgets.sports.minChrome, 44);
  const teams = [{ entity: 'sensor.team_falcons', name: 'Falcons' }, { entity: 'light.nope', name: 'x' }, { entity: 'sensor.team_comets', name: '' }];
  const view = cleanView({ widgets: [{ id: 'sc', type: 'sports', x: 0, y: 0, w: 50, h: 60, props: { ...defaultsFor('sports'), teams, layout: 'spotlight' } }] });
  assert.equal(view.widgets[0].props.layout, 'spotlight');
  assert.equal(view.widgets[0].props.teams.length, 2, 'rows whose entity is not a sensor fall away');
  assert.deepEqual(viewNeeds(view).entities.filter((e) => e.startsWith('sensor.team_')).sort(), ['sensor.team_comets', 'sensor.team_falcons']);
  assert.equal(cleanView({ widgets: [{ id: 'sc', type: 'sports', x: 0, y: 0, w: 50, h: 60, props: { layout: 'bogus' } }] }).widgets[0].props.layout, 'list');
});

function load() {
  let C;
  const CVRender = {
    util: { el() {}, clear() {}, DAYS: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MONTHS: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], pad: (n) => (n < 10 ? '0' + n : '' + n) },
    register() {},
    localParts: (ms, off) => { const d = new Date(ms + off * 60000); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: 0 }; }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/render-sports.js'), 'utf8'), { CVRender });
  C = CVRender;
  return C;
}
const NOW = Date.UTC(2026, 11, 10, 20, 0); // Thursday 13:00 at UTC-7
const stage = { now: () => NOW, tzOffsetMin: -420 };
const iso = (h) => new Date(NOW + h * 3600e3).toISOString();

test('Team scores works out what each Team Tracker state means', () => {
  const { sportsModel: model } = load();
  const attrs = { team_abbr: 'FAL', team_name: 'Falcons', opponent_abbr: 'RVB', opponent_name: 'Rivertown Bears', team_homeaway: 'away', team_colors: ['a71930', '#000000'], team_score: 21, opponent_score: 17, quarter: '3', clock: '4:12', sport: 'football', date: iso(1) };
  const run = (state, extra) => model({ entity: 'sensor.x', name: '' }, { state, attributes: { ...attrs, ...extra } }, stage);
  assert.equal(model({ entity: 'sensor.x', name: 'Mine' }, undefined, stage).kind, 'gone');
  assert.equal(run('unavailable').kind, 'gone');
  assert.equal(run('NOT_FOUND').kind, 'notfound');
  assert.equal(run('BYE').kind, 'bye');
  const pre = run('PRE', { date: iso(2) });
  assert.equal(pre.kind, 'pre'); assert.equal(pre.vs, 'at'); assert.equal(pre.color, '#a71930');
  assert.match(pre.when, /^Today 3:00 PM$/);
  assert.match(run('PRE', { date: iso(26) }).when, /^Tomorrow /);
  assert.match(run('PRE', { date: iso(24 * 3 + 1) }).when, /^Sun /);
  const live = run('IN');
  assert.equal(live.kind, 'live'); assert.equal(live.period, '3rd quarter · 4:12'); assert.equal(live.score, '21');
  assert.equal(run('IN', { clock: 'Halftime', quarter: '2' }).period, 'Halftime');
  assert.equal(run('IN', { sport: 'baseball', clock: 'Top 7th', quarter: '' }).period, 'Top 7th');
  assert.equal(run('POST').outcome, 'won');
  assert.equal(run('POST', { team_score: 10 }).outcome, 'lost');
  assert.equal(run('POST', { team_score: 17 }).outcome, 'tied');
  assert.equal(run('POST', { team_score: 10, team_winner: true }).outcome, 'won');
});

test('Spotlight picks a live game, then the soonest, then the latest result', () => {
  const { sportsModel: model, sportsSpotlight: pick } = load();
  const m = (state, extra) => model({ entity: 'sensor.x', name: '' }, { state, attributes: { team_name: 'T', ...extra } }, stage);
  const live = m('IN', { date: iso(-1) }), soon = m('PRE', { date: iso(3) }), later = m('PRE', { date: iso(50) });
  const old = m('POST', { date: iso(-30) }), recent = m('POST', { date: iso(-5) }), bye = m('BYE');
  assert.equal(pick([later, soon, live], NOW), 2);
  assert.equal(pick([later, soon, bye], NOW), 1);
  assert.equal(pick([bye, old, recent], NOW), 2);
  assert.equal(pick([m('NOT_FOUND'), bye], NOW), 0);
});
