# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** for Le Met', the buses of the
Eurométropole de Metz, the METTIS A and B included (run by the SEMOP TEM,
Keolis): a Node.js service (Node 22+, ESM, no build step) that runs in its own
sandboxed Docker container and talks to Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It reads the official open data of Le Met' (no
key, Licence Ouverte 2.0): the timetable (GTFS zip of `data.lemet.fr`, 8.9 MB,
kept in /data, asked again daily with If-Modified-Since: 304 when unchanged)
and the GTFS-RT trip updates of the whole network
(`proxy.transport.data.gouv.fr/resource/lemet-metz-gtfs-rt-trip-update`,
50-75 KB, one request for every followed stop). The service alerts feed of Le
Met' has never held an alert: the integration has no traffic part. The
passages of the followed stops — three in the form, up to 10 more added with
the "Add a stop" button — come from the timetable corrected by the real time.
Transport: cloud only.
Dataset: https://transport.data.gouv.fr/datasets/fichiers-gtfs-eurometropole-de-metz

## Commands

```bash
npm install
npm test                                  # node --test, the built-in runner
node --test test/widgets.test.js          # one file
DEBUG=gladys-integration-sdk npm test     # with the SDK debug logs
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run format                            # Prettier, fix in place
npx github:GladysAssistant/integration-store . --skip-image-check   # store checks
scripts/build-cover.sh                    # cover.jpg from docs/assets/cover.svg
docs/illustrations/render.sh              # docs/assets/widgets.<lang>.png
node .github/scripts/release.mjs next     # the version the next release would get
```

## Architecture

```
index.js                SDK wiring only (new GladysIntegration + createApp)
src/app.js              every handler, registered before connect(); the timers
src/lemet-api.js        HTTP client of the open data of Le Met': GTFS (If-Modified-Since), trip updates, errors
src/gtfs.js             the GTFS zip (central directory + zlib, stop_times streamed) and its CSV
src/gtfs-rt.js          a GTFS Realtime (Protocol Buffers) decoder, without dependency
src/network.js          lines (METTIS, bus, boat), stops (platforms of one name in one place), the timetable
src/departures.js       timetable + trip updates -> passages (real time, delay, cancelled)
src/events.js           scene trigger transitions, payloads, scene action outputs
src/device.js           the stop devices and their states
src/widgets.js          the departures dashboard widget
src/store.js            /data/le-met-metz.json: network, `seen` (the zip: /data/le-met-metz-gtfs.zip)
src/time.js             Paris wall-clock times, times of day (TZ), the service day
src/config.js           configuration (three stops + `added_stops`, interval, language)
src/i18n.js             runtime texts, en / fr / de / es
gladys-assistant-integration.json   manifest
docs/{en,fr,de,es}.md   user documentation, re-hosted by the store
docs/illustrations/     generated widget images (render.sh, gen.mjs, render.js)
test/fixtures/          real open data of Le Met', reduced (Licence Ouverte 2.0): GTFS files, one feed
test/helpers/           the fake Le Met': a zip writer, a GTFS-RT encoder, fetch
.github/scripts/release.mjs         version, changelog, bump (tested in test/)
```

## Rules

- **External ids are forever**, and so is every key users store: device and
  feature external ids (`stop:<stop code>_<line name>_<direction>`, e.g.
  `stop:republique_a_woippy-st-eloy`; the stop code is the slug of the stop
  name, another place of the same slug gets "-2", "-3"… in the order of its
  smallest platform id: "hotel-de-ville" (Marly), "hotel-de-ville-2"
  (Montigny-lès-Metz), "hotel-de-ville-3" (Woippy)), feature `category` /
  `type` / `unit` / `min` / `max` / `step`, the keys of `config_schema`,
  `actions`, the widget and its settings, scene triggers (fields, options,
  variables) and scene actions (fields, outputs), and the internal config
  keys `added_stops` (`[{ stop, line, direction }]`, stored as stop codes and
  route ids) and `last_language`. `test/structure.test.js` compares them to
  `test/fixtures/discovery.baseline.json`: never update the baseline to make
  a test pass without a documented migration.
- **Category / type pairs.** The next passage is `text` / `text`, the waits
  and the delay `duration` / `integer` in minutes (0-180, 0-120). Without a
  passage the waits are not published (a 0 would announce a bus now); without
  real time the delay is not published.
- **`should_poll` stays false**: the integration reads on its own timer — the
  trip updates of the network in ONE request for every followed stop every
  `interval` (30 s to 5 min, 1 min by default; 10 min while no stop announces
  anything in the next half hour); the timetable daily after 04:00
  (If-Modified-Since: the 8.9 MB zip only when it changed). A widget or a scene action reuses a
  reading of less than 90 s.
- **Memory.** The container has 256 MB: stop_times.txt (46 MB and 887 000
  rows inflated, from an 8.9 MB zip, about one month of service) is inflated as a stream and scanned line
  by line, never held whole, and only the rows of the followed platforms are
  kept; the heap is bounded in the Dockerfile (measure a real reading:
  `docker run -m 256m`). The timetable of the stops lives in memory only
  (eight service days), rebuilt from the zip each day and when a stop is
  added.
- **Times.** GTFS times count from the noon of the service day in Paris minus
  12 hours (`serviceStart()`), beyond 24:00 after midnight; GTFS-RT times are
  Unix seconds. Never parse a GTFS time as a wall-clock time.
