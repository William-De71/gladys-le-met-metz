import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  zipEntries,
  readEntry,
  splitCsvLine,
  eachRow,
  gtfsSeconds,
  serviceDates,
  readGtfs,
  prettyName,
} from '../src/gtfs.js';
import { GTFS_ZIP, makeZip, gtfsFiles } from './helpers/fixtures.js';

test('a zip, deflated or stored, read through its central directory', async () => {
  for (const store of [false, true]) {
    const zip = makeZip({ 'a.txt': 'héllo', 'dir/b.txt': 'b' }, { store });
    const entries = zipEntries(zip);
    assert.deepEqual([...entries.keys()], ['a.txt', 'b.txt']);
    assert.equal((await readEntry(zip, entries, 'a.txt')).toString('utf8'), 'héllo');
    assert.equal(await readEntry(zip, entries, 'none.txt'), null);
  }
  assert.throws(() => zipEntries(Buffer.from('not a zip at all, not at all')), {
    kind: 'invalid',
  });
});

test('CSV: quotes, CRLF, a byte order mark', () => {
  assert.deepEqual(splitCsvLine('a,"b, c",d'), ['a', 'b, c', 'd']);
  assert.deepEqual(splitCsvLine('"say ""hi""",x'), ['say "hi"', 'x']);
  const rows = [];
  eachRow(Buffer.from('﻿id,name\r\n1,"Gare, Metz"\r\n\r\n2,REPUBLIQUE\r\n'), (row, column) =>
    rows.push([row[column('id')], row[column('name')]]),
  );
  assert.deepEqual(rows, [
    ['1', 'Gare, Metz'],
    ['2', 'REPUBLIQUE'],
  ]);
  eachRow(null, () => assert.fail('no row'));
});

test('GTFS times beyond midnight; the dates of the services', () => {
  assert.equal(gtfsSeconds('06:43:00'), 6 * 3600 + 43 * 60);
  assert.equal(gtfsSeconds('25:10:30'), 25 * 3600 + 10 * 60 + 30);
  assert.equal(gtfsSeconds('soon'), null);
  const calendar = Buffer.from(
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'WEEK,1,1,1,1,1,0,0,20261001,20261231\n',
  );
  const dates = Buffer.from(
    'service_id,date,exception_type\nWEEK,20261028,2\nSUN,20261101,1\nOLD,20250101,1\n',
  );
  assert.deepEqual(Object.fromEntries(serviceDates(calendar, dates, '20261026', '20261102')), {
    WEEK: ['20261026', '20261027', '20261029', '20261030', '20261102'],
    SUN: ['20261101'],
  });
});

