// The whole integration against the fake Gladys of the SDK
// (`@gladysassistant/integration-sdk/testing`), which checks the discovered
// devices, the states and the scene events like the host API does, and a
// fake Le Met' serving real (reduced) open data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import { createApp, SCENE_ACTIONS, ACTIONS, IDLE_INTERVAL_MS } from '../src/app.js';
import { WIDGETS } from '../src/widgets.js';
import { TRIGGERS } from '../src/events.js';
import { formatTime } from '../src/time.js';
import {
  fakeLemet,
  storePath,
  silent,
  encodeFeed,
  NOW,
  TZ,
  GTFS_URL,
  TRIP_UPDATES_URL,
  GTFS_LAST_MODIFIED,
} from './helpers/fixtures.js';

const CONFIG = {
  stop_1: 'Gare',
  stop_1_line: 'ligne L1',
  stop_1_direction: 'Corchade',
  stop_2: 'république',
  stop_3: 'Nulle part',
  // A field of another form: Le Met' has no traffic, it is ignored.
  lines: 'A, L1',
  interval: '60',
  language: 'fr',
};
const URLS = { gtfsUrl: GTFS_URL, tripUpdatesUrl: TRIP_UPDATES_URL };
const PREFIX = 'ext:test-integration';
const GARE_L1 = `${PREFIX}:stop:gare_l1_corchade`;
const SQUARE = `${PREFIX}:stop:republique`;
const MINUTE = 60 * 1000;
const TRIP_UPDATES = 'trip_updates';

/**
 * @description The integration, connected to a fake Gladys and a fake Le Met'.
 * @param {object} [options] - `{ config, path, logger, tripUpdates }`:
 * `tripUpdates` the feed of the first reading (the real one by default).
 * @returns {Promise<object>} `{ gladys, app, api, clock, path }`.
 */
async function startApp({
  config = CONFIG,
  path = storePath(),
  logger = silent,
  tripUpdates = null,
} = {}) {
  const clock = { now: NOW };
  const api = fakeLemet();
  if (tripUpdates) {
    api.state.tripUpdates = tripUpdates;
  }
  const gladys = createFakeGladys({ config });
  const app = createApp(gladys, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger,
  });
  await gladys.connect();
  await app.whenReady();
  return { gladys, app, api, clock, path };
}

/**
 * @description A trip update of one platform: a time and a delay (Le Met'
 * sends no delay, a single platform without one would read as a trip not
 * started yet), no start date.
 * @param {object} passage - The passage it updates.
 * @param {object} [fields] - `{ delay }` in minutes, or `{ cancelled }`.
 * @returns {object} For encodeFeed().
 */
const updateOf = (passage, { delay = 0, cancelled = false } = {}) => ({
  tripId: passage.trip.split('@')[0],
  routeId: passage.lineId,
  cancelled,
  stops: cancelled
    ? []
    : [
        {
          stopId: passage.platform,
          time: (passage.scheduled + delay * MINUTE) / 1000,
          delay: delay * 60,
        },
      ],
});

const created = async (gladys, externalId) => {
  const device = gladys.fake.discoveredDevices.find((d) => d.external_id === externalId);
  assert.ok(device, `${externalId} is offered`);
  await gladys.fake.deviceCreated(device);
  return device;
};
const eventsOf = (gladys, key) => gladys.fake.sceneEvents.filter((event) => event.key === key);
const realtimeReads = (app) => app.api.requests.byEndpoint[TRIP_UPDATES] ?? 0;

test('two stops become two devices; unknown names are reported', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => [device.external_id, device.name]),
    [
      [GARE_L1, "Le Met' Gare (L1 → Corchade)"],
      [SQUARE, "Le Met' République"],
    ],
  );
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, true);
  assert.equal(
    status.message.fr,
    "Connecté au réseau Le Met' : 2 arrêt(s), temps réel lu toutes les 60 s. Inconnu ou ambigu : Nulle part.",
  );
  // The timetable once, the real time of both stops in one request; no alert.
  assert.deepEqual(
    api.calls.map((call) => call.path),
    [GTFS_URL, TRIP_UPDATES_URL],
  );
  // The first readings are a baseline: nothing fires.
  assert.deepEqual(gladys.fake.sceneEvents, []);
});

