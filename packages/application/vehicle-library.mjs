import { array, day, fields, freeze, parseJson, requireValue, sha256, text } from './validation.mjs';

const identifier = (id, path) => text(id, path, 100);
const normalize = value => value.normalize('NFKC').trim().toUpperCase();
const validAt = (row, date) => row.from <= date && (!row.until || date < row.until);

// A renumbered train and its cars keep their IDs. Neither an ID nor a display
// number may identify two entries on the same day. The end day is exclusive.
function register(index, key, row, path) {
  const history = index.get(key) ?? [];
  requireValue(!history.some(other => (!other.until || row.from < other.until)
    && (!row.until || other.from < row.until)), 'E_DUPLICATE', path, 'Overlapping vehicle periods');
  history.push(row);
  index.set(key, history);
}

function choice(model, train = null, car = null) {
  return freeze({
    ref: { matchStatus: 'matched', modelId: model.id, trainId: train?.id ?? null, carId: car?.id ?? null },
    model: model.name, manufacturer: model.manufacturer,
    formation: train?.formation ?? '', number: car?.number ?? '',
  });
}

function candidate(value, from, until) {
  const names = [value.model, value.formation, value.number].filter(Boolean).map(normalize);
  return { value, from, until, names, key: names.at(-1) };
}

export async function decodeVehicleLibrary(raw, expectedSha256) {
  requireValue(typeof raw === 'string' && await sha256(raw) === expectedSha256,
    'E_CHECKSUM', 'library', 'Vehicle library digest mismatch');
  const data = parseJson(raw, 'library');
  fields(data, ['schemaVersion', 'city', 'asOf', 'source', 'models'], [], 'library');
  requireValue(data.schemaVersion === 'noritsubushi.vehicle-library.v1', 'E_FORMAT', 'schemaVersion',
    'Unsupported vehicle library');
  const city = text(data.city, 'city', 100);
  const asOf = day(data.asOf, 'asOf');
  const source = text(data.source, 'source');
  const modelIds = new Map(), trainIds = new Map(), carIds = new Map();
  const formations = new Map(), numbers = new Map();
  const candidates = { model: [], formation: [], number: [] };
  for (const model of array(data.models, 'models')) {
    fields(model, ['id', 'name', 'manufacturer', 'trains'], [], 'model');
    const id = identifier(model.id, 'model.id');
    text(model.name, 'model.name', 100);
    text(model.manufacturer, 'model.manufacturer', 100);
    requireValue(!modelIds.has(id), 'E_DUPLICATE', 'model.id', 'Duplicate vehicle model');
    const entry = candidate(choice(model), null, null);
    const periods = [];
    modelIds.set(id, { entry, periods });
    candidates.model.push(entry);
    for (const train of array(model.trains, 'trains')) {
      fields(train, ['id', 'formation', 'validFrom', 'validTo', 'cars'], [], 'train');
      identifier(train.id, 'train.id');
      const formation = text(train.formation, 'formation', 100);
      const from = day(train.validFrom, 'validFrom');
      const until = train.validTo === null ? null : day(train.validTo, 'validTo');
      requireValue(!until || from < until, 'E_DATE', 'validTo', 'Empty or reversed train period');
      const trainEntry = candidate(choice(model, train), from, until);
      register(trainIds, train.id, trainEntry, 'train.id');
      register(formations, JSON.stringify([id, normalize(formation)]), trainEntry, 'formation');
      periods.push(trainEntry);
      candidates.formation.push(trainEntry);
      const cars = array(train.cars, 'cars');
      requireValue(cars.length > 0, 'E_FORMAT', 'cars', 'Train without members');
      for (const car of cars) {
        fields(car, ['id', 'number'], [], 'car');
        identifier(car.id, 'car.id');
        const number = text(car.number, 'number', 100);
        const carEntry = candidate(choice(model, train, car), from, until);
        register(carIds, car.id, carEntry, 'car.id');
        register(numbers, normalize(number), carEntry, 'car.number');
        candidates.number.push(carEntry);
      }
    }
  }
  requireValue(modelIds.size && modelIds.size + trainIds.size + carIds.size ===
    new Set([...modelIds.keys(), ...trainIds.keys(), ...carIds.keys()]).size,
  'E_DUPLICATE', 'library', 'Empty library or reused vehicle identity');
  const modelAt = (id, date) => {
    const model = modelIds.get(id);
    return model?.periods.some(row => validAt(row, date)) ? model.entry : null;
  };
  return Object.freeze({
    city, asOf, source,
    resolve(date, ref) {
      if (!date || ref.matchStatus !== 'matched') return null;
      const row = ref.carId ? carIds.get(ref.carId)?.find(r => validAt(r, date))
        : ref.trainId ? trainIds.get(ref.trainId)?.find(r => validAt(r, date)) : modelAt(ref.modelId, date);
      // A partial, orphaned or inconsistent reference must never be repaired by guessing.
      if (!row || (ref.modelId && ref.modelId !== row.value.ref.modelId)
        || (ref.trainId && ref.trainId !== row.value.ref.trainId)) return null;
      return row.value;
    },
    suggest(date, field, query, selected) {
      if (!date) return Object.freeze([]);
      const input = normalize(query);
      const tokens = input.split(/\s+/);
      // Prefer the selected train/model among equally good matches, without
      // hiding other vehicles or ranking them above an exact number.
      const ranked = Array.from({ length: 9 }, () => []);
      for (const row of candidates[field]) {
        if (row.from ? !validAt(row, date) : !modelAt(row.value.ref.modelId, date)) continue;
        if (tokens.length === 1 ? !row.key.includes(input)
          : !tokens.every(token => row.names.some(name => name.includes(token)))) continue;
        const rank = row.key === input ? 0 : row.key.startsWith(input) ? 1 : 2;
        const ref = row.value.ref;
        const preference = ref.trainId && ref.trainId === selected?.trainId ? 0
          : ref.modelId === selected?.modelId ? 1 : 2;
        ranked[rank * 3 + preference].push(row.value);
      }
      return Object.freeze(ranked.flat());
    },
  });
}
