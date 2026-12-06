import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeFeed, readVarint } from '../src/gtfs-rt.js';
import { TRIP_UPDATES, NOW, encodeFeed, varint } from './helpers/fixtures.js';

test('varints, negative ones on 64 bits', () => {
  assert.deepEqual(readVarint(varint(300), 0), [300n, 2]);
  assert.equal(BigInt.asIntN(64, readVarint(varint(-44), 0)[0]), -44n);
  assert.throws(() => readVarint(Buffer.from([0x80]), 0), { kind: 'invalid' });
});

test("the real trip updates of Le Met'", () => {
  const feed = decodeFeed(TRIP_UPDATES);
  // The trip updates and the time of the fixture are one reading.
  assert.equal(feed.timestamp, NOW / 1000);
  assert.equal(feed.tripUpdates.length, 79);
  assert.deepEqual(feed.alerts, []);
  const [first] = feed.tripUpdates;
  // No start date; the route and the direction always.
  assert.deepEqual(
    [first.tripId, first.routeId, first.directionId, first.startDate],
    ['2_72480234', 'B', 0, ''],
  );
  assert.ok(feed.tripUpdates.every((update) => update.startDate === ''));
  assert.ok(feed.tripUpdates.every((update) => update.directionId !== null));
  // A time on every event, never a delay; no trip cancelled, but platforms
  // skipped (a diversion around Génie and Bon Secours, Gare skipped by three
  // buses) and platforms added without stop_sequence.
  const events = feed.tripUpdates.flatMap((update) =>
    update.stops.flatMap((stop) => [stop.arrival, stop.departure].filter(Boolean)),
  );
  assert.equal(events.length, 3349);
  assert.ok(events.every((event) => event.delay === null && Number.isFinite(event.time)));
  assert.ok(feed.tripUpdates.every((update) => !update.cancelled));
  const stops = feed.tripUpdates.flatMap((update) => update.stops);
  assert.equal(stops.filter((stop) => stop.skipped).length, 40);
  assert.equal(stops.filter((stop) => stop.sequence === null).length, 30);
  // A skipped platform keeps its time.
  assert.deepEqual(
    stops.find((stop) => stop.skipped),
    {
      sequence: 25,
      stopId: '0:BONSEC2',
      arrival: { delay: null, time: 1796559344 },
      departure: { delay: null, time: 1796559344 },
      skipped: true,
      noData: false,
    },
  );
  // A trip not started yet: its first platform alone, a departure.
  assert.deepEqual(first.stops, [
    {
      sequence: 1,
      stopId: '0:CTU01',
      arrival: null,
      departure: { delay: null, time: 1796560560 },
      skipped: false,
      noData: false,
    },
  ]);
});

test('cancelled trips, skipped stops, effects; garbage refused', () => {
  const feed = decodeFeed(
    encodeFeed({
      tripUpdates: [
        { tripId: '1', routeId: 'A', cancelled: true },
        {
          tripId: '2',
          routeId: '4',
          directionId: 1,
          startDate: '20261206',
          stops: [
            { stopId: '0:REP02', time: 1796557000, delay: -30 },
            { stopId: '0:REP01', skipped: true },
          ],
        },
      ],
      alerts: [
        {
          id: 'a',
          routeIds: ['12'],
          stopIds: ['0:REP02'],
          effect: 1,
          url: 'https://x.fr',
        },
      ],
    }),
  );
  assert.equal(feed.tripUpdates[0].cancelled, true);
  const [arrival, skipped] = feed.tripUpdates[1].stops;
  assert.deepEqual(arrival.departure, { delay: -30, time: 1796557000 });
  assert.equal(feed.tripUpdates[1].startDate, '20261206');
  assert.equal(skipped.skipped, true);
  assert.equal(feed.tripUpdates[1].directionId, 1);
  assert.deepEqual(
    [feed.alerts[0].effect, feed.alerts[0].stopIds, feed.alerts[0].url],
    [1, ['0:REP02'], 'https://x.fr'],
  );
  assert.throws(() => decodeFeed(Buffer.from('<html>Bad Gateway</html>')), { kind: 'invalid' });
  assert.throws(() => decodeFeed(Buffer.alloc(0)), { kind: 'invalid' });
});
