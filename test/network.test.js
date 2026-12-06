import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  fold,
  slug,
  lineOf,
  byLine,
  groupStops,
  findLine,
  findStop,
  shortId,
  searchStops,
  gtfsDate,
  createNetwork,
  MODES,
} from '../src/network.js';
import { readGtfs } from '../src/gtfs.js';
import { createLemetClient } from '../src/lemet-api.js';
import { createStore } from '../src/store.js';
import { newDaySince } from '../src/time.js';
import {
  GTFS_ZIP,
  NOW,
  TZ,
  fakeLemet,
  makeZip,
  gtfsFiles,
  GTFS_URL,
  TRIP_UPDATES_URL,
  storePath,
  silent,
  GTFS_LAST_MODIFIED,
} from './helpers/fixtures.js';
import { fingerprint } from '../src/lemet-api.js';

const reference = await readGtfs(GTFS_ZIP);
const lines = reference.routes.map(lineOf).sort(byLine);
const stops = groupStops(reference.stops, reference.linesByStop);

test('names folded for comparisons, slugs for the ids', () => {
  assert.equal(fold('Hôpital Mercy'), 'hopital mercy');
  assert.equal(fold('St-Julien-lès-Metz'), 'st julien les metz');
  assert.equal(slug('P+R Woippy'), 'p-r-woippy');
  assert.equal(slug('Woippy St-Eloy'), 'woippy-st-eloy');
  assert.equal(gtfsDate(NOW, TZ), '20261206');
  // The short form of a GTFS id: Le Met' prefixes its platforms with "0:".
  assert.equal(shortId('0:REPPS'), 'REPPS');
  assert.equal(shortId('REPPS'), 'REPPS');
  assert.equal(shortId(''), '');
});