test('created devices get their states, sent again after the creation', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, GARE_L1);
  await created(gladys, SQUARE);
  const [next] = app.getSnapshot('gare_l1_corchade').passages;
  assert.deepEqual(
    [next.trip, next.destination, next.realtime],
    ['2_71829937@20261206', 'La Corchade', true],
  );
  assert.equal(gladys.fake.lastState(`${GARE_L1}:wait`), Math.floor((next.at - NOW) / MINUTE));
  assert.equal(
    gladys.fake.lastState(`${GARE_L1}:next`),
    'L1 → La Corchade · 3 min (+3 min de retard)',
  );
  assert.equal(gladys.fake.lastState(`${GARE_L1}:delay`), 3);
  // République: the L1 towards La Corchade, 5 minutes late on a diversion,
  // then the METTIS B.
  assert.equal(
    gladys.fake.lastState(`${SQUARE}:next`),
    'L1 → La Corchade · 1 min (+5 min de retard)',
  );
  assert.equal(gladys.fake.lastState(`${SQUARE}:following`), 2);
  // The L1 gets six minutes late.
  api.state.tripUpdates = encodeFeed({
    timestamp: (NOW + MINUTE) / 1000,
    tripUpdates: [updateOf(next, { delay: 6 })],
  });
  clock.now += MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.lastState(`${GARE_L1}:delay`), 6);
  assert.match(gladys.fake.lastState(`${GARE_L1}:next`), /\(\+6 min de retard\)$/);
});

test('departure soon: fired close to its mark, once, between two readings too', async (t) => {
  const { gladys, app, api, clock } = await startApp({
    config: {
      stop_1: 'République',
      stop_1_line: 'A',
      stop_1_direction: 'Woippy St-Eloy',
      language: 'en',
    },
  });
  t.after(() => gladys.fake.shutdown());
  // The METTIS A of 13:35, not started yet (the timetable only).
  const passage = app
    .getSnapshot('republique_a_woippy-st-eloy')
    .passages.find((entry) => entry.scheduled > NOW + 20 * MINUTE);
  assert.equal(passage.trip, '2_72480381@20261206');
  clock.now += MINUTE;
  const at = clock.now + 12 * MINUTE;
  api.state.tripUpdates = encodeFeed({
    timestamp: clock.now / 1000,
    tripUpdates: [updateOf(passage, { delay: (at - passage.scheduled) / MINUTE })],
  });
  await app.readStops({ force: true });
  const ours = () =>
    eventsOf(gladys, TRIGGERS.DEPARTURE_SOON).filter(
      (event) => event.data.time === formatTime(at, TZ),
    );
  assert.deepEqual(ours(), []);
  // Seven minutes later, without a reading: the 5-minute mark (between readings).
  clock.now += 7 * MINUTE + 10000;
  await app.checkReminders();
  assert.deepEqual(
    ours().map((event) => [event.data.minutes, event.data.line, event.data.destination]),
    [['5', 'A', 'Woippy St-Eloy']],
  );
  assert.equal(ours()[0].data.stop, `${PREFIX}:stop:republique_a_woippy-st-eloy`);
  assert.match(
    ours()[0].data.summary,
    new RegExp(
      `^METTIS A towards Woippy St-Eloy leaves République in 5 min \\(${formatTime(at, TZ)}`,
    ),
  );
  await app.checkReminders();
  await app.readStops({ force: true });
  assert.equal(ours().length, 1);
});