test('names in capitals: title case, accents of the common words, acronyms kept', () => {
  assert.equal(prettyName('HOPITAL MERCY'), 'Hôpital Mercy');
  assert.equal(prettyName('REPUBLIQUE'), 'République');
  assert.equal(prettyName('PREFECTURE'), 'Préfecture');
  assert.equal(prettyName('POLE MULTIMODAL'), 'Pôle Multimodal');
  assert.equal(prettyName('CENTRE POMPIDOU METZ'), 'Centre Pompidou Metz');
  assert.equal(prettyName('HOTEL DE VILLE'), 'Hôtel de Ville');
  assert.equal(prettyName('P+R WOIPPY'), 'P+R Woippy');
  assert.equal(prettyName('CITE SNCF'), 'Cité SNCF');
  assert.equal(prettyName('POSTE EDF'), 'Poste EDF');
  assert.equal(prettyName("ZAC D'AUGNY"), "ZAC d'Augny");
  assert.equal(prettyName("CIMETIERE DE L'EST"), "Cimetière de l'Est");
  assert.equal(prettyName("POTIERS D'ETAIN"), "Potiers d'Étain");
  assert.equal(prettyName('ST-REMY'), 'St-Rémy');
  assert.equal(prettyName('STE-SEGOLENE'), 'Ste-Ségolène');
  assert.equal(prettyName('JUSSY - STE-RUFFINE'), 'Jussy - Ste-Ruffine');
  // Inside a place name: the small words in lower case, "les" is "lès".
  assert.equal(prettyName('GRANGE-AUX-DAMES'), 'Grange-aux-Dames');
  assert.equal(prettyName('MAGNY-AU-BOIS'), 'Magny-au-Bois');
  assert.equal(prettyName('COIN-LES-CUVRY'), 'Coin-lès-Cuvry');
  assert.equal(prettyName('POURNOY-LA-CHETIVE'), 'Pournoy-la-Chétive');
  assert.equal(prettyName("VILLERS-L'ORME"), "Villers-l'Orme");
  assert.equal(prettyName('LES ALIZES'), 'Les Alizés');
  assert.equal(prettyName('MEY LES VIGNES'), 'Mey les Vignes');
  // Road numbers, dates.
  assert.equal(prettyName('D953'), 'D953');
  assert.equal(prettyName('RD66'), 'RD66');
  assert.equal(prettyName('CROISEMENT RD6'), 'Croisement RD6');
  assert.equal(prettyName('M113A'), 'M113A');
  assert.equal(prettyName('18 AOUT'), '18 Août');
  // The broken name of the GTFS.
  assert.equal(prettyName("11Ãšme D'AVIATION"), "11ème d'Aviation");
  assert.equal(prettyName('  HOPITAL   SCHUMAN '), 'Hôpital Schuman');
  // A word holding a lower-case letter stays as written (the headsigns).
  assert.equal(prettyName('Magny - 5e'), 'Magny - 5e');
  assert.equal(prettyName('St-Julien-lès-Metz'), 'St-Julien-lès-Metz');
  assert.equal(prettyName(''), '');
});

test("the GTFS of Le Met': reference data, then the departures of some platforms", async () => {
  const reference = await readGtfs(GTFS_ZIP);
  // The routes in the order of the file, with route_sort_order; the route
  // ids are the numbers ("1" for the L1), "A" and "B" for the METTIS.
  assert.deepEqual(
    reference.routes.map((route) => [route.id, route.shortName, route.type, route.sortOrder]),
    [
      ['A', 'MA', 3, 1],
      ['B', 'MB', 3, 2],
      ['1', 'L1', 3, 3],
      ['2', 'L2', 3, 4],
      ['3', 'L3', 3, 5],
      ['4', 'L4', 3, 6],
      ['5', 'L5', 3, 7],
      ['6', 'L6', 3, 8],
      ['12', 'C12', 3, 9],
      ['13', 'C13', 3, 10],
      ['14', 'C14', 3, 11],
    ],
  );
  // The platforms only: the stations (location_type 1, "1:REPUB") are skipped.
  assert.equal(reference.stops.length, 602);
  assert.equal(reference.timetable, null);
  assert.ok(!reference.stops.some((stop) => stop.id === '1:REPUB'));
  assert.deepEqual(
    reference.stops
      .filter((stop) => stop.name === 'Gare')
      .map((stop) => stop.id)
      .sort(),
    ['0:GAR01', '0:GAR02', '0:GARCE', '0:GARCS', '0:GARGE', '0:GARGS'],
  );
  // The names in title case, with their accents.
  assert.ok(reference.stops.some((stop) => stop.name === 'République'));
  assert.ok(reference.stops.some((stop) => stop.name === 'Hôpital Mercy'));
  // République: the METTIS at REP01 / REP02; a bay of the station: its buses.
  const lines = (id) => reference.linesByStop[id];
  assert.deepEqual(lines('0:REP01'), ['A', 'B']);
  assert.deepEqual(lines('0:REPPS'), ['6', '1']);
  assert.deepEqual(lines('0:GARCE'), ['13', '12', '6', '14', '4', '1']);
  const ids = ['0:REP01', '0:REP02'];
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(ids),
    from: '20261206',
    to: '20261207',
  });
  assert.equal(timetable.rows.length, 27);
  assert.deepEqual(
    ids.map((id) => timetable.rows.filter((row) => row[1] === id).length),
    [15, 12],
  );
  // calendar_dates.txt only (calendar.txt is empty): the Sunday, then the
  // Monday morning.
  assert.deepEqual(timetable.services, {
    '2_7': ['20261206'],
    '0_1': ['20261207'],
  });
  // The headsign, written properly by Le Met'.
  assert.deepEqual(timetable.trips['2_72480106'], ['A', '2_7', 'Hôpital Schuman', 0]);
  for (const [tripId, stopId, seconds] of timetable.rows) {
    assert.ok(ids.includes(stopId));
    assert.ok(seconds >= 4.5 * 3600 && seconds <= 14.5 * 3600, `${tripId} ${seconds}`);
    const trip = timetable.trips[tripId];
    assert.ok(timetable.services[trip[1]].length > 0, tripId);
  }
  // A terminus is an arrival, never a departure: the last stop of a trip
  // (its highest stop_sequence).
  const files = gtfsFiles();
  const rows = files['stop_times.txt']
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  const tripId = rows.at(-1)[0];
  const last = rows
    .filter((row) => row[0] === tripId)
    .sort((a, b) => Number(b[4]) - Number(a[4]))[0];
  const { timetable: end } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set([last[3]]),
    from: '20261205',
    to: '20261212',
  });
  assert.ok(!end.rows.some(([id]) => id === last[0]));
});

