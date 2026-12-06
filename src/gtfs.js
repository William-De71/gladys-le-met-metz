// -----------------------------------------------------------------------------
// The GTFS of Le Met' (the timetable, a zip of CSV files), read without
// dependency: the zip through its central directory and zlib, the CSV by
// hand. Files used:
//   routes.txt          the lines (route_type 3 = bus, METTIS included;
//                       4 = the river shuttles), in the order of
//                       route_sort_order;
//   stops.txt           the platforms ("0:REPPS"; the stations "1:REPUB",
//                       location_type 1, are skipped: the platforms of one
//                       name close together make a stop, network.js). Le
//                       Met' writes the names in capitals without accents
//                       ("HOPITAL MERCY"): prettyName() writes them in title
//                       case and gives the common words their accents back;
//                       one name is broken ("11Ãšme D'AVIATION": "11ème");
//   trips.txt           route, service, headsign and direction of each trip;
//                       the headsigns are written properly ("Hôpital Mercy",
//                       "Magny - 5e"); an "Aller" / "Retour" one (none today)
//                       would name the last stop;
//   calendar.txt        the weekly pattern of each service (empty: Le Met'
//                       lists every date in calendar_dates.txt);
//   calendar_dates.txt  the dates of each service (about one month ahead);
//   stop_times.txt      46 MB and 887 000 rows once inflated: inflated as a
//                       stream and scanned line by line, never held whole;
//                       only the rows of the wanted platforms are kept, and
//                       the lines calling at each platform. A call on demand
//                       (pickup_type 2: the rider phones first; Le Met' sends
//                       none today, even for the Flexo night lines) is not a
//                       departure: nothing says the bus will come, and a line
//                       served on demand only is left out.
// -----------------------------------------------------------------------------

import { inflateRaw, createInflateRaw } from 'node:zlib';
import { promisify } from 'node:util';

