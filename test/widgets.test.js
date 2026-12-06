// The widget contents pass the validator of the SDK (what the core would
// drop or truncate), in every language.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import {
  buildDeparturesWidget,
  messageContent,
  readCount,
  routeValue,
  BOARD_COUNT,
  WIDGETS,
} from '../src/widgets.js';
import { LANGUAGES } from '../src/i18n.js';
import { NOW, TZ, passage, fixturePassages } from './helpers/fixtures.js';

const SQUARE = await fixturePassages('République');
const GARE = await fixturePassages('Gare');
const POMPIDOU = await fixturePassages('Centre Pompidou Metz');

/**
 * @description Assert that the core would keep the content whole.
 * @param {object} content - The content.
 * @param {string} label - For the message.
 */
function assertValid(content, label) {
  assert.deepEqual(validateWidgetContent(content), [], label);
}

test("one widget only: the departures (Le Met' publishes no traffic)", () => {
  assert.deepEqual(WIDGETS, { DEPARTURES: 'departures' });
});

test('departures widget: one compact row per route, soonest first, in every language', () => {
  for (const language of LANGUAGES) {
    const content = buildDeparturesWidget({
      title: 'Gare',
      passages: GARE,
      readAt: NOW,
      count: 6,
      language,
      now: NOW,
      timeZone: TZ,
    });
    assertValid(content, language);
    const [heading, caption, status] = content.components;
    assert.equal(heading.text, 'Gare');
    assert.match(caption.text, /^Le Met' · .*13:07/);
    assert.equal(status.items.length, 6);
  }
  // The station: the METTIS and the buses of every bay, the soonest first; a
  // delay under 5 minutes keeps its row green, the L5 6 minutes late is
  // orange.
  const station = buildDeparturesWidget({
    title: 'Gare',
    passages: GARE,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    station.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['A → Woippy St-Eloy', 'À l’approche · 23 min', 'success'],
      ['L5 → Maison Neuve', 'À l’approche · 9 min', 'warning'],
      ['L1 → Moulins Tournebride', 'À l’approche · 29 min', 'success'],
      ['C14 → Marché de Borny', '2 min · 52 min', 'success'],
      ['L1 → La Corchade', '3 min · 29 min', 'success'],
      ['L3 → Woippy', '3 min · 20 min', 'success'],
    ],
  );
  // République: the L1 towards La Corchade, 5 min late on a diversion, orange.
  const square = buildDeparturesWidget({
    title: 'République',
    passages: SQUARE,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    square.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['L1 → La Corchade', '1 min · 25 min', 'warning'],
      ['B → Hôpital Mercy', '2 min · 25 min', 'success'],
      ['A → Woippy St-Eloy', '2 min · 27 min', 'success'],
      ['L5 → Maison Neuve', '2 min · 13 min', 'warning'],
      ['L1 → Moulins Tournebride', '3 min · 33 min', 'success'],
      ['L3 → Costes et Bellonte', '6 min · 23 min', 'success'],
    ],
  );
});

test('departures widget: a cancelled trip and a late one colour their row', () => {
  const passages = [
    passage({ time: '13:12', cancelled: true, trip: 'C1' }),
    passage({ time: '13:20', trip: 'C2' }),
    passage({ time: '13:10', line: 'L4', destination: 'Plappeville', delay: 6 }),
    passage({ time: '13:14', line: 'C12', destination: 'République' }),
  ].sort((a, b) => a.at - b.at);
  const content = buildDeparturesWidget({
    title: 'République',
    passages,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'troubled');
  assert.deepEqual(
    content.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['C12 → République', '6 min', 'success'],
      ['L4 → Plappeville', '8 min', 'warning'],
      ['A → Woippy St-Eloy', 'supprimé 13:12 · 12 min', 'warning'],
    ],
  );
});

test('departures widget: the two next trips, the cancellations of the hour, the colour of what is shown', () => {
  const rows = (passages) =>
    buildDeparturesWidget({
      title: 'République',
      passages: passages.sort((a, b) => a.at - b.at),
      readAt: NOW,
      count: 6,
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    }).components[2].items.map((item) => [item.label, item.value, item.color]);
  // A short destination: room for two trips and a cancellation.
  const short = (fields) => passage({ destination: 'Borny', ...fields });
  // A cancellation after the two next trips is shown: it explains the orange.
  assert.deepEqual(
    rows([
      short({ time: '13:14' }),
      short({ time: '13:24' }),
      short({ time: '13:34', cancelled: true }),
    ]),
    [['A → Borny', '6 min · 16 min · supprimé 13:34', 'warning']],
  );
  // A cancellation between two trips does not hide the second one.
  assert.deepEqual(
    rows([
      short({ time: '13:14' }),
      short({ time: '13:24', cancelled: true }),
      short({ time: '13:34' }),
    ]),
    [['A → Borny', '6 min · supprimé 13:24 · 26 min', 'warning']],
  );
  // Beyond the hour, the same service day: still two trips.
  assert.deepEqual(rows([short({ time: '14:27' }), short({ time: '14:36' })]), [
    ['A → Borny', '14:27 · 14:36', 'success'],
  ]);
  // Too long for one line: the trip after the next goes first, then the
  // latest cancellations; the next trip that runs always stays.
  const far = (fields) => passage({ destination: 'Hôpital Schuman', ...fields });
  assert.deepEqual(
    rows([
      far({ time: '13:11', cancelled: true }),
      far({ time: '13:12', cancelled: true }),
      far({ time: '13:15' }),
      far({ time: '13:29' }),
    ]),
    [['A → Hôpital Schuman', 'supprimé 13:11 · 7 min', 'warning']],
  );
  // A row cut down to its next trip is no longer orange for what it hides.
  const longest = (fields) =>
    passage({
      destination: 'Saint-Étienne-sur-Suippe / Bazancourt Gare / Isles-sur-Suippe Mairie',
      ...fields,
    });
  assert.deepEqual(
    rows([longest({ time: '13:12', cancelled: true }), longest({ time: '13:15' })]).map(
      ([, value, color]) => [value, color],
    ),
    [['7 min', 'success']],
  );
});

test('departures widget: times beyond an hour, the next days, nothing announced', () => {
  const options = { language: 'en', now: NOW, timeZone: TZ };
  const late = [passage({ time: '13:14' }), passage({ time: '13:40', realtime: false })];
  assert.equal(routeValue(late, options), '6 min · 32 min');
  // Later today on the clock stays a plain time.
  assert.equal(routeValue([passage({ time: '14:36' })], options), '14:36');
  const timetable = (time) => passage({ time, realtime: false });
  assert.equal(routeValue([timetable('23:50')], options), '23:50');
  const sunday = buildDeparturesWidget({
    title: 'Hôpital Mercy',
    passages: [timetable('28:59'), timetable('29:20')],
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(sunday, 'tomorrow');
  assert.equal(sunday.components[2].items[0].value, 'demain 04:59');
  assert.equal(routeValue([timetable('53:10')], options), 'Tue 05:10');
  const empty = buildDeparturesWidget({
    title: 'Hôpital Mercy',
    passages: [],
    readAt: NOW,
    count: 6,
    language: 'de',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(empty, 'empty');
  assert.equal(
    empty.components[1].text,
    "Keine Abfahrt angekündigt. Le Met' · aktualisiert um 13:07.",
  );
  assert.equal(empty.ttl_seconds, 300);
});

test('departures widget: several stops in one list, a row per stop then its routes', () => {
  const content = buildDeparturesWidget({
    boards: [
      {
        title: 'République',
        label: 'République',
        passages: SQUARE.filter((p) => p.lineId === 'A'),
        readAt: NOW,
      },
      {
        title: 'Centre Pompidou Metz',
        label: 'Centre Pompidou Metz',
        passages: POMPIDOU,
        readAt: NOW - 60000,
      },
      { title: 'Hôpital Mercy', label: 'Hôpital Mercy', passages: [], readAt: NOW },
    ],
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'several');
  const [heading, caption, status] = content.components;
  // Cut to the length the core keeps.
  assert.equal(heading.text, 'République · Centre Pompidou Metz · Hôp…');
  assert.equal(caption.text, "Le Met'");
  assert.equal(status.items[0].icon, 'map-pin');
  assert.equal(status.items[0].value, 'lu à 13:07');
  // Ten rows at most: each stop keeps its row, its routes share the rest.
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['République', 'lu à 13:07'],
      ['A → Woippy St-Eloy', '2 min · 27 min'],
      ['A → Borny', '10 min · 40 min'],
      ['Centre Pompidou Metz', 'lu à 13:06'],
      ['B → Hôpital Mercy', 'À l’approche · 5 min'],
      ['L5 → Maison Neuve', '7 min · 39 min'],
      ['Hôpital Mercy', 'Aucun passage annoncé'],
    ],
  );
  assert.ok(status.items.length <= 10);
});

test('messages and settings', () => {
  assertValid(messageContent('Hello'), 'message');
  assert.equal(readCount(undefined, BOARD_COUNT), BOARD_COUNT.default);
  assert.equal(readCount('99', BOARD_COUNT), BOARD_COUNT.max);
  assert.equal(readCount(0, BOARD_COUNT), BOARD_COUNT.min);
});