test("lines: route id, public name, mode and colour, in the order of Le Met'", () => {
  assert.deepEqual(
    lines.find((line) => line.name === 'L1'),
    {
      id: '1',
      name: 'L1',
      longName: 'MOULINS TOURNEBRIDE - LA CORCHADE',
      mode: MODES.BUS,
      color: '#B22E75',
      order: 3,
    },
  );
  // The METTIS: "MA" and "MB" in the GTFS, "A" and "B" on the network.
  assert.deepEqual(
    lines.find((line) => line.id === 'A'),
    {
      id: 'A',
      name: 'A',
      longName: 'BORNY / HOPITAL SCHUMAN - WOIPPY ST-ELOY',
      mode: MODES.METTIS,
      color: '#F0980F',
      order: 1,
    },
  );
  // The order of the network (route_sort_order): the METTIS, the Lianes, the
  // Citéis.
  assert.deepEqual(
    lines.map((line) => [line.name, line.mode]),
    [
      ['A', 'mettis'],
      ['B', 'mettis'],
      ['L1', 'bus'],
      ['L2', 'bus'],
      ['L3', 'bus'],
      ['L4', 'bus'],
      ['L5', 'bus'],
      ['L6', 'bus'],
      ['C12', 'bus'],
      ['C13', 'bus'],
      ['C14', 'bus'],
    ],
  );
  // Without route_sort_order: the same groups, by name; the river shuttles
  // (route type 4) are boats; any other route type is a bus.
  const plan = [
    { id: '200', shortName: 'S200', type: 3 },
    { id: 'O1', shortName: 'O1', type: 4 },
    { id: 'FCM', shortName: 'FCM', type: 3 },
    { id: 'F2', shortName: 'F2', type: 3 },
    { id: '84a', shortName: 'N84a', type: 3 },
    { id: '18', shortName: 'N18', type: 3 },
    { id: '101', shortName: 'P101', type: 3 },
    { id: '17', shortName: 'C17', type: 3 },
    { id: '12', shortName: 'C12', type: 3 },
    { id: '6', shortName: 'L6', type: 3 },
    { id: '1', shortName: 'L1', type: 3 },
    { id: 'B', shortName: 'MB', type: 3 },
    { id: 'A', shortName: 'MA', type: 3 },
    { id: 'X', shortName: 'X', type: 6 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    plan.map((line) => line.name),
    ['A', 'B', 'L1', 'L6', 'C12', 'C17', 'P101', 'N18', 'N84a', 'F2', 'S200', 'FCM', 'X', 'O1'],
  );
  assert.equal(plan.find((line) => line.id === 'X').mode, MODES.BUS);
  assert.equal(plan.find((line) => line.id === 'O1').mode, MODES.BOAT);
  // The broken "é" of a long name.
  assert.equal(
    lineOf({ id: '92', shortName: 'N92', longName: 'PELTRE > Mï¿œCLEUVES', type: 3 }).longName,
    'PELTRE > MÉCLEUVES',
  );
});

test('a line is typed the way users read it: its name first, its route id last', () => {
  const id = (typed) => findLine(lines, typed)?.id ?? null;
  // The METTIS: "A", "Mettis A", and "MA", its name in the GTFS.
  assert.equal(id('A'), 'A');
  assert.equal(id('a'), 'A');
  assert.equal(id('Mettis A'), 'A');
  assert.equal(id('METTIS B'), 'B');
  assert.equal(id('ligne A'), 'A');
  assert.equal(id('MA'), 'A');
  assert.equal(id('mb'), 'B');
  // The buses: by their name, or by their number (the route id).
  assert.equal(id('L1'), '1');
  assert.equal(id('l1'), '1');
  assert.equal(id('ligne L1'), '1');
  assert.equal(id('1'), '1');
  assert.equal(id('ligne 1'), '1');
  assert.equal(id('C12'), '12');
  assert.equal(id('bus C12'), '12');
  assert.equal(id('12'), '12');
  assert.equal(id('L5'), '5');
  // Not in the fixture, or not one line: unknown.
  assert.equal(id('N83'), null);
  assert.equal(id('P101'), null);
  assert.equal(id('Mettis'), null);
  assert.equal(id(''), null);
});

test('stops: the platforms of one name in one place, their codes and lines', () => {
  assert.equal(stops.length, 295);
  // République: the METTIS and the bays of the buses.
  assert.deepEqual(
    stops.find((stop) => stop.name === 'République'),
    {
      code: 'republique',
      name: 'République',
      ids: [
        '0:REP01',
        '0:REP02',
        '0:REPBS',
        '0:REPBW',
        '0:REPLYA',
        '0:REPLYD',
        '0:REPPS',
        '0:REPPW',
      ],
      platforms: ['REP01', 'REP02', 'REPBS', 'REPBW', 'REPLYA', 'REPLYD', 'REPPS', 'REPPW'],
      lines: ['A', 'B', '6', '1', '5', '3', '4', '2', '12'],
      lat: 49.11498,
      lon: 6.17295,
    },
  );
  // Gare: the METTIS and every bay of the buses make one stop.
  const station = stops.find((stop) => stop.name === 'Gare');
  assert.equal(station.code, 'gare');
  assert.equal(station.ids.length, 6);
  assert.ok(station.platforms.includes('GARCE'));
  assert.equal(station.lines.length, 10);
  // Centre Pompidou Metz: the METTIS and the L5.
  assert.deepEqual(stops.find((stop) => stop.name === 'Centre Pompidou Metz').lines, [
    'A',
    'B',
    '5',
  ]);
  // "Hôtel de Ville" in three towns (Marly, Montigny-lès-Metz, Woippy): three
  // stops, "-2" and "-3" in the order of their smallest platform id.
  assert.deepEqual(
    stops.filter((stop) => stop.name === 'Hôtel de Ville').map((stop) => [stop.code, stop.lines]),
    [
      ['hotel-de-ville', ['2']],
      ['hotel-de-ville-2', ['1']],
      ['hotel-de-ville-3', ['3']],
    ],
  );
  // Every code is unique.
  assert.equal(new Set(stops.map((stop) => stop.code)).size, stops.length);
  // A name in two places makes two stops, "-2" for the place of the
  // greater smallest platform id.
  const homonyms = groupStops(
    [
      { id: '0:B2', code: '', name: 'Mairie', lat: 49.1, lon: 6.17 },
      { id: '0:B1', code: '', name: 'Mairie', lat: 49.1005, lon: 6.1705 },
      { id: '0:A1', code: '', name: 'Mairie', lat: 49.15, lon: 6.15 },
      { id: '0:J1', code: '', name: 'Jussy Ste-Ruffine', lat: 0, lon: 0 },
      { id: '0:J2', code: '', name: 'Jussy - Ste-Ruffine', lat: 0, lon: 0 },
    ],
    {},
  );
  assert.deepEqual(
    homonyms.map((stop) => [stop.code, stop.ids]),
    [
      ['jussy-ste-ruffine', ['0:J1', '0:J2']],
      ['mairie', ['0:A1']],
      ['mairie-2', ['0:B1', '0:B2']],
    ],
  );
});

test('a stop is typed by its name, a few of its words or a platform id', () => {
  const name = (typed) => findStop(stops, typed)?.code ?? null;
  assert.equal(name('République'), 'republique');
  assert.equal(name('REPUBLIQUE'), 'republique');
  assert.equal(name('republique'), 'republique');
  assert.equal(name('gare'), 'gare');
  assert.equal(name('pompidou'), 'centre-pompidou-metz');
  assert.equal(name('mercy'), 'hopital-mercy');
  // A platform id, with or without its prefix, or a stop code.
  assert.equal(name('REPPS'), 'republique');
  assert.equal(name('repps'), 'republique');
  assert.equal(name('0:REPPS'), 'republique');
  assert.equal(name('GARCE'), 'gare');
  assert.equal(name('hotel-de-ville-3'), 'hotel-de-ville-3');
  // Three "Hôtel de Ville", many "St-…": the user says which.
  assert.equal(name('hotel de ville'), null);
  assert.equal(name('st'), null);
  assert.equal(name('Nulle part'), null);
  assert.equal(name(''), null);
  assert.deepEqual(
    searchStops(stops, 'gare').map((stop) => stop.name),
    ['Gare', 'Garennes'],
  );
  assert.deepEqual(
    searchStops(stops, 'hotel de ville').map((stop) => stop.code),
    ['hotel-de-ville', 'hotel-de-ville-2', 'hotel-de-ville-3'],
  );
  assert.deepEqual(searchStops(stops, '  '), []);
});

/**
 * @description A network on the fake Le Met', with its store.
 * @param {object} [options] - `{ path, clock }`.
 * @returns {Promise<object>} `{ network, api, fetch, store, clock, path }`.
 */
async function network({ path = storePath(), clock = { now: NOW } } = {}) {
  const fetch = fakeLemet();
  const api = createLemetClient({
    fetch,
    now: () => clock.now,
    gtfsUrl: GTFS_URL,
    tripUpdatesUrl: TRIP_UPDATES_URL,
  });
  const store = createStore({ path });
  await store.load();
  return {
    network: createNetwork({
      api,
      store,
      zipPath: join(dirname(path), 'le-met-metz-gtfs.zip'),
      now: () => clock.now,
      isNewDay: (since) => newDaySince(since, clock.now, TZ),
      timeZone: TZ,
      logger: silent,
    }),
    api,
    fetch,
    store,
    clock,
    path,
  };
}

test('the timetable is read once, kept with the zip, asked again with If-Modified-Since', async () => {
  const first = await network();
  assert.equal((await first.network.lines()).length, 11);
  assert.equal((await first.network.stops()).length, 295);
  await first.network.resolveStop('pompidou');
  assert.equal(first.fetch.calls.length, 1);
  assert.equal(first.store.data.network.version, GTFS_LAST_MODIFIED);
  assert.ok(existsSync(join(dirname(first.path), 'le-met-metz-gtfs.zip')));
  // A restart: the store and the zip, nothing downloaded.
  const restart = await network({ path: first.path });
  assert.equal((await restart.network.resolveLine('ligne L4')).id, '4');
  assert.equal(restart.fetch.calls.length, 0);
  // The next day (after 04:00): asked again, a 304, nothing read.
  restart.clock.now = NOW + 24 * 3600 * 1000;
  await restart.network.lines();
  assert.deepEqual(
    restart.fetch.calls.map((call) => [call.path, call.headers['if-modified-since']]),
    [[GTFS_URL, GTFS_LAST_MODIFIED]],
  );
  assert.equal(restart.api.requests.notModified, 1);
  // A new timetable is read: a line less.
  const files = gtfsFiles();
  restart.fetch.state.zip = makeZip({
    ...files,
    'routes.txt': files['routes.txt']
      .split('\n')
      .filter((line) => !line.startsWith('14,'))
      .join('\n'),
  });
  restart.fetch.state.lastModified = 'Sat, 05 Dec 2026 18:30:00 GMT';
  assert.equal((await restart.network.lines(true)).length, 10);
  assert.equal(restart.store.data.network.version, 'Sat, 05 Dec 2026 18:30:00 GMT');
  // A failure keeps what is known.
  restart.fetch.state.fail = 503;
  assert.equal((await restart.network.lines(true)).length, 10);
});

test('a server without Last-Modified: the zip compared by its SHA-1', async () => {
  const { network: net, fetch, store } = await network();
  fetch.state.lastModified = '';
  await net.lines();
  assert.equal(store.data.network.version, fingerprint(GTFS_ZIP));
});

test('without anything kept, a failure is an error', async () => {
  const { network: net, fetch } = await network();
  fetch.state.fail = 'network';
  await assert.rejects(net.lines(), { kind: 'unreachable' });
});

test('the timetable of the stops: built from the zip, kept while it holds them', async () => {
  const { network: net } = await network();
  const square = await net.resolveStop('republique');
  const station = await net.resolveStop('gare');
  const first = await net.timetable([square]);
  assert.deepEqual(first.codes, ['republique']);
  // From yesterday (by the calendar) to six days ahead.
  assert.equal(first.from, '20261205');
  assert.equal(first.to, '20261212');
  assert.ok(first.rows.length > 10);
  assert.ok(first.rows.every(([, stopId]) => square.ids.includes(stopId)));
  // Kept as is for the same stop.
  assert.equal(await net.timetable([square]), first);
  // Another stop: both.
  const both = await net.timetable([station]);
  assert.deepEqual(both.codes, ['republique', 'gare']);
  assert.equal(net.describeTimetable().stops.length, 2);
  // The lines of the stop of a platform.
  assert.deepEqual(net.linesOfPlatform('0:REPPS'), ['A', 'B', '6', '1', '5', '3', '4', '2', '12']);
  assert.equal(net.peekLine('4').name, 'L4');
  assert.equal(net.peekLine('A').mode, 'mettis');
  assert.equal(net.peekLine('12').mode, 'bus');
});
