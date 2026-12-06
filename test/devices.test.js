// The traps of the Gladys core that the fake Gladys does not catch
// (community feedback, thread 11005): a device is only polled with
// should_poll AND poll_frequency, every feature needs min / max / read_only /
// has_feedback, a wrong category / type pair shows no icon nor label, and a
// single invalid field rejects the whole discovery batch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';

import {
  stopKey,
  followedName,
  idsOf,
  parseExternalId,
  buildStopDevice,
  buildStopStates,
  DEVICE_TYPES,
} from '../src/device.js';
import { LANGUAGES } from '../src/i18n.js';
import { fakeGladys, NOW, TZ, passage } from './helpers/fixtures.js';

const REPUBLIQUE_A = {
  stop: { code: 'republique', name: 'République' },
  line: { id: 'A', name: 'A', mode: 'mettis' },
  direction: 'Woippy St-Eloy',
};
REPUBLIQUE_A.key = stopKey(REPUBLIQUE_A.stop, REPUBLIQUE_A.line, REPUBLIQUE_A.direction);
REPUBLIQUE_A.name = followedName(REPUBLIQUE_A);
const GARE = {
  stop: { code: 'gare', name: 'Gare' },
  line: null,
  direction: '',
};
GARE.key = stopKey(GARE.stop, null, '');
GARE.name = followedName(GARE);
// The line L5 is the route "5": the device uses its name.
const POMPIDOU_L5 = {
  stop: { code: 'centre-pompidou-metz', name: 'Centre Pompidou Metz' },
  line: { id: '5', name: 'L5', mode: 'bus' },
  direction: '',
};
POMPIDOU_L5.key = stopKey(POMPIDOU_L5.stop, POMPIDOU_L5.line, '');
POMPIDOU_L5.name = followedName(POMPIDOU_L5);
const PASSAGES = [
  passage({ time: '13:20', delay: 1 }),
  passage({ time: '13:35', delay: 0 }),
  passage({ time: '13:16', line: 'L5', destination: 'Maison Neuve' }),
];
const forStop = (list) => list.filter((entry) => entry.lineId === 'A').sort((a, b) => a.at - b.at);

const devices = (language) => [
  buildStopDevice(fakeGladys, REPUBLIQUE_A, language),
  buildStopDevice(fakeGladys, GARE, language),
  buildStopDevice(fakeGladys, POMPIDOU_L5, language),
];

// Pairs with an icon and a label in the Gladys front (front/src/utils/consts.js).
const PAIRS = [
  [DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, undefined],
  [
    DEVICE_FEATURE_CATEGORIES.DURATION,
    DEVICE_FEATURE_TYPES.DURATION.INTEGER,
    DEVICE_FEATURE_UNITS.MINUTES,
  ],
];
test('devices are never polled by Gladys: the integration has its own timer', () => {
  for (const device of devices('en')) {
    assert.equal(device.should_poll, false, device.external_id);
    assert.equal(device.poll_frequency, undefined);
  }
});

test('every feature carries min, max, read_only and has_feedback, in every language', () => {
  for (const language of LANGUAGES) {
    for (const device of devices(language)) {
      for (const feature of device.features) {
        for (const key of ['min', 'max']) {
          assert.equal(typeof feature[key], 'number', `${feature.external_id}.${key}`);
        }
        assert.ok(feature.min <= feature.max, feature.external_id);
        assert.equal(feature.read_only, true, feature.external_id);
        assert.equal(feature.has_feedback, false, feature.external_id);
        assert.ok(feature.name.length > 0 && feature.name.length <= 255);
      }
      const names = new Set(device.features.map((feature) => feature.name));
      assert.equal(names.size, device.features.length, 'every feature has its own name');
    }
  }
});

test('category / type / unit pairs known to the Gladys front, from the SDK constants', () => {
  for (const feature of devices('en').flatMap((device) => device.features)) {
    assert.ok(
      PAIRS.some(
        ([category, type, unit]) =>
          feature.category === category && feature.type === type && feature.unit === unit,
      ),
      `${feature.external_id}: ${feature.category}/${feature.type}/${feature.unit}`,
    );
  }
});