const inflate = promisify(inflateRaw);
// The chunks of a streamed entry.
const STREAM_CHUNK = 256 * 1024;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
// A headsign that names a way, not a destination (school runs).
const NO_DESTINATION = /^(aller|retour)$/i;
// "Direction_X" names X (a form seen in other feeds; kept for safety).
const DIRECTION_PREFIX = /^direction_\s*/i;
// Words kept in capitals: "SNCF", "EDF", "ZAC", "P+R" (park and ride).
const ACRONYMS = new Set(['CES', 'EDF', 'IKEA', 'JP', 'P+R', 'RD', 'SNCF', 'ZAC', 'ZI']);
// Broken characters of the GTFS: "11Ãšme D'AVIATION" is "11ÈME D'AVIATION"
// (the "ème" in lower case, the rest in capitals).
const BROKEN = [[/Ãšme/g, 'ÈME']];
// Words kept in lower case inside a name.
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'au', 'aux', 'sur', 'en']);
// The GTFS of Le Met' writes the names in capitals without accents: the
// common words of the names get theirs back ("HOPITAL MERCY" -> "Hôpital
// Mercy"), taken from the headsigns, written properly by Le Met', and from
// the streets of Metz. The ids are slugs of folded names: an accent never
// changes one, and a word may be added at any time.
const ACCENTS = new Map([
  ['abbe', 'abbé'],
  ['alizes', 'alizés'],
  ['ampere', 'ampère'],
  ['andre', 'andré'],
  ['aout', 'août'],
  ['arbaletriers', 'arbalétriers'],
  ['ardeche', 'ardèche'],
  ['arenes', 'arènes'],
  ['armoisieres', 'armoisières'],
  ['aubepine', 'aubépine'],
  ['azalees', 'azalées'],
  ['brulee', 'brûlée'],
  ['camelias', 'camélias'],
  ['carrieres', 'carrières'],
  ['cedre', 'cèdre'],
  ['cedres', 'cèdres'],
  ['chambiere', 'chambière'],
  ['chateau', 'château'],
  ['chatel', 'châtel'],
  ['chenevieres', 'chenevières'],
  ['chetive', 'chétive'],
  ['chevre', 'chèvre'],
  ['cimetiere', 'cimetière'],
  ['cite', 'cité'],
  ['clement', 'clément'],
  ['college', 'collège'],
  ['corvee', 'corvée'],
  ['crimee', 'crimée'],
  ['ecoles', 'écoles'],
  ['ecuries', 'écuries'],
  ['eglise', 'église'],
  ['emile', 'émile'],
  ['erables', 'érables'],
  ['etain', 'étain'],
  ['eveches', 'évêchés'],
  ['exupery', 'exupéry'],
  ['felix', 'félix'],
  ['fougeres', 'fougères'],
  ['francois', 'françois'],
  ['frenes', 'frênes'],
  ['frere', 'frère'],
  ['general', 'général'],
  ['genie', 'génie'],
  ['gravieres', 'gravières'],
  ['hetres', 'hêtres'],
  ['hopital', 'hôpital'],
  ['hotel', 'hôtel'],
  ['jerusalem', 'jérusalem'],
  ['lauvallieres', 'lauvallières'],
  ['lavandieres', 'lavandières'],
  ['liberation', 'libération'],
  ['liberte', 'liberté'],
  ['lievre', 'lièvre'],
  ['louviere', 'louvière'],
  ['lycee', 'lycée'],
  ['marche', 'marché'],
  ['marechal', 'maréchal'],
  ['maternite', 'maternité'],
  ['mecleuves', 'mécleuves'],
  ['melezes', 'mélèzes'],
  ['metiers', 'métiers'],
  ['oree', 'orée'],
  ['paquerettes', 'pâquerettes'],
  ['patis', 'pâtis'],
  ['pensees', 'pensées'],
  ['pepinieres', 'pépinières'],
  ['pierne', 'pierné'],
  ['poincare', 'poincaré'],
  ['pole', 'pôle'],
  ['pre', 'pré'],
  ['prefecture', 'préfecture'],
  ['pres', 'prés'],
  ['prieure', 'prieuré'],
  ['raphael', 'raphaël'],
  ['remy', 'rémy'],
  ['rene', 'rené'],
  ['republique', 'république'],
  ['sablieres', 'sablières'],
  ['sebastopol', 'sébastopol'],
  ['segolene', 'ségolène'],
  ['seminaire', 'séminaire'],
  ['solidarite', 'solidarité'],
  ['telegraphe', 'télégraphe'],
  ['tete', 'tête'],
  ['treves', 'trèves'],
  ['valeriane', 'valériane'],
  ['valery', 'valéry'],
  ['vallieres', 'vallières'],
  ['verneville', 'vernéville'],
]);
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * @description A name written in capitals, in title case, with the accents
 * of its common words. Words holding a lower-case letter stay as written.
 * @param {unknown} value - The name.
 * @returns {string} The name.
 * @example
 * prettyName('HOPITAL MERCY'); // -> 'Hôpital Mercy'
 * prettyName("CIMETIERE DE L'EST"); // -> "Cimetière de l'Est"
 * prettyName('COIN-LES-CUVRY'); // -> 'Coin-lès-Cuvry'
 * prettyName('P+R WOIPPY'); // -> 'P+R Woippy'
 */