test('on demand (pickup_type 2): never a departure', async () => {
  // Le Met' sends no call on demand today, even for its Flexo night lines: a
  // METTIS at République turned into one by hand.
  const files = gtfsFiles();
  const trip = '2_72480106';
  const onDemand = files['stop_times.txt'].replace(
    /^(2_72480106,13:24:00,13:24:00,0:REP01,13,,)0,/m,
    '$12,',
  );
  assert.notEqual(onDemand, files['stop_times.txt']);
  const stopIds = new Set(['0:REP01', '0:REP02']);
  const range = { stopIds, from: '20261206', to: '20261206' };
  const { timetable: regular } = await readGtfs(GTFS_ZIP, range);
  const { timetable } = await readGtfs(makeZip({ ...files, 'stop_times.txt': onDemand }), range);
  assert.ok(regular.rows.some(([tripId]) => tripId === trip));
  assert.ok(!timetable.rows.some(([tripId]) => tripId === trip));
  assert.equal(timetable.rows.length, regular.rows.length - 1);
});

test('headsigns: "Direction_X" loses its prefix, "Aller" / "Retour" take the last stop', async () => {
  const files = {
    'routes.txt': 'route_id,route_short_name,route_type\nR,9,3\n',
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nS1,UN,49.11,6.17\nS2,DEUX,49.12,6.17\n',
    'trips.txt':
      'route_id,service_id,trip_id,trip_headsign\nR,W,t1,Direction_Deux\nR,W,t2,Aller\nR,W,t3,\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'W,1,1,1,1,1,1,1,20261201,20261231\n',
    'stop_times.txt':
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type\n' +
      't1,08:00:00,08:00:00,S1,1,0\nt1,08:05:00,08:05:00,S2,2,0\n' +
      't2,09:00:00,09:00:00,S1,1,\nt2,09:05:00,09:05:00,S2,2,\n' +
      't3,10:00:00,10:00:00,S1,1,2\nt3,10:05:00,10:05:00,S2,2,2\n',
  };
  const zip = makeZip(files);
  const reference = await readGtfs(zip);
  assert.deepEqual(reference.linesByStop, { S1: ['R'], S2: ['R'] });
  const { timetable } = await readGtfs(zip, {
    stopIds: new Set(['S1']),
    from: '20261203',
    to: '20261203',
  });
  assert.deepEqual(
    timetable.rows.map(([tripId]) => [tripId, timetable.trips[tripId][2]]),
    [
      ['t1', 'Deux'],
      ['t2', 'Deux'],
    ],
  );
  // A line on demand everywhere is no line.
  const onDemand = await readGtfs(
    makeZip({
      ...files,
      'stop_times.txt': files['stop_times.txt'].replace(/,0\n/g, ',2\n').replace(/,\n/g, ',2\n'),
    }),
  );
  assert.deepEqual(onDemand.routes, []);
});

test('a GTFS without its files is refused', async () => {
  await assert.rejects(readGtfs(makeZip({ 'agency.txt': 'agency_id\n1\n' })), {
    kind: 'invalid',
  });
});
