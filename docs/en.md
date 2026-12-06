# Le Met' Metz

## Overview

This integration brings the **Le Met' network** into Gladys: the buses of the Eurométropole de Metz, the METTIS A and B included. It gives the **next departures, corrected in real time, with their delay**, at the stops you choose (three in the form, up to 10 more with a button), filtered by line and direction. Each stop becomes a device to show on a dashboard and to use in scenes.

The data come from the **official open data of the Le Met' network** (Eurométropole de Metz, published on data.lemet.fr) under the Licence Ouverte 2.0 (Etalab): no account and no key. The **timetable** (GTFS) is asked again once a day, downloaded only when it changed, and kept by the integration. The **real time** (GTFS-RT) of the whole network is read in **one single request for all the followed stops**, every minute by default (every 10 minutes when no stop announces anything in the next half hour, at night).

Le Met' gives the **estimated time of the buses under way, for the next hour and a half**: those departures have their estimated time and their delay. The others, and the buses not left yet from their first stop, are the **timetable**, marked "(timetable)". **Cancelled trips** and **stops not served** (diversions) are shown; a bus that has already passed is no longer announced, even if it was early.

Le Met' publishes **no traffic messages** in its open data (its alert feed has never held one): the integration therefore shows none. The disruption messages stay on [lemet.fr](https://www.lemet.fr/).

This is a **cloud** integration: it contacts `data.lemet.fr` (timetable) and `proxy.transport.data.gouv.fr` (real time). Nothing else leaves your network.

## Requirements

- Gladys Assistant 5.3.0 or later.
- Nothing else: the open data of Le Met' need no account and no key.

## Configuration

| Field                    | What to enter                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| Stop 1, 2, 3             | The name of the stop as written on it ("République", "Gare") or the id of a platform ("REPPS").        |
| Line                     | Only this line: "A" or "Mettis A", "L1", "C12", "P101", "N83". Empty: every line of the stop.          |
| Direction                | Only the destinations holding these words: "Woippy St-Eloy", "Borny \| Hôpital Schuman". Empty: both.  |
| Reading of the real time | Every 30 seconds, every minute, every 2 minutes or every 5 minutes.                                    |
| Language of the texts    | Names of the devices, summaries and outputs of the scenes. Stop names and destinations stay in French. |

A stop gathers the platforms of one name in one place: "République" gives both ways of the METTIS and the buses of every bay. The **Find a stop** button gives the stops holding a few words, with the ids of their platforms and their lines ("Centre Pompidou Metz [POM01, POM02, POME, POMS] → A, B, L5"). A few words are enough when only one stop holds them. A name used in several towns makes several stops: "Hôtel de Ville" is three stops (Marly, Montigny-lès-Metz, Woippy), told apart by their lines; take the one you want from **Find a stop**. **Test the connection** asks for the timetable again and reads each stop right away.

A line is written as on the bus: "A" and "B" (the METTIS, also "Mettis A"), "L1" to "L6" (Lianes), "C12" to "C17" (Citéis), "P101" to "P113" (Proxis), "N18" to "N93" (shuttles), "F1" to "F5" (Flexo, at night). Its number alone works too: "1" is the L1, "12" the C12. The stop names come in capitals in the open data: the integration writes them in title case and gives the common words their accents back ("Hôpital Mercy"), but a few proper names stay without; type them either way.

More stops than the three of the form (home, work, school…): **Add a stop** takes the same three fields — stop, line, direction — and follows up to 10 more stops. **List the stops** shows every followed stop, numbered; **Remove a stop** takes that number (or the name). The added stops are kept in the configuration of Gladys, so in its backups.

## Usage

### Devices

In the **Discover** tab, create the devices you want: **Le Met' \<stop\>**, with the next departure as text ("A → Woippy St-Eloy · 3 min (+2 min late)"), the wait of the next departure and of the following one (minutes), and the delay of the next one (minutes, published only when it is followed in real time).

At night, without a departure in the next three hours, the device gives the first departure of the morning.

### Dashboard widget

![The Le Met' departures widget at Gare (generated illustration, not a screenshot)](https://raw.githubusercontent.com/William-De71/gladys-le-met-metz/main/docs/assets/widgets.en.png)

**Le Met' departures**: the next departures of a stop, compact. One row per line and destination, with its next two departures, each with its unit ("2 min · 17 min"; the time beyond an hour of waiting: "23:55 · 00:05"). A departure of another day gives its day ("tomorrow 05:30") and is then shown alone. Trips cancelled within the hour and stops not served are shown ("7 min · cancelled 18:58 · 22 min") and turn the row orange, like a delay of 5 minutes or more. When a row is too long, the departure after next goes first, then the cancellations: the next departure always stays. The **Trips shown** setting sets the number of rows. Choose a followed stop, or type any stop (and a line) in the widget settings. With **Several stops**, one widget shows several stop devices: those of one stop are merged under its name; for different stops, each stop starts with a row bearing its name.

### Scenes

Triggers, once per change (the first reading is only a baseline):

- **Le Met': departure soon**: a departure of a followed stop leaves in 2, 3, 5, 10, 15 or 20 minutes, counted on its real-time estimate.
- **Le Met': departure cancelled**: a trip of the next hour at a followed stop is cancelled, or does not serve the stop (diversion).

Each gives a ready-made sentence, `{{triggerEvent.data.summary}}` ("METTIS A towards Woippy St-Eloy leaves République in 5 min (07:42)."), and its values (line, destination, time, delay…). The **Le Met': next departures** action returns the same kind of values, to put in a message or to test in a condition.

Examples:

- When the METTIS A towards Woippy St-Eloy leaves République in 10 minutes → turn the hall lamp green.
- When a departure of your stop is cancelled → send the summary to your phone before you leave.
- Every weekday at 7:30 → read the next departures of your stop and have the kitchen speaker announce them.

### Transport

Cloud only: the data come from the internet. The timetable once a day, the real time of the whole network in one request.

## Troubleshooting

- **"Unknown or ambiguous"**: use **Find a stop**, then copy the exact name, a platform id or the code of the stop ("hotel-de-ville-2"); for a line, its name as on the bus ("A", "L4", "C12").
- **"(timetable)" after a departure**: the trip is not followed in real time (Le Met' sends the buses under way, for the next hour and a half); the time is the one of the timetable.
- **No departure in the typed direction**: the destinations are those shown on the buses ("Woippy St-Eloy", "Hôpital Mercy", "Magny - 5e"); empty the direction to see them all.
- **No traffic messages**: Le Met' does not publish them in its open data; see lemet.fr.
- **"The open data of Le Met' do not answer"**: the integration tries again at each reading; meanwhile, the departures come from the timetable kept.
- **To report a problem**: press **Diagnostic**, then copy the lines starting with "Le Met' diagnostic" from the Logs tab into a GitHub issue or a forum reply, with the versions of Gladys and of the integration.
