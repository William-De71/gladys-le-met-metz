// Scene triggers fire once per transition, with flat payloads within the
// limits of the core; scene actions return their declared outputs only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  detectReminders,
  detectCancellations,
  reminderData,
  cancelledData,
  nextDeparturesOutputs,
  pick,
  tolerance,
  TRIGGERS,
  REMINDER_MINUTES,
  NEXT_DEPARTURES_OUTPUTS,
} from '../src/events.js';
import { LANGUAGES } from '../src/i18n.js';
import { NOW, TZ, passage, fixturePassages } from './helpers/fixtures.js';

const manifest = JSON.parse(
  readFileSync(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const FOLLOWED = {
  name: 'République (A → Woippy St-Eloy)',
  deviceId: 'ext:le-met-metz:stop:republique_a_woippy-st-eloy',
  stop: { code: 'republique', name: 'République' },
};
const MINUTE = 60 * 1000;

/**
 * @description Assert that event data is flat and within the limits of the core.
 * @param {object} data - The data.
 * @param {string} key - The trigger key.
 */
function assertPayload(data, key) {
  const trigger = manifest.scene_triggers.find((entry) => entry.key === key);
  assert.ok(trigger, key);
  assert.ok(Object.keys(data).length <= 30);
  for (const [name, value] of Object.entries(data)) {
    assert.ok(
      value === null || ['string', 'number', 'boolean'].includes(typeof value),
      `${key}.${name}`,
    );
    if (typeof value === 'string') {
      assert.ok(value.length <= 1000, `${key}.${name}`);
    }
  }
  // Every variable is in the data, and every field filters a key of it.
  for (const variable of trigger.variables) {
    assert.ok(variable.key in data, `${key}: variable ${variable.key}`);
  }
  for (const field of trigger.fields) {
    assert.ok(field.key in data, `${key}: field ${field.key}`);
  }
}

test('only the two triggers of the stops are declared', () => {
  assert.deepEqual(
    manifest.scene_triggers.map((trigger) => trigger.key),
    [TRIGGERS.DEPARTURE_SOON, TRIGGERS.DEPARTURE_CANCELLED],
  );
  assert.deepEqual(Object.values(TRIGGERS), ['departure_soon', 'departure_cancelled']);
});

test('reminders: once per passage and mark, never on the first reading', () => {
  // 13:12:09 in Paris: 4 min 40 s after 13:07:29.
  const trip = '2_72480139@20261206';
  const passages = [passage({ time: '13:12:09', trip })];
  // First reading of the stop: a baseline.
  const first = detectReminders({ passages, fired: undefined, now: NOW });
  assert.deepEqual(first.due, []);
  assert.equal(first.fired.length, 1);
  // 4 min 40 s before: the 5-minute mark, once.
  const memory = detectReminders({ passages, fired: [], now: NOW });
  assert.deepEqual(
    memory.due.map((entry) => entry.mark),
    [5],
  );
  const again = detectReminders({ passages, fired: memory.fired, now: NOW + 10000 });
  assert.deepEqual(again.due, []);
  // The same trip announced later (a delay) is the same passage: no new 5.
  const later = [passage({ time: '13:12:09', delay: 1, trip })];
  assert.deepEqual(detectReminders({ passages: later, fired: memory.fired, now: NOW }).due, []);
  // Old reminders are forgotten.
  const forgotten = detectReminders({ passages: [], fired: memory.fired, now: NOW + 20 * MINUTE });
  assert.deepEqual(forgotten.fired, []);
  assert.deepEqual(REMINDER_MINUTES.map(tolerance), [1, 1, 1.5, 3, 3, 3]);
});

test('cancellations: once per trip, within the hour, never on the first reading', () => {
  const passages = [
    passage({ time: '13:18', cancelled: true, trip: 'C1' }),
    passage({ time: '14:22', cancelled: true, trip: 'C2' }),
    passage({ time: '13:23', trip: 'C3' }),
  ];
  assert.deepEqual(detectCancellations({ passages, known: undefined, now: NOW }).due, []);
  const first = detectCancellations({ passages, known: [], now: NOW });
  assert.deepEqual(
    first.due.map((entry) => entry.trip),
    ['C1'],
  );
  assert.deepEqual(detectCancellations({ passages, known: first.known, now: NOW }).due, []);
  for (const language of LANGUAGES) {
    assertPayload(
      cancelledData(FOLLOWED, first.due[0], { language, timeZone: TZ }),
      TRIGGERS.DEPARTURE_CANCELLED,
    );
  }
  assert.equal(
    cancelledData(FOLLOWED, first.due[0], { language: 'fr', timeZone: TZ }).summary,
    'Le METTIS A de 13:18 vers Woippy St-Eloy à République est supprimé.',
  );
});

test('the real reading: the diversion at Gare, nothing elsewhere', async () => {
  for (const [name, code] of [
    ['République', 'republique'],
    ['Centre Pompidou Metz', 'centre-pompidou-metz'],
  ]) {
    const passages = await fixturePassages(name);
    assert.ok(passages.length > 10, name);
    const { due, known } = detectCancellations({ passages, known: [], now: NOW });
    assert.deepEqual(due, [], code);
    assert.deepEqual(known, [], code);
  }
  // Three buses skip Gare this afternoon: the two of the next hour are
  // reported (the C12 of 14:16 later), never at the first reading.
  const passages = await fixturePassages('Gare');
  assert.deepEqual(detectCancellations({ passages, known: undefined, now: NOW }).due, []);
  const { due } = detectCancellations({ passages, known: [], now: NOW });
  assert.deepEqual(
    due.map((entry) => [entry.trip.split('@')[0], entry.line]),
    [
      ['2_72265141', 'C13'],
      ['2_71829706', 'C14'],
    ],
  );
});

test('departure soon: a flat payload, its summary in every language', () => {
  const late = passage({ time: '13:13', delay: 3 });
  for (const language of LANGUAGES) {
    const data = reminderData(FOLLOWED, late, 5, { language, timeZone: TZ });
    assertPayload(data, TRIGGERS.DEPARTURE_SOON);
    assert.equal(data.minutes, '5');
    assert.equal(data.time, '13:16');
    assert.equal(data.delay_minutes, 3);
  }
  assert.equal(
    reminderData(FOLLOWED, late, 5, { language: 'fr', timeZone: TZ }).summary,
    'METTIS A vers Woippy St-Eloy passe à République dans 5 min (13:16, 3 min de retard).',
  );
  assert.equal(
    reminderData(FOLLOWED, passage({ time: '13:13' }), 5, { language: 'en', timeZone: TZ }).summary,
    'METTIS A towards Woippy St-Eloy leaves République in 5 min (13:13).',
  );
});

test('scene action outputs: declared keys only, flat values', () => {
  const declared = (key) =>
    manifest.scene_actions.find((action) => action.key === key).outputs.map((output) => output.key);
  assert.deepEqual(
    manifest.scene_actions.map((action) => action.key),
    ['get_next_departures'],
  );
  assert.deepEqual(NEXT_DEPARTURES_OUTPUTS, declared('get_next_departures'));
  const passages = [
    passage({ time: '13:14', delay: 2 }),
    passage({ time: '13:29', realtime: false }),
  ];
  const next = pick(
    nextDeparturesOutputs({ followed: FOLLOWED, passages, now: NOW, language: 'en', timeZone: TZ }),
    NEXT_DEPARTURES_OUTPUTS,
  );
  assert.deepEqual(
    [
      next.found,
      next.line,
      next.minutes,
      next.time,
      next.realtime,
      next.delay_minutes,
      next.following_minutes,
    ],
    [true, 'A', 8, '13:16', true, 2, 21],
  );
  assert.equal(
    next.summary,
    'Next passage at République: METTIS A towards Woippy St-Eloy in 8 min. The following one in 21 min.',
  );
  const none = nextDeparturesOutputs({
    followed: FOLLOWED,
    passages: [],
    now: NOW,
    language: 'en',
    timeZone: TZ,
  });
  assert.deepEqual([none.found, none.minutes, none.time, none.realtime], [false, -1, '', false]);
  assert.equal(none.summary, 'No passage announced at République.');
  for (const value of Object.values(next)) {
    assert.ok(['string', 'number', 'boolean'].includes(typeof value));
  }
});
