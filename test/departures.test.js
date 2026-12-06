import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  directionTerms,
  serviceStart,
  indexTripUpdates,
  applyRealtime,
  buildPassages,
  minutesLeft,
  upcomingPassages,
  cancelledPassages,
  routeOf,
} from '../src/departures.js';
import { decodeFeed } from '../src/gtfs-rt.js';
import {
  NOW,
  TRIP_UPDATES,
  encodeFeed,
  paris,
  passage,
  fixturePassages,
  GTFS_ZIP,
} from './helpers/fixtures.js';
import { readGtfs } from '../src/gtfs.js';
import { groupStops } from '../src/network.js';

const MINUTE = 60 * 1000;
const index = (tripUpdates) => indexTripUpdates(decodeFeed(encodeFeed({ tripUpdates })));

test('GTFS times count from noon minus 12 hours, even when the clocks change', () => {
  assert.equal(serviceStart('20261206'), Date.parse('2026-12-05T23:00:00Z'));
  // 25 October 2026: back to winter time at 03:00. Noon minus 12 hours is
  // 01:00 summer time, not midnight.
  assert.equal(serviceStart('20261025'), Date.parse('2026-10-24T23:00:00Z'));
  // The time of the fixture is 13:07:29 of the service day of the 6th.
  assert.equal(paris('13:07:29'), NOW);
  assert.deepEqual(directionTerms('Hôpital Mercy | Université Saulcy'), [
    'hopital mercy',
    'universite saulcy',
  ]);
  assert.deepEqual(directionTerms(''), []);
});