test('departure cancelled: fired once per trip of the next hour, kept across a restart', async (t) => {
  const path = storePath();
  const config = { stop_1: 'République', stop_1_line: 'A', language: 'fr' };
  const { gladys, app, api, clock } = await startApp({ config, path });
  t.after(() => gladys.fake.shutdown());
  const passage = app
    .getSnapshot('republique_a')
    .passages.filter((entry) => entry.destination === 'Woippy St-Eloy')[0];
  assert.equal(formatTime(passage.scheduled, TZ), '13:12');
  api.state.tripUpdates = encodeFeed({ tripUpdates: [updateOf(passage, { cancelled: true })] });
  await app.readStops({ force: true });
  await app.readStops({ force: true });
  const cancelled = eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED);
  assert.deepEqual(
    cancelled.map((event) => [event.data.line, event.data.time, event.data.stop]),
    [['A', '13:12', `${PREFIX}:stop:republique_a`]],
  );
  assert.equal(
    cancelled[0].data.summary,
    'Le METTIS A de 13:12 vers Woippy St-Eloy à République est supprimé.',
  );
  // Shown in the widget, left out of the waits.
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items
      .filter((item) => item.label === 'A → Woippy St-Eloy')
      .map((item) => [item.value, item.color]),
    [['supprimé 13:12 · 27 min', 'warning']],
  );
  // A restart on the same /data: nothing replayed, nothing downloaded again.
  const second = createFakeGladys({ config });
  t.after(() => second.fake.shutdown());
  const calls = api.calls.length;
  clock.now += MINUTE;
  const restarted = createApp(second, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger: silent,
  });
  await second.connect();
  await restarted.whenReady();
  await restarted.readStops({ force: true });
  assert.deepEqual(eventsOf(second, TRIGGERS.DEPARTURE_CANCELLED), []);
  assert.deepEqual(
    api.calls.slice(calls).map((call) => call.path),
    [TRIP_UPDATES_URL, TRIP_UPDATES_URL],
  );
});

test('a platform skipped at the first reading: a cancelled passage, a baseline', async (t) => {
  // Nothing is skipped at République in the feed of the fixture: the METTIS A
  // of 13:12 towards Woippy St-Eloy made to skip it (a diversion), by hand.
  const { gladys, app } = await startApp({
    config: { stop_1: 'République', stop_1_direction: 'Woippy St-Eloy', language: 'fr' },
    tripUpdates: encodeFeed({
      tripUpdates: [
        {
          tripId: '2_72480139',
          routeId: 'A',
          stops: [{ stopId: '0:REP02', sequence: 13, skipped: true }],
        },
      ],
    }),
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:republique_woippy-st-eloy`;
  await created(gladys, stop);
  assert.deepEqual(
    app
      .getSnapshot('republique_woippy-st-eloy')
      .passages.map((p) => [p.line, formatTime(p.scheduled, TZ), p.cancelled]),
    [
      ['A', '13:12', true],
      ['A', '13:35', false],
      ['A', '13:43', false],
      ['A', '14:06', false],
      ['A', '14:14', false],
    ],
  );
  // Left out of the waits: the next METTIS is the one of 13:35.
  assert.equal(gladys.fake.lastState(`${stop}:next`), 'A → Woippy St-Eloy · 27 min (théorique)');
  // Already cancelled at the first reading: no event.
  await app.readStops({ force: true });
  assert.deepEqual(eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED), []);
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items.map((item) => [item.label, item.value]),
    [['A → Woippy St-Eloy', 'supprimé 13:12 · 27 min']],
  );
});

test('without an estimate: the timetable, said so, no delay published', async (t) => {
  const { gladys, app, api } = await startApp({
    config: {
      stop_1: 'Gare',
      stop_1_line: 'A',
      stop_1_direction: 'Borny',
      language: 'fr',
    },
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:gare_a_borny`;
  await created(gladys, stop);
  const delays = () =>
    gladys.fake.states.filter((state) => state.device_feature_external_id === `${stop}:delay`)
      .length;
  const published = delays();
  assert.equal(published, 1);
  api.state.tripUpdates = encodeFeed({ tripUpdates: [] });
  await app.readStops({ force: true });
  assert.equal(gladys.fake.lastState(`${stop}:next`), 'A → Borny · 12 min (théorique)');
  assert.equal(delays(), published);
});

test('one request for every stop; quiet stops every 10 minutes', async (t) => {
  const { gladys, app, clock } = await startApp({
    config: {
      stop_1: 'République',
      stop_2: 'Gare',
      stop_2_line: 'L4',
      interval: '30',
      added_stops: [
        { stop: 'centre-pompidou-metz', line: '', direction: '' },
        { stop: 'gare', line: '1', direction: '' },
      ],
    },
  });
  t.after(() => gladys.fake.shutdown());
  assert.equal(app.getStops().length, 4);
  // The stored route id "1" is the line L1.
  assert.equal(app.getStops()[3].name, 'Gare (L1)');
  const before = realtimeReads(app);
  clock.now += 31 * 1000;
  await app.readStops();
  assert.equal(realtimeReads(app), before + 1, 'four devices, one request');
  // The L4 towards Plappeville leaves the station at 13:52 only: read
  // every 10 minutes.
  const quietStop = await startApp({
    config: { stop_1: 'Gare', stop_1_line: 'L4', stop_1_direction: 'Plappeville' },
  });
  t.after(() => quietStop.gladys.fake.shutdown());
  const quiet = realtimeReads(quietStop.app);
  quietStop.clock.now += MINUTE;
  await quietStop.app.readStops();
  assert.equal(realtimeReads(quietStop.app), quiet);
  quietStop.clock.now += IDLE_INTERVAL_MS;
  await quietStop.app.readStops();
  assert.equal(realtimeReads(quietStop.app), quiet + 1);
});

test('the open data down: a clear status; without real time, the timetable', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, GARE_L1);
  api.state.fail = 503;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /do not answer \(trip_updates: HTTP 503\)/);
  // The timetable kept in /data still gives the departures.
  assert.match(gladys.fake.lastState(`${GARE_L1}:next`), /\(théorique\)$/);
  api.state.fail = null;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, true);
  assert.doesNotMatch(gladys.fake.lastState(`${GARE_L1}:next`), /théorique/);
  // The real time alone failing (the timetable is kept): the status says it,
  // the timetable meanwhile.
  api.state.failRealtime = 502;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.lastState(`${GARE_L1}:next`), /\(théorique\)$/);
});