- **Real time.** A trip update is matched by trip id (the GTFS and the
  GTFS-RT share them, e.g. `2_72480139`), a platform by its id (`0:REP02`)
  and the estimate closest to the timetable (a loop calls twice at a
  platform). Le Met' sends no start_date (the service day is the one whose
  timetable is closest, within `MATCH_MS`) and no delay: a `time` on every
  platform, the delay is the estimate minus the timetable. It sends the buses
  under way over the next hour and a half, each with all its platforms from
  stop_sequence 1 (those already left included), and the trips not started
  yet with their first platform alone at its timetable: such a placeholder
  (one platform, not skipped, no delay, trip not cancelled) is left out in
  `indexTripUpdates()`, the trip keeps its timetable — never "passed". A
  diversion skips platforms (SKIPPED, with a time) and adds, at the head of
  the update and without stop_sequence, the platforms served instead,
  sometimes the skipped one itself: a platform with a non-skipped estimate
  is served. A platform missing with no delay before it would be `passed`
  only when due within `PASSED_MS` (30 min). A cancelled trip or a skipped
  platform (dozens a day: the reading of the fixtures, 2026-12-06, has three
  buses skipping Gare) is a cancelled passage (left out of the waits, shown
  in the widget, fired once by `departure_cancelled`). Without a trip update,
  the timetable only (say it: "(timetable)"). Never invent a delay.
- **No traffic.** The alert feed of Le Met'
  (`lemet-metz-gtfs-rt-service-alert`) has never held an alert (no feature on
  transport.data.gouv.fr): no line device, no traffic widget, no line
  trigger. Do not add one from the website lemet.fr without the maintainer's
  decision.
- **Lines and headsigns.** Route types 3 bus (the METTIS too), 4 the river
  shuttles O1 and O2 (summer only, `boat`). Le Met' sends
  `route_sort_order`: the lists keep it (`busRank()` is the fallback: METTIS,
  L, C, P, N, F, O, S). The METTIS are named "MA" and "MB" in the GTFS and
  read "A" and "B" (mode `mettis`; "MA", "Mettis A" still find them); in a
  sentence they are "METTIS A" (`spokenLine()`). The route ids are the
  numbers ("1" for the L1, "12" for the C12, "84a" for the N84a): a typed
  line is looked for by name first, by route id last, so "1" and "ligne 1"
  find the L1 (the added stops store route ids). Devices use the line name
  ("L1"), never the route id. A call with pickup_type 2 (on demand; Le Met'
  sends none today, even for the Flexo) is never a departure. The stop names
  come in capitals without accents ("HOPITAL MERCY"): `prettyName()`
  (gtfs.js) writes them in title case, keeps the acronyms (SNCF, EDF, ZAC,
  P+R…) and road numbers (D953, RD66), puts the small words of a place name
  in lower case ("Grange-aux-Dames", "Coin-lès-Cuvry": a "les" inside is
  "lès") and gives the words of its `ACCENTS` map their accents back (taken
  from the headsigns, which Le Met' writes properly); one name is broken
  ("11Ãšme D'AVIATION", fixed by `BROKEN`). A word may be added there at any
  time (the ids are slugs of folded names). The platforms are "0:REPPS"
  (shown without "0:"), the stations "1:REPUB" (location_type 1) are
  skipped; platforms are grouped by name within 500 m (1 090 platforms, 546
  stops).
- **Events once.** `seen` (in /data) remembers the reminders fired and the
  cancellations reported per stop. The first reading of a stop is a
  baseline: nothing fires. A scene action or a widget never fires an event.
- **Data licence.** Licence Ouverte 2.0: keep "Le Met'" and the time of the
  reading visible in the widget, and the credit (Le Met', Eurométropole de
  Metz) in the README, the docs and NOTICE.
- **The container rootfs is read-only.** Write only under `/data`.
- **Four languages.** Every user-facing text (manifest, runtime messages in
  `src/i18n.js`, `docs/*.md`, README) exists in English, French, German and
  Spanish. `test/i18n.test.js` checks it. Names of stops and destinations stay
  in French.
- **Widget images.** After any change to the content of a widget, run
  `docs/illustrations/render.sh` again and look at the four PNG files.
- **Versions belong to the Release workflow**: never edit `version` in
  `package.json`, the lockfile or the manifest, nor the `docker_image` tag.
  The version stays below 1.0.0 until the maintainer runs the Release workflow
  with `release-as: 1.0.0`.
- **Changelog.** Never edit CHANGELOG.md by hand, it is generated at the
  release. Write the PR title as the line the user will read.
- **Commits and PR titles** follow Conventional Commits, in English: `feat` ->
  minor, `fix` / `perf` -> patch, `!` or `BREAKING CHANGE:` -> major (minor
  below 1.0.0); `docs`, `chore`, `ci`, `test`, `style`, `refactor`, `build`
  release nothing.
- **Manifest.** Texts are objects `{ "en", "fr", "de", "es" }`; the catalog
  `description` holds 10 to 100 characters per language; the file stays under
  100 KB. `gladys_version` is `>=5.3.0` (widgets, scene triggers, catalog
  `keywords` and `countries`). Transport: `["cloud"]`. No permission, no
  secret.
- **Forum drafts** (`.github/forum-*.md`) are never committed.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network (the fake API of
  `test/helpers/fixtures.js`).