test('real time: the estimate of the platform closest to the timetable', () => {
  const scheduled = paris('13:10');
  const at = (minutes) => (scheduled + minutes * MINUTE) / 1000;
  const REPUBLIQUE = '0:REP02';
  const GARE = '0:GAR02';
  const POMPIDOU = '0:POM02';
  const updates = index([
    {
      // A loop calls twice at one platform.
      tripId: '1',
      stops: [
        { stopId: REPUBLIQUE, sequence: 1, time: at(-40) },
        { stopId: GARE, sequence: 2, time: at(-5) },
        { stopId: REPUBLIQUE, sequence: 3, time: at(3) },
        { stopId: REPUBLIQUE, sequence: 4, time: at(2) },
      ],
    },
    { tripId: '2', cancelled: true },
    // A skipped platform (Le Met' gives it a time all the same).
    { tripId: '3', stops: [{ stopId: REPUBLIQUE, sequence: 5, time: at(1), skipped: true }] },
    // Another feed would leave out the platforms due beyond its window: the
    // platform before gives its delay to one without an estimate (Le Met'
    // sends no delay).
    {
      tripId: '4',
      stops: [
        { stopId: GARE, sequence: 1, time: at(-5) + 30, delay: 30 },
        { stopId: 'X', sequence: 2, time: at(-4) },
      ],
    },
  ]);
  assert.deepEqual(applyRealtime(updates.get('1'), REPUBLIQUE, scheduled, NOW), {
    at: scheduled + 2 * MINUTE,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  assert.equal(applyRealtime(updates.get('2'), REPUBLIQUE, scheduled, NOW).cancelled, true);
  // A cancelled trip of today says nothing of tomorrow.
  assert.equal(
    applyRealtime(updates.get('2'), REPUBLIQUE, scheduled + 24 * 60 * MINUTE, NOW).cancelled,
    false,
  );
  assert.equal(
    applyRealtime(updates.get('3'), REPUBLIQUE, scheduled + MINUTE, NOW).cancelled,
    true,
  );
  // No update, or one of another day: the timetable only.
  assert.deepEqual(applyRealtime(undefined, REPUBLIQUE, scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  assert.equal(
    applyRealtime(updates.get('1'), REPUBLIQUE, scheduled + 24 * 60 * MINUTE, NOW).realtime,
    false,
  );
  assert.deepEqual(applyRealtime(updates.get('4'), POMPIDOU, scheduled, NOW), {
    at: scheduled + 30000,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  // A platform missing from the update of the run with no delay before it,
  // due within half an hour, is passed.
  const missing = index([
    {
      tripId: '5',
      stops: [
        { stopId: GARE, sequence: 1, time: at(-6) },
        { stopId: 'X', sequence: 2, time: at(-5) },
      ],
    },
  ]);
  assert.deepEqual(applyRealtime(missing.get('5'), POMPIDOU, scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: true,
  });
  // Due later, it keeps its timetable.
  assert.deepEqual(applyRealtime(missing.get('5'), POMPIDOU, scheduled + 35 * MINUTE, NOW), {
    at: scheduled + 35 * MINUTE,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  // The run of another day (21 hours later) says nothing of it.
  assert.equal(
    applyRealtime(missing.get('5'), POMPIDOU, scheduled + 21 * 60 * MINUTE, NOW).passed,
    false,
  );
});

test('a trip not started: its first platform alone, a placeholder left out', () => {
  const scheduled = paris('13:30');
  const updates = index([
    // Le Met' sends the trips of the next hour and a half not started yet
    // with their first platform only, at its timetable.
    { tripId: 'later', stops: [{ stopId: '0:REP02', sequence: 1, time: scheduled / 1000 }] },
    // A single platform skipped, or a cancelled trip, still counts.
    {
      tripId: 'skipped',
      stops: [{ stopId: '0:REP02', sequence: 1, time: scheduled / 1000, skipped: true }],
    },
    { tripId: 'cancelled', cancelled: true },
  ]);
  assert.equal(updates.has('later'), false);
  assert.equal(updates.has('skipped'), true);
  assert.equal(updates.has('cancelled'), true);
  // Its next platforms keep their timetable: never "passed".
  assert.deepEqual(applyRealtime(updates.get('later'), '0:GAR02', scheduled + 4 * MINUTE, NOW), {
    at: scheduled + 4 * MINUTE,
    realtime: false,
    cancelled: false,
    passed: false,
  });
});

test('a diversion: platforms skipped, platforms added without stop_sequence', () => {
  const scheduled = paris('13:15:43');
  // The L1 of the fixture towards Moulins Tournebride: Bon Secours skipped at
  // its stop_sequence, and added at the head of the update, at about its
  // timetable: the bus calls there; Génie, skipped only, is not served.
  const updates = index([
    {
      tripId: 'l1',
      stops: [
        { stopId: '0:BONSEC2', time: scheduled / 1000 - 68 },
        { stopId: '0:REPPS', sequence: 23, time: paris('13:11:01') / 1000 },
        { stopId: '0:BONSEC2', sequence: 25, time: scheduled / 1000 + 1, skipped: true },
        { stopId: '0:GENIE2', sequence: 26, time: paris('13:17:40') / 1000, skipped: true },
      ],
    },
  ]);
  assert.deepEqual(applyRealtime(updates.get('l1'), '0:BONSEC2', scheduled, NOW), {
    at: scheduled - 68000,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  assert.equal(applyRealtime(updates.get('l1'), '0:GENIE2', paris('13:17'), NOW).cancelled, true);
});

test('the real feed: a time per platform, no delay, the next hour and a half', async () => {
  const updates = indexTripUpdates(decodeFeed(TRIP_UPDATES));
  // 79 trip updates, 29 of them placeholders of trips not started yet.
  assert.equal(decodeFeed(TRIP_UPDATES).tripUpdates.length, 79);
  assert.equal(updates.size, 50);
  assert.equal(updates.has('2_72480381'), false);
  // The L5 towards Maison Neuve, due at 13:05 at République: 5 min late.
  const late = updates.get('2_72457180');
  assert.deepEqual(
    late.stops.find((stop) => stop.stopId === '0:REPBW'),
    { stopId: '0:REPBW', at: 1796559015000, delay: null, skipped: false },
  );
  // Every platform from the first, those already left included.
  assert.equal(late.stops.length, 40);
  assert.equal(late.stops[0].stopId, '0:ARP309');
  // Late, it is still announced at République, where the timetable alone
  // has it gone.
  const square = await fixturePassages('République');
  const timetable = await fixturePassages('République', { realtime: false });
  const trips = (list) => list.map((p) => p.trip.split('@')[0]);
  assert.ok(trips(square).includes('2_72457180'));
  assert.ok(!trips(timetable).includes('2_72457180'));
  assert.equal(square.length, timetable.length + 2);
  assert.ok(timetable.every((p) => !p.realtime && p.delay === 0));
  const l5 = square.find((p) => p.trip.startsWith('2_72457180@'));
  assert.deepEqual([l5.realtime, l5.delay, l5.at - l5.scheduled], [true, 5, 315000]);
  // The METTIS A of 13:29:49 at Centre Pompidou Metz, not started yet: the
  // timetable only.
  const mettis = (await fixturePassages('Centre Pompidou Metz')).find((p) =>
    p.trip.startsWith('2_72480381@'),
  );
  assert.deepEqual([mettis.realtime, mettis.at], [false, paris('13:29:49')]);
});

test('the passages of a real stop: timetable, real time, filters', async () => {
  const station = await fixturePassages('Gare');
  assert.equal(station.length, 63);
  assert.ok(station.every((p, i) => i === 0 || station[i - 1].at <= p.at));
  // The delay is the estimate minus the timetable.
  assert.deepEqual(
    station
      .slice(0, 4)
      .map((p) => [p.line, p.destination, p.realtime, p.delay, minutesLeft(p, NOW)]),
    [
      ['A', 'Woippy St-Eloy', true, -1, 0],
      ['L5', 'Maison Neuve', true, 6, 0],
      ['L1', 'Moulins Tournebride', true, 0, 0],
      ['C14', 'Marché de Borny', true, 2, 2],
    ],
  );
  // Every bay of the station: the METTIS A and B and 8 bus lines.
  assert.equal(new Set(station.map((p) => p.line)).size, 10);
  assert.ok(station.every((p) => p.at > NOW - 30000 && p.at <= NOW + 24 * 60 * MINUTE));
  const routes = Map.groupBy(station, routeOf);
  assert.ok([...routes.values()].every((list) => list.length <= 8));
  // The diversion of the afternoon: three buses skip Gare.
  assert.deepEqual(
    cancelledPassages(station, NOW).map((p) => [p.trip.split('@')[0], p.line, p.destination]),
    [
      ['2_72265141', 'C13', 'Costes et Bellonte'],
      ['2_71829706', 'C14', 'Moulins Mairie'],
      ['2_71829783', 'C12', 'République'],
    ],
  );
  // Filters: the METTIS A towards Woippy at République, the L1 both ways at
  // Gare.
  const mettis = await fixturePassages('République', { lineId: 'A', direction: 'woippy' });
  assert.deepEqual(
    mettis.map((p) => [p.trip.split('@')[0], p.realtime, p.delay]),
    [
      ['2_72480139', true, -2],
      ['2_72480381', false, 0],
      ['2_72480156', false, 0],
      ['2_72480382', false, 0],
      ['2_72480140', false, 0],
    ],
  );
  const lineL1 = await fixturePassages('Gare', { lineId: '1' });
  assert.deepEqual(
    lineL1.map((p) => [p.destination, p.realtime, p.delay]),
    [
      ['Moulins Tournebride', true, 0],
      ['La Corchade', true, 3],
      ['La Corchade', true, -1],
      ['Moulins Tournebride', true, -1],
      ['La Corchade', true, 0],
      ['Moulins Tournebride', true, 0],
    ],
  );
  assert.deepEqual(buildPassages({ timetable: null, stop: { ids: [] }, now: NOW }), []);
});

test('a line silent for three hours: its first departure of the next 24 hours', async () => {
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find(
    (s) => s.name === 'Centre Pompidou Metz',
  );
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261205',
    to: '20261212',
  });
  // Sunday 20:00 (the fixture holds no evening): the first buses of Monday,
  // one per line and destination.
  const list = buildPassages({ timetable, stop, now: paris('20:00') });
  assert.deepEqual(
    list.map((p) => [p.line, p.destination, p.trip, p.realtime, p.at]),
    [
      ['A', 'Hôpital Schuman', '0_11832960@20261207', false, paris('29:02:14')],
      ['5', 'Maison Neuve', '0_12083216@20261207', false, paris('29:21:23')],
      ['5', 'Magny - 5f', '0_12083132@20261207', false, paris('29:22:20')],
      ['B', 'Hôpital Mercy', '0_11832398@20261207', false, paris('29:26:14')],
      ['A', 'Woippy St-Eloy', '0_11833119@20261207', false, paris('29:35:49')],
      ['A', 'Borny', '0_11833013@20261207', false, paris('29:42:14')],
      ['5', 'Magny - 5e', '0_12083175@20261207', false, paris('29:42:20')],
    ],
  );
});

test('a trip with every platform skipped or cancelled: a cancelled passage', async () => {
  // Nothing is cancelled at République in the feed of the fixture: the
  // METTIS A towards Woippy of 13:12 turned into a cancelled trip, the one of
  // 13:20 with its platform skipped, by hand.
  const list = (await fixturePassages('République')).filter((p) => p.lineId === 'A');
  assert.equal(cancelledPassages(list, NOW).length, 0);
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find(
    (s) => s.name === 'République',
  );
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261205',
    to: '20261212',
  });
  const realtime = index([
    { tripId: '2_72480139', cancelled: true },
    {
      tripId: '2_72480381',
      stops: [{ stopId: '0:REP02', sequence: 13, time: paris('13:35') / 1000, skipped: true }],
    },
  ]);
  const passages = buildPassages({ timetable, stop, realtime, now: NOW, lineId: 'A' });
  assert.deepEqual(
    cancelledPassages(passages, NOW).map((p) => [p.trip.split('@')[0], p.destination, p.realtime]),
    [
      ['2_72480139', 'Woippy St-Eloy', false],
      ['2_72480381', 'Woippy St-Eloy', false],
    ],
  );
  assert.equal(upcomingPassages(passages, NOW).length, passages.length - 2);
});

test('an early vehicle gone from the platform is not announced', () => {
  const REPUBLIQUE = '0:REP02';
  const timetable = {
    services: { W: ['20261206'] },
    trips: {
      t1: ['A', 'W', 'Woippy St-Eloy', 0],
      t2: ['A', 'W', 'Woippy St-Eloy', 0],
    },
    rows: [
      ['t1', REPUBLIQUE, (13 * 60 + 9) * 60],
      ['t2', REPUBLIQUE, (13 * 60 + 23) * 60],
    ],
  };
  const realtime = index([
    // t1 is ahead of its time: République is already left (its estimate in
    // the past).
    {
      tripId: 't1',
      stops: [
        { stopId: '0:GAR02', sequence: 12, time: NOW / 1000 - 120 },
        { stopId: REPUBLIQUE, sequence: 13, time: NOW / 1000 - 60 },
      ],
    },
    {
      tripId: 't2',
      stops: [
        { stopId: '0:GAR02', sequence: 12, time: (NOW + 14 * MINUTE) / 1000 },
        { stopId: REPUBLIQUE, sequence: 13, time: (NOW + 16 * MINUTE) / 1000 - 29 },
      ],
    },
  ]);
  const list = buildPassages({ timetable, stop: { ids: [REPUBLIQUE] }, realtime, now: NOW });
  assert.deepEqual(
    list.map((p) => [p.trip, p.realtime, p.delay]),
    [['t2@20261206', true, 0]],
  );
  // Without real time, the timetable.
  assert.equal(buildPassages({ timetable, stop: { ids: [REPUBLIQUE] }, now: NOW }).length, 2);
});

test('a trip leaving from two platforms of one stop is listed once', () => {
  const timetable = {
    services: { W: ['20261206'] },
    trips: { t1: ['4', 'W', 'Plappeville', 0] },
    rows: [
      ['t1', '0:REPPW', (13 * 60 + 10) * 60],
      ['t1', '0:REPBW', (13 * 60 + 12) * 60],
    ],
  };
  const list = buildPassages({
    timetable,
    stop: { ids: ['0:REPPW', '0:REPBW'] },
    now: NOW,
    lineName: (id) => `L${id}`,
  });
  assert.deepEqual(
    list.map((p) => [p.line, p.platform]),
    [['L4', '0:REPBW']],
  );
});

test('waits, the passages to come, the cancelled ones', () => {
  const list = [
    passage({ time: '13:06:30' }),
    passage({ time: '13:15', cancelled: true }),
    passage({ time: '13:19' }),
  ];
  assert.equal(minutesLeft(list[2], NOW), 11);
  assert.equal(minutesLeft(list[0], NOW), 0);
  assert.deepEqual(
    upcomingPassages(list, NOW).map((p) => p.trip),
    ['A-13:19'],
  );
  assert.deepEqual(
    cancelledPassages(list, NOW).map((p) => p.trip),
    ['A-13:15'],
  );
  assert.equal(routeOf(list[0]), 'A|woippy st eloy');
  assert.equal(passage({ line: 'L1' }).lineId, '1');
  assert.equal(passage({ line: 'C12' }).lineId, '12');
});