test('widgets: followed stops, a typed stop; valid in every language', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  for (const language of ['en', 'fr', 'de', 'es']) {
    const answers = [
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stops: [GARE_L1, SQUARE] },
        language,
      }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stop_name: 'Centre Pompidou Metz', line: 'L5' },
        language,
      }),
    ];
    for (const answer of answers) {
      assert.equal(answer.success, true);
      assert.deepEqual(validateWidgetContent(answer.data.content), [], language);
    }
  }
  const typed = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Centre Pompidou Metz', line: 'L5' },
    language: 'fr',
  });
  const [heading, , status] = typed.data.content.components;
  assert.equal(heading.text, 'Centre Pompidou Metz (L5)');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['L5 → Maison Neuve', '7 min · 39 min'],
      ['L5 → Magny - 5f', '15 min · 32 min'],
      ['L5 → Magny - 5e', 'demain 05:42'],
    ],
  );
  const unknown = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'République', line: 'Z9' },
    language: 'en',
  });
  assert.equal(unknown.data.content.components[0].text, 'Unknown or ambiguous: Z9.');
});

test('scene action: the next departures of a stop', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const next = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {
    stop: SQUARE,
  });
  assert.equal(next.success, true);
  const { outputs } = next.data;
  assert.deepEqual(
    [outputs.found, outputs.line, outputs.destination, outputs.minutes, outputs.realtime],
    [true, 'L1', 'La Corchade', 1, true],
  );
  assert.equal(outputs.delay_minutes, 5);
  // The METTIS B follows.
  assert.equal(
    outputs.summary,
    'Prochain passage à République : L1 vers La Corchade dans 1 min. Le suivant dans 2 min.',
  );
  // No device given: the first stop.
  const first = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {});
  assert.equal(first.data.outputs.stop_name, 'Gare (L1 → Corchade)');
  assert.deepEqual(Object.values(SCENE_ACTIONS), ['get_next_departures']);
});

