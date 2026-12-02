import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(root, 'node_modules/country-state-city/lib/assets');
const output = resolve(root, 'public/locations');
const read = (name) => JSON.parse(readFileSync(resolve(assets, `${name}.json`), 'utf8'));
const countries = read('country');
const states = read('state');
const cities = read('city');

mkdirSync(output, { recursive: true });
writeFileSync(resolve(output, 'index.json'), JSON.stringify({
  countries: countries.map((c) => [c.isoCode, c.name, Number(c.latitude), Number(c.longitude)]),
  states: states.map((s) => [s.isoCode, s.countryCode, s.name, Number(s.latitude), Number(s.longitude)]),
}));

const byCountry = new Map();
for (const [name, country, state, latitude, longitude] of cities) {
  if (!byCountry.has(country)) byCountry.set(country, []);
  byCountry.get(country).push([name, state, Number(latitude), Number(longitude)]);
}
for (const [country, entries] of byCountry) {
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  writeFileSync(resolve(output, `${country}.json`), JSON.stringify(entries));
}
console.log(`Generated location data for ${countries.length} countries and ${cities.length} cities.`);
