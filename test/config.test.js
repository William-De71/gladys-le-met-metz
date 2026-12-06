import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeConfig,
  readLanguage,
  readInterval,
  parseAddedStops,
  DEFAULT_INTERVAL,
  MAX_ADDED_STOPS,
} from '../src/config.js';

test('stops, interval and language from the raw config', () => {
  const config = normalizeConfig({
    stop_1: ' République ',
    stop_1_line: 'Mettis A',
    stop_1_direction: 'Woippy St-Eloy',
    stop_2: '',
    stop_3: '18 Août',
    // The traffic lines of another form are ignored: Le Met' has no alerts.
    lines: 'L1, C12',
    interval: '30',
    language: 'de',
  });
  assert.deepEqual(config, {
    stops: [
      { slot: 1, stop: 'République', line: 'Mettis A', direction: 'Woippy St-Eloy' },
      { slot: 3, stop: '18 Août', line: '', direction: '' },
    ],
    addedStops: [],
    interval: 30,
    language: 'de',
  });
  assert.deepEqual(normalizeConfig(null), {
    stops: [],
    addedStops: [],
    interval: DEFAULT_INTERVAL,
    language: 'auto',
  });
});

test('bounds: the intervals offered, the stored language', () => {
  assert.equal(readInterval(45), DEFAULT_INTERVAL);
  assert.equal(readInterval(300), 300);
  assert.equal(readLanguage({ last_language: 'es' }, 'fr'), 'es');
  assert.equal(readLanguage({ last_language: 'español' }, 'fr'), 'fr');
  assert.equal(readLanguage(undefined, 'en'), 'en');
});

test('the stops added with the buttons follow the three of the form', () => {
  const added = [
    { stop: 'republique', line: 'A', direction: '' },
    { stop: ' woippy-chateau ', line: '3', direction: 'Woippy' },
    { stop: '', line: '4' },
    'Gare',
  ];
  const config = normalizeConfig({ stop_2: 'Gare', added_stops: added });
  assert.deepEqual(config.stops, [
    { slot: 2, stop: 'Gare', line: '', direction: '' },
    { slot: null, added: 1, stop: 'republique', line: 'A', direction: '' },
    { slot: null, added: 2, stop: 'woippy-chateau', line: '3', direction: 'Woippy' },
  ]);
  assert.equal(config.addedStops.length, 2);
  // Stored as JSON text by an older core: read the same.
  assert.deepEqual(parseAddedStops(JSON.stringify(added)), config.addedStops);
  assert.deepEqual(parseAddedStops('not json'), []);
  assert.deepEqual(parseAddedStops(undefined), []);
  const many = Array.from({ length: 20 }, (_, n) => ({ stop: `S${n}` }));
  assert.equal(parseAddedStops(many).length, MAX_ADDED_STOPS);
});