test('configuration actions: test, find a stop, diagnostic', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  assert.equal(tested.success, true);
  const fr = tested.data.message.fr;
  assert.match(fr, /^Open data Le Met' joint : 11 lignes, 295 arrêts/);
  assert.match(fr, /Gare \(L1 → Corchade\) : \d+ passage\(s\), prochain L1 dans 3 min/);
  assert.match(fr, /République : 60 passage\(s\), prochain L1 dans 1 min/);
  assert.match(fr, /inconnu ou ambigu : Nulle part$/);
  // The timetable asked again with If-Modified-Since: a 304.
  const gtfs = api.calls.filter((call) => call.path === GTFS_URL);
  assert.equal(gtfs.length, 2);
  assert.equal(gtfs[1].headers['if-modified-since'], GTFS_LAST_MODIFIED);
  const found = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'pompidou' });
  const text = found.data.message.fr;
  assert.match(text, /^Saisissez le nom/);
  // The short ids of the platforms, the lines in the order of the network.
  assert.match(text, /\n• Centre Pompidou Metz \[POM01, POM02, POME, POMS\] → A, B, L5$/);
  const short = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'r' });
  assert.match(short.data.message.en, /at least two letters/);
  const none = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'zzz' });
  assert.equal(none.data.message.en, 'No stop matches "zzz".');
  const diagnostic = await gladys.fake.action(ACTIONS.DIAGNOSTIC);
  assert.match(diagnostic.data.message.en, /Le Met' diagnostic/);
});

test('test the connection: the open data unreachable', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  api.state.fail = 'network';
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  // The timetable kept answers for the lines and stops; the real time says
  // the failure.
  assert.match(tested.data.message.fr, /^Open data Le Met' joint : 11 lignes, 295 arrêts · /);
  assert.match(
    tested.data.message.fr,
    / · Open data Le Met' : l’open data du réseau Le Met' ne répond pas · /,
  );
  assert.match(tested.data.message.en, /Le Met' open data: the open data of Le Met' do not answer/);
});

test('add, list and remove stops with the buttons, beyond the three of the form', async (t) => {
  const { gladys, app } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const added = await gladys.fake.action(ACTIONS.ADD_STOP, {
    stop: 'pompidou',
    line: 'ligne L5',
  });
  assert.match(added.data.message.en, /^Stop added: Centre Pompidou Metz \(L5\)\. 3 stop\(s\)/);
  // Stored as resolved: the stop code and the route id of the L5.
  assert.deepEqual(gladys.fake.config.added_stops, [
    { stop: 'centre-pompidou-metz', line: '5', direction: '' },
  ]);
  assert.ok(
    gladys.fake.discoveredDevices.some(
      (device) => device.external_id === `${PREFIX}:stop:centre-pompidou-metz_l5`,
    ),
  );
  const snapshot = app.getSnapshot('centre-pompidou-metz_l5');
  assert.ok(snapshot.passages.length > 0);
  assert.ok(snapshot.passages.every((p) => p.lineId === '5' && p.line === 'L5'));
  const again = await gladys.fake.action(ACTIONS.ADD_STOP, {
    stop: 'Centre Pompidou Metz',
    line: 'l5',
  });
  assert.match(again.data.message.en, /already followed/);
  const unknown = await gladys.fake.action(ACTIONS.ADD_STOP, { stop: 'Nowhere' });
  assert.equal(unknown.data.message.en, 'Unknown or ambiguous: Nowhere.');
  const list = await gladys.fake.action(ACTIONS.LIST_STOPS);
  assert.equal(
    list.data.message.fr,
    '4 arrêt(s) suivi(s) :\n' +
      '1. Gare (L1 → Corchade) (formulaire, arrêt 1)\n' +
      '2. République (formulaire, arrêt 2)\n' +
      '3. Nulle part (formulaire, arrêt 3, inconnu ou ambigu)\n' +
      '4. Centre Pompidou Metz (L5)',
  );
  const inForm = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '2' });
  assert.match(inForm.data.message.en, /is stop 2 of the form/);
  const removed = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '4' });
  assert.match(removed.data.message.en, /^Stop removed: Centre Pompidou Metz \(L5\)/);
  assert.deepEqual(gladys.fake.config.added_stops, []);
  assert.equal(app.getStops().length, 2);
});