test('ids from the code of the stop, the line name and the direction; read back', () => {
  const [square, gare, pompidou] = devices('fr');
  assert.equal(square.external_id, 'ext:le-met-metz:stop:republique_a_woippy-st-eloy');
  assert.equal(square.name, "Le Met' République (A → Woippy St-Eloy)");
  assert.equal(square.model, "Le Met'");
  assert.equal(gare.external_id, 'ext:le-met-metz:stop:gare');
  assert.equal(gare.name, "Le Met' Gare");
  // The line name ("L5"), never the route id ("5").
  assert.deepEqual(
    [pompidou.external_id, pompidou.name],
    ['ext:le-met-metz:stop:centre-pompidou-metz_l5', "Le Met' Centre Pompidou Metz (L5)"],
  );
  assert.deepEqual(parseExternalId('ext:le-met-metz:stop:gare:wait'), {
    type: 'stop',
    key: 'gare',
  });
  assert.deepEqual(parseExternalId('ext:le-met-metz:stop:centre-pompidou-metz_l5'), {
    type: 'stop',
    key: 'centre-pompidou-metz_l5',
  });
  // No line device: a line id is not ours.
  assert.equal(parseExternalId('ext:le-met-metz:line:a'), null);
  assert.equal(parseExternalId('something'), null);
  // Other accents or case in the direction: the same device.
  assert.equal(stopKey(REPUBLIQUE_A.stop, REPUBLIQUE_A.line, 'WOIPPY ST ELOY'), REPUBLIQUE_A.key);
  assert.deepEqual(
    square.params.map((param) => [param.name, param.value]),
    [
      ['LEMET_STOP', 'République'],
      ['LEMET_LINE', 'A'],
      ['LEMET_DIRECTION', 'Woippy St-Eloy'],
    ],
  );
  assert.deepEqual(
    gare.params.map((param) => param.name),
    ['LEMET_STOP'],
  );
});

test('stop states: the next passage, the two waits and the delay', () => {
  const states = buildStopStates(fakeGladys, REPUBLIQUE_A, forStop(PASSAGES), {
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  const byKey = Object.fromEntries(
    states.map((s) => [s.device_feature_external_id.split(':').pop(), s.state ?? s.text]),
  );
  // 13:07:29: the METTIS of 13:20, 1 min late (13:21), then the one of 13:35.
  assert.equal(byKey.wait, 13);
  assert.equal(byKey.following, 27);
  assert.equal(byKey.delay, 1);
  assert.equal(byKey.next, 'A → Woippy St-Eloy · 13 min (+1 min de retard)');
  // An early one counts 0.
  const early = buildStopStates(
    fakeGladys,
    REPUBLIQUE_A,
    [passage({ time: '13:30', delay: -10 })],
    {
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    },
  );
  assert.equal(early.find((s) => s.device_feature_external_id.endsWith(':delay')).state, 0);
  // The timetable only: no delay published, the text says it.
  const scheduled = buildStopStates(
    fakeGladys,
    REPUBLIQUE_A,
    [passage({ time: '13:13', realtime: false })],
    { language: 'en', now: NOW, timeZone: TZ },
  );
  assert.deepEqual(
    scheduled.map((s) => s.device_feature_external_id.split(':').pop()),
    ['next', 'wait'],
  );
  assert.equal(scheduled[0].text, 'A → Woippy St-Eloy · 5 min (timetable)');
  // At 13:07, the first trip of the next service day (04:59 on the 7th) is
  // tomorrow on the clock.
  const morning = buildStopStates(
    fakeGladys,
    REPUBLIQUE_A,
    [passage({ time: '28:59', realtime: false })],
    { language: 'fr', now: NOW, timeZone: TZ },
  );
  assert.equal(morning[0].text, 'A → Woippy St-Eloy · demain 04:59 (théorique)');
  // Nothing announced: the waits are left untouched.
  const empty = buildStopStates(fakeGladys, GARE, [], { language: 'es', now: NOW });
  assert.deepEqual(
    empty.map((s) => s.text),
    ['Ningún paso anunciado'],
  );
});

test('the discovery batch and the states pass the checks of the fake host API', async (t) => {
  const gladys = createFakeGladys({});
  t.after(() => gladys.fake.shutdown());
  await gladys.connect();
  for (const language of LANGUAGES) {
    await gladys.publishDiscoveredDevices([
      buildStopDevice(gladys, REPUBLIQUE_A, language),
      buildStopDevice(gladys, POMPIDOU_L5, language),
    ]);
  }
  const [stop, other] = gladys.fake.discoveredDevices;
  await gladys.fake.deviceCreated(stop);
  await gladys.fake.deviceCreated(other);
  await gladys.publishStates(
    buildStopStates(gladys, REPUBLIQUE_A, forStop(PASSAGES), { language: 'en', now: NOW }),
  );
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, REPUBLIQUE_A.key).device, stop.external_id);
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, POMPIDOU_L5.key).device, other.external_id);
  assert.equal(gladys.fake.lastState(`${stop.external_id}:wait`), 13);
});
