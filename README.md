# Gladys Le Met' Metz

**English** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Español](README.es.md)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/William-De71/gladys-le-met-metz?sort=semver)](https://github.com/William-De71/gladys-le-met-metz/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/William-De71/gladys-le-met-metz/release.yml?branch=main&label=CI)](https://github.com/William-De71/gladys-le-met-metz/actions/workflows/release.yml)
[![Gladys](https://img.shields.io/badge/Gladys-%E2%89%A5%205.3.0-2f6fb5)](https://gladysassistant.com)

![Le Met' Metz for Gladys Assistant](cover.jpg)

External [Gladys Assistant](https://gladysassistant.com) integration for the **Le Met' network**, the buses of Metz, the METTIS included: the next departures at your stops, corrected in real time, with their delay, the cancelled trips and the stops not served, with scenes and a dashboard widget. It reads the official open data of Le Met' (GTFS and GTFS-RT), with no account and no key.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

> Community integration, not affiliated with nor endorsed by Le Met' or the Eurométropole de Metz.

## Features

- **One device per followed stop** (three in the form, up to 10 more with the **Add a stop** button), typed by its name or a platform id, and filtered by **line** and **direction**: next departure, wait of the next two departures, delay of the next one.
- **Real time**: the estimated time Le Met' gives for the buses under way, over the next hour and a half, the timetable otherwise (marked as such), the cancelled trips and the stops not served (diversions); a bus that has already passed is no longer announced.
- **2 scene triggers**, **1 scene action** and **1 dashboard widget** (below).
- **One single request for all the followed stops**: the real time of the whole network every minute by default (30 s to 5 min, every 10 min at night when nothing is announced), the timetable once a day, read again only when it changed (kept in `/data`).
- Configuration buttons: test the connection, find a stop (platform ids, lines), add / remove / list stops, diagnostic.
- Four languages everywhere: English, French, German, Spanish.
- No traffic messages: the alert feed of Le Met' has never held one (they stay on lemet.fr).

## How it works

![Architecture: Gladys talks to the container of the integration, which reads the open data of Le Met' on the internet (illustration)](docs/assets/architecture.svg)

```mermaid
flowchart LR
  G[Gladys Assistant] <-->|REST /api/integration/v1/* + WebSocket| I[gladys-le-met-metz container]
  I -->|HTTPS, no key| A[data.lemet.fr<br/>GTFS zip]
  I -->|HTTPS, no key| R[proxy.transport.data.gouv.fr<br/>trip updates]
  I --- D[(/data<br/>timetable zip, lines, stops, events seen)]
```

At start, the integration downloads the timetable (the GTFS zip, 8.9 MB, from data.lemet.fr) and keeps it in `/data`. On the next days, it asks for it again with `If-Modified-Since`: nothing is downloaded while it is unchanged. It reads the lines (`routes.txt`, in the order of the network: the METTIS A and B, then the Lianes L1 to L6, the Citéis C12 to C17, the Proxis, the shuttles, the Flexo at night) and gathers the platforms of one name in one place into a stop (`stops.txt`: "République" gathers the platforms of the METTIS and the bays of the buses; a name in several towns makes several stops, "Hôtel de Ville" three; the names, in capitals in the open data, are written in title case with their accents: "HOPITAL MERCY" reads "Hôpital Mercy"). It then resolves what you typed: "Mettis A" is the line A ("MA" in the open data), "1" or "L1" the L1 (route `1`), "republique" the stop République, "REPPS" the stop of that platform. From the zip, it extracts the departures of the followed stops over eight days (`stop_times.txt` is inflated as a stream and read line by line, never keeping its 46 MB in memory). On its own timer, it reads the trip updates of the whole network (one request whatever the number of stops) and corrects each departure of its trip with the estimate of the platform (Le Met' sends the buses under way over the next hour and a half, with a time per platform; the delay is the estimate minus the timetable; a bus not left yet from its first stop keeps the timetable). Each reading is compared to the previous one to fire the scene triggers.

```mermaid
sequenceDiagram
  participant U as User
  participant G as Gladys
  participant I as Integration
  participant A as Open data of Le Met'
  I->>A: GTFS zip (once a day, If-Modified-Since)
  I->>G: discovered devices (stops)
  U->>G: creates "Le Met' République (A → Woippy St-Eloy)"
  G->>I: device-created
  loop every minute
    I->>A: trip updates (whole network)
    A-->>I: GTFS-RT feed
    I->>G: states (next departure, waits, delay)
    I->>G: scene events (leaving soon, cancelled)
  end
  G->>I: widget-get / scene action
  I-->>G: content from the last reading (read again if older than 90 s)
```

### Transport

Cloud only (`"transports": ["cloud"]`): the catalog shows the cloud badge. The integration contacts `data.lemet.fr` (timetable) and `proxy.transport.data.gouv.fr` (real time). There is no local access, so no "Prefer the local connection" button.

## Devices and features

| Device           | Feature                      | Category / type        | Values                                     |
| ---------------- | ---------------------------- | ---------------------- | ------------------------------------------ |
| Le Met' \<stop\> | Next passage                 | `text` / `text`        | "A → Woippy St-Eloy · 3 min (+2 min late)" |
| Le Met' \<stop\> | Wait, wait for the following | `duration` / `integer` | 0 … 180 min                                |
| Le Met' \<stop\> | Delay of the next passage    | `duration` / `integer` | 0 … 120 min                                |

Without a departure in the next three hours, the stop gives the first departure of the morning, with its day ("A → Borny · tomorrow 05:00 (timetable)"); the delay is published only for a departure followed in real time.

## Scene triggers, actions and widget

![The widget of the next departures at Gare (generated illustration, not a screenshot)](docs/assets/widgets.en.png)

**Scene triggers** (once per transition; the first reading is a baseline and fires nothing):

- **Departure soon**: a departure of a followed stop leaves in 2, 3, 5, 10, 15 or 20 minutes, on its real-time estimate. Filters: stop, minutes.
- **Departure cancelled**: a trip of the next hour at a followed stop is cancelled or does not serve it. Filter: stop.

**Scene action**: **next departures** of a stop (line, destination, wait, time, real time or not, delay, the following one, a sentence).

**Widget**: **Le Met' departures** (a followed stop, several in a list, or any stop typed in the settings).

Examples:

- When **the METTIS A towards Woippy St-Eloy leaves République in 10 minutes** → turn the hall lamp green.
- When **a departure of your stop is cancelled** → send `{{triggerEvent.data.summary}}` to your phone.
- Every weekday at 7:30 → **read the next departures** of your stop and have the kitchen speaker say the `summary`.

## Requirements

- Gladys Assistant **5.3.0** or later (widgets and scene triggers of external integrations, catalog keywords and countries of Gladys 5.3). Older instances cannot install the integration.
- Nothing else: the open data of Le Met' need no account and no key.

## Installation

- **From the store** of Gladys (Integrations → External integrations), in one click, once indexed.
- **From the repository URL**: `https://github.com/William-De71/gladys-le-met-metz`.
- **Developer mode**: build the image locally (`docker build -t gladys-le-met-metz .`) and install it from Gladys.

## Configuration

| Field                    | Description                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Stop (1 to 3)            | A name as written at the stop ("République", "Gare") or a platform id ("REPPS").     |
| Line                     | "A" or "Mettis A", "L1", "C12", "P101", "N83". Empty: every line of the stop.        |
| Direction                | Words of the destination: "Woippy St-Eloy", "Borny \| Hôpital Schuman". Empty: both. |
| Reading of the real time | 30 s, 1 min (default), 2 min or 5 min.                                               |
| Language of the texts    | Names of the devices, summaries and outputs of the scenes.                           |

Buttons: **Test the connection**, **Find a stop** (platform ids and lines of each stop found), **Add a stop**, **Remove a stop**, **List the stops** (the stops beyond the three of the form, kept in the configuration of Gladys) and **Diagnostic** (writes the stops, the timetable kept, the last departures, errors and requests to the Logs tab).

## Usage

1. Type one to three stops — more with **Add a stop** — (with their line and direction if you wish), then save.
2. In the **Discover** tab, create the "Le Met' …" devices.
3. Add the **Le Met' departures** widget to a dashboard, and build scenes with the triggers above.

## Development

```bash
npm install
npm test                       # node --test, never touches the network
npm run lint && npm run format:check
npx github:GladysAssistant/integration-store . --skip-image-check
scripts/build-cover.sh         # cover.jpg from docs/assets/cover.svg
docs/illustrations/render.sh   # docs/assets/widgets.<lang>.png
node .github/scripts/release.mjs next
```

Locally, the SDK reads `GLADYS_HOST_API_URL`, `GLADYS_INTEGRATION_TOKEN` and `GLADYS_INTEGRATION_SELECTOR`; `LEMET_GTFS_URL` and `LEMET_TRIP_UPDATES_URL` point the integration to other sources (a mock); `DEBUG=gladys-integration-sdk` shows the SDK logs and checks every widget content. The tests use real open data of Le Met', reduced (`test/fixtures/`, Licence Ouverte 2.0): the zip is built and the feeds encoded by `test/helpers/fixtures.js`. The rules of the project are in [CLAUDE.md](CLAUDE.md).

## Release process

![Release pipeline (illustration)](docs/assets/release-pipeline.svg)

Every merge on `main` runs the CI, then computes the version from the [Conventional Commits](https://www.conventionalcommits.org/) since the last tag: `feat` → minor, `fix` / `perf` → patch, `!` or `BREAKING CHANGE` → major (a minor below 1.0.0); `docs`, `chore`, `ci`, `test`, `style`, `refactor`, `build` alone publish nothing. The changelog section is generated, the tag pushed, the multi-architecture image built, then `main` receives the release commit, the GitHub Release is created and a last job checks the public image, the store validator and the topic.

- The pull request title becomes the squash commit, then the changelog line: write it in English, for the user (`pr-title.yml` checks it). Never edit `CHANGELOG.md` by hand.
- 1.0.0 is a decision: Actions → Release → Run workflow with `release-as: 1.0.0`. `dry-run` shows the version and the notes without publishing.
- **Protected branch**: rulesets require a pull request on `main` and lock the `v*` tags; only the maintainer and deploy keys get through. The release pushes with the deploy key of the `release` environment (secret `RELEASE_DEPLOY_KEY`, `main` only): a run from another branch never gets it. `build.yml` and `github-release.yml` do not start on a tag: the release calls them, or run them by hand (Actions → Run workflow, with `version` for the image) to finish a release.
- After the first release, make the `ghcr.io` package public (Package settings → Change visibility), or Gladys cannot pull it.

## Troubleshooting

See [docs/en.md](docs/en.md#troubleshooting). Report issues with the versions of Gladys and of the integration, the stop concerned, and the lines of the **Diagnostic** button.

## Contributing

Issues and pull requests are welcome. Run `npm run format:check && npm run lint && npm test` before opening a pull request, and keep every external id and stored key unchanged (see [CLAUDE.md](CLAUDE.md)).

## Security

See [SECURITY.md](SECURITY.md): report vulnerabilities privately. The integration needs no secret: it only reads public open data, and runs read-only, as a non-root user, in its container.

## Screenshots to come

The images above are illustrations, not screenshots. Real screenshots will go in `docs/assets/screenshots/` (PNG, 1280 × 800): `configuration.png`, `discovery.png`, `device.png`, `scene.png`.

## License

[Apache License 2.0](LICENSE) — see also [NOTICE](NOTICE). The timetable and the real time are open data of Le Met' (Eurométropole de Metz, published on data.lemet.fr) under the [Licence Ouverte 2.0 (Etalab)](https://www.etalab.gouv.fr/licence-ouverte-open-licence/): the widgets show the source and the time of each reading. Thanks to the Gladys documentation and SDK, and to the Eurométropole de Metz for publishing these data in real time.