function prettyName(value) {
  const words = BROKEN.reduce(
    (text, [pattern, fixed]) => text.replace(pattern, fixed),
    String(value ?? ''),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  return words
    .map((word, index) => {
      // "D953", "RD66", "M113A": road numbers.
      if (/[a-z]/.test(word) || /^[A-Z]{1,2}\d+[A-Z]?$/.test(word)) {
        return word;
      }
      const lower = word.toLowerCase();
      if (index > 0 && SMALL_WORDS.has(lower)) {
        return lower;
      }
      // "ST-REMY" -> "St-Rémy", "GRANGE-AUX-DAMES" -> "Grange-aux-Dames",
      // "COIN-LES-CUVRY" -> "Coin-lès-Cuvry" (a "les" between two names of a
      // place is the old "near"), "VILLERS-L'ORME" -> "Villers-l'Orme".
      const parts = word.split('-');
      return parts
        .map((part, at) => {
          if (ACRONYMS.has(part)) {
            return part;
          }
          const small = part.toLowerCase();
          if (at > 0 && at < parts.length - 1 && small === 'les') {
            return 'lès';
          }
          if (at > 0 && SMALL_WORDS.has(small)) {
            return small;
          }
          return small
            .replace(/[a-z]+/g, (letters) => ACCENTS.get(letters) ?? letters)
            .replace(
              /(^|[.'’/ ])([a-zà-ÿ])/g,
              (all, before, letter) => before + letter.toUpperCase(),
            )
            .replace(/^([LD])'/, (all, letter) => (at > 0 ? `${letter.toLowerCase()}'` : all));
        })
        .join('-')
        .replace(/^([LD])'/, (all, letter) => (index > 0 ? `${letter.toLowerCase()}'` : all));
    })
    .join(' ');
}

class GtfsError extends Error {
  /**
   * @param {string} message - The detail.
   */
  constructor(message) {
    super(message);
    this.name = 'GtfsError';
    this.kind = 'invalid';
  }
}

/**
 * @description The entries of a zip archive.
 * @param {Buffer} zip - The archive.
 * @returns {Map<string, { method: number, offset: number, size: number }>}
 * Name -> compression method, offset of the local header, compressed size.
 */
function zipEntries(zip) {
  // The end of central directory record sits in the last 64 KB.
  let eocd = -1;
  for (let index = zip.length - 22; index >= Math.max(0, zip.length - 65557); index -= 1) {
    if (zip.readUInt32LE(index) === EOCD_SIGNATURE) {
      eocd = index;
      break;
    }
  }
  if (eocd === -1) {
    throw new GtfsError('not a zip archive');
  }
  const count = zip.readUInt16LE(eocd + 10);
  let offset = zip.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new GtfsError('broken zip directory');
    }
    const method = zip.readUInt16LE(offset + 10);
    const size = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const local = zip.readUInt32LE(offset + 42);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.set(name.split('/').pop(), { method, offset: local, size });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * @description The text of a file of the archive.
 * @param {Buffer} zip - The archive.
 * @param {Map} entries - zipEntries().
 * @param {string} name - "stops.txt".
 * @returns {Promise<Buffer|null>} Its bytes (UTF-8), null when absent.
 */
async function readEntry(zip, entries, name) {
  const entry = entries.get(name);
  if (!entry) {
    return null;
  }
  const data = entryData(zip, entry, name);
  return entry.method === 0 ? data : inflate(data);
}

/**
 * @description The stored bytes of an entry.
 * @param {Buffer} zip - The archive.
 * @param {object} entry - Its entry of zipEntries().
 * @param {string} name - Its name, for the errors.
 * @returns {Buffer} The compressed (or stored) bytes.
 */
function entryData(zip, entry, name) {
  const { offset } = entry;
  if (zip.readUInt32LE(offset) !== LOCAL_SIGNATURE) {
    throw new GtfsError(`broken entry ${name}`);
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw new GtfsError(`${name}: compression ${entry.method}`);
  }
  const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
  return zip.subarray(start, start + entry.size);
}

/**
 * @description Go through the rows of a big file of the archive, inflated as
 * a stream: its text is never whole in memory (stop_times.txt is 31 MB).
 * @param {Buffer} zip - The archive.
 * @param {Map} entries - zipEntries().
 * @param {string} name - "stop_times.txt".
 * @param {Function} visit - `(row: string[], column: (name) => index)`.
 * @returns {Promise<void>}
 */
async function eachEntryRow(zip, entries, name, visit) {
  const entry = entries.get(name);
  if (!entry) {
    return;
  }
  const data = entryData(zip, entry, name);
  const rows = createRowReader(visit);
  if (entry.method === 0) {
    rows.push(data);
    rows.end();
    return;
  }
  await new Promise((resolve, reject) => {
    const stream = createInflateRaw({ chunkSize: STREAM_CHUNK });
    stream.on('data', (chunk) => {
      try {
        rows.push(chunk);
      } catch (err) {
        stream.destroy(err);
      }
    });
    stream.on('error', (err) => reject(new GtfsError(`${name}: ${err.message}`)));
    stream.on('end', () => {
      try {
        rows.end();
        resolve();
      } catch (err) {
        reject(err);
      }
    });
    stream.end(data);
  });
}

/**
 * @description Split one CSV line (RFC 4180 quotes).
 * @param {string} line - The line, without its line break.
 * @returns {string[]} The cells.
 * @example
 * splitCsvLine('a,"b, c",d'); // -> ['a', 'b, c', 'd']
 */
function splitCsvLine(line) {
  if (!line.includes('"')) {
    return line.split(',');
  }
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells;
}

/**
 * @description A reader of CSV rows fed by chunks of bytes: the lines cut
 * between two chunks are joined, the rest is read in place.
 * @param {Function} visit - `(row: string[], column: (name) => index)`.
 * @returns {{ push: (chunk: Buffer) => void, end: () => void }} The reader.
 */
function createRowReader(visit) {
  let header = null;
  let rest = null;
  const column = (name) => header.indexOf(name);
  const line = (bytes, start, end) => {
    const stop = end > start && bytes[end - 1] === 0x0d ? end - 1 : end;
    const text = bytes.toString('utf8', start, stop);
    if (!text) {
      return;
    }
    if (!header) {
      header = splitCsvLine(text.replace(/^\uFEFF/, '')).map((name) => name.trim());
      return;
    }
    visit(splitCsvLine(text), column);
  };
  return {
    push(chunk) {
      const bytes = rest ? Buffer.concat([rest, chunk]) : chunk;
      let start = 0;
      for (let end = bytes.indexOf(0x0a); end !== -1; end = bytes.indexOf(0x0a, start)) {
        line(bytes, start, end);
        start = end + 1;
      }
      // Copied: a slice would keep the whole chunk alive.
      rest = start < bytes.length ? Buffer.from(bytes.subarray(start)) : null;
    },
    end() {
      if (rest) {
        line(rest, 0, rest.length);
        rest = null;
      }
    },
  };
}

/**
 * @description Go through the rows of a CSV file, line by line from its bytes.
 * @param {Buffer|null} csv - The bytes (UTF-8).
 * @param {Function} visit - `(row: string[], column: (name) => index)`.
 */
function eachRow(csv, visit) {
  if (!csv) {
    return;
  }
  const rows = createRowReader(visit);
  rows.push(csv);
  rows.end();
}

/**
 * @description The seconds of a GTFS time, from the noon of the service day
 * minus 12 hours (beyond 24:00 for trips after midnight).
 * @param {string} value - "25:10:00".
 * @returns {number|null} Seconds, null when invalid.
 */
function gtfsSeconds(value) {
  const match = /^\s*(\d{1,2}):(\d{2}):(\d{2})\s*$/.exec(value ?? '');
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

/**
 * @description The dates of each service, between two dates.
 * @param {Buffer|null} calendar - calendar.txt (optional).
 * @param {Buffer|null} calendarDates - calendar_dates.txt.
 * @param {string} from - First date, "20261027".
 * @param {string} to - Last date, "20261103".
 * @returns {Map<string, string[]>} Service id -> its dates, sorted.
 */
function serviceDates(calendar, calendarDates, from, to) {
  const dates = new Map();
  const add = (service, date) => {
    const set = dates.get(service) ?? new Set();
    set.add(date);
    dates.set(service, set);
  };
  const days = [];
  for (
    let day = new Date(`${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6)}T00:00:00Z`);
    day.toISOString().slice(0, 10).replace(/-/g, '') <= to;
    day = new Date(day.getTime() + 86400000)
  ) {
    days.push({ date: day.toISOString().slice(0, 10).replace(/-/g, ''), weekday: day.getUTCDay() });
  }
  eachRow(calendar, (row, column) => {
    const service = row[column('service_id')];
    const start = row[column('start_date')];
    const end = row[column('end_date')];
    for (const { date, weekday } of days) {
      if (date >= start && date <= end && row[column(WEEKDAYS[weekday])] === '1') {
        add(service, date);
      }
    }
  });
  eachRow(calendarDates, (row, column) => {
    const service = row[column('service_id')];
    const date = row[column('date')];
    if (date < from || date > to) {
      return;
    }
    if (row[column('exception_type')] === '2') {
      dates.get(service)?.delete(date);
    } else {
      add(service, date);
    }
  });
  return new Map(
    [...dates]
      .filter(([, set]) => set.size > 0)
      .map(([service, set]) => [service, [...set].sort()]),
  );
}

/**
 * @description Read the GTFS: the reference data, the lines of each
 * platform, and the timetable of some platforms between two dates.
 * @param {Buffer} zip - The GTFS archive.
 * @param {object} [options] - Options.
 * @param {Set<string>} [options.stopIds] - The platforms whose timetable is
 * wanted (none: the reference data only).
 * @param {string} [options.from] - First service date, "20261027".
 * @param {string} [options.to] - Last service date.
 * @returns {Promise<object>} `{ routes, stops, linesByStop, timetable }`:
 * routes `[{ id, shortName, longName, type, color }]`, stops `[{ id, code,
 * name, lat, lon }]`, linesByStop `{ stopId: [routeId] }`, timetable `{ from,
 * to, services: { id: [dates] }, trips: { id: [routeId, serviceId, headsign,
 * directionId] }, rows: [[tripId, stopId, seconds]] }` (the departures only:
 * no terminus, no drop-off-only stop).
 */
async function readGtfs(zip, { stopIds = new Set(), from = '', to = '' } = {}) {
  const entries = zipEntries(zip);
  for (const name of ['routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt']) {
    if (!entries.has(name)) {
      throw new GtfsError(`${name} missing`);
    }
  }
  const routes = [];
  eachRow(await readEntry(zip, entries, 'routes.txt'), (row, column) => {
    const cell = (name) => (row[column(name)] ?? '').trim();
    routes.push({
      id: cell('route_id'),
      shortName: cell('route_short_name'),
      longName: cell('route_long_name'),
      type: Number(cell('route_type')),
      color: cell('route_color'),
      // Le Met' sends none (network.js orders the lines itself).
      sortOrder: cell('route_sort_order') === '' ? null : Number(cell('route_sort_order')),
    });
  });
  const stops = [];
  eachRow(await readEntry(zip, entries, 'stops.txt'), (row, column) => {
    const cell = (name) => (row[column(name)] ?? '').trim();
    // Stations and entrances (location_type 1 to 4) have no departure.
    if (!['', '0'].includes(cell('location_type'))) {
      return;
    }
    stops.push({
      id: cell('stop_id'),
      code: cell('stop_code'),
      name: prettyName(cell('stop_name')),
      lat: Number(cell('stop_lat')),
      lon: Number(cell('stop_lon')),
    });
  });
  const wanted = stopIds.size > 0 && from && to;
  const services = wanted
    ? serviceDates(
        await readEntry(zip, entries, 'calendar.txt'),
        await readEntry(zip, entries, 'calendar_dates.txt'),
        from,
        to,
      )
    : new Map();
  // trip -> [route, service, headsign, direction]
  const allTrips = new Map();
  const routeIds = new Set(routes.map((route) => route.id));
  eachRow(await readEntry(zip, entries, 'trips.txt'), (row, column) => {
    const cell = (name) => (row[column(name)] ?? '').trim();
    if (!routeIds.has(cell('route_id'))) {
      return;
    }
    allTrips.set(cell('trip_id'), [
      cell('route_id'),
      cell('service_id'),
      prettyName(cell('trip_headsign').replace(DIRECTION_PREFIX, '')),
      cell('direction_id') === '' ? null : Number(cell('direction_id')),
    ]);
  });
  // The lines with a call that is not on demand.
  const running = new Set();
  const lines = new Map();
  const rows = [];
  // The last stop of each trip kept: its row is an arrival, not a departure.
  const last = new Map();
  let indexes = null;
  await eachEntryRow(zip, entries, 'stop_times.txt', (row, column) => {
    indexes ??= {
      trip: column('trip_id'),
      stop: column('stop_id'),
      departure: column('departure_time'),
      arrival: column('arrival_time'),
      sequence: column('stop_sequence'),
      pickup: column('pickup_type'),
    };
    const tripId = row[indexes.trip];
    const stopId = row[indexes.stop];
    const trip = allTrips.get(tripId);
    if (!trip) {
      return;
    }
    const pickup = (row[indexes.pickup] ?? '').trim();
    // On demand: the bus comes only when phoned for.
    const onDemand = pickup === '2';
    if (!onDemand) {
      const known = lines.get(stopId) ?? new Set();
      known.add(trip[0]);
      lines.set(stopId, known);
      running.add(trip[0]);
    }
    if (!wanted) {
      return;
    }
    const sequence = Number(row[indexes.sequence]);
    const end = last.get(tripId);
    if (!end || sequence > end.sequence) {
      last.set(tripId, { sequence, row: null, stopId });
    }
    if (!stopIds.has(stopId) || !services.has(trip[1])) {
      return;
    }
    const seconds = gtfsSeconds(row[indexes.departure] || row[indexes.arrival]);
    if (seconds === null) {
      return;
    }
    const kept = [tripId, stopId, seconds];
    // No pickup there (an alighting stop only), or on demand.
    if (pickup !== '1' && !onDemand) {
      rows.push(kept);
    }
    const mark = last.get(tripId);
    if (mark.sequence === sequence) {
      mark.row = kept;
    }
  });
  const terminus = new Set(
    [...last.values()].map((mark) => mark.row).filter((row) => row !== null),
  );
  const departures = rows.filter((row) => !terminus.has(row));
  const names = new Map(stops.map((stop) => [stop.id, stop.name]));
  const trips = {};
  for (const [tripId] of departures) {
    if (trips[tripId]) {
      continue;
    }
    const trip = allTrips.get(tripId);
    // A trip without a headsign, or headed "Aller" /
    // "Retour": its last stop.
    trips[tripId] =
      trip[2] && !NO_DESTINATION.test(trip[2])
        ? trip
        : [trip[0], trip[1], names.get(last.get(tripId)?.stopId) ?? '', trip[3]];
  }
  const usedServices = {};
  for (const trip of Object.values(trips)) {
    usedServices[trip[1]] ??= services.get(trip[1]);
  }
  return {
    // The lines that run: not a route without trip, nor one on demand only.
    routes: routes.filter((route) => route.id && running.has(route.id)),
    stops: stops.filter((stop) => stop.id && stop.name),
    linesByStop: Object.fromEntries([...lines].map(([stopId, set]) => [stopId, [...set]])),
    timetable: wanted ? { from, to, services: usedServices, trips, rows: departures } : null,
  };
}

export {
  GtfsError,
  prettyName,
  zipEntries,
  readEntry,
  eachEntryRow,
  splitCsvLine,
  eachRow,
  gtfsSeconds,
  serviceDates,
  readGtfs,
};
