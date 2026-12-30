import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';

const require = createRequire(import.meta.url);
const chinaDivision = require('china-division');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(root, 'node_modules/country-state-city/lib/assets');
const output = resolve(root, 'public/locations');
const read = (name) => JSON.parse(readFileSync(resolve(assets, `${name}.json`), 'utf8'));
const countries = read('country');
const states = read('state');
const cities = read('city');

const PROVINCE_CODES = {
  AH: '34', BJ: '11', CQ: '50', FJ: '35', GS: '62', GX: '45', GZ: '52', HA: '41',
  HB: '42', HE: '13', HI: '46', HL: '23', HN: '43', JL: '22', JS: '32', JX: '36',
  LN: '21', NM: '15', NX: '64', QH: '63', SC: '51', SD: '37', SH: '31', SN: '61',
  SX: '14', TJ: '12', TW: '71', XJ: '65', XZ: '54', YN: '53', ZJ: '33', HK: '81', MO: '82',
};

const normalize = (value) => String(value || '')
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '')
  .replace(/(shi|city|qu|xian|county|district|zizhixian|zizhizhou|autonomouscounty|autonomousprefecture)$/, '');

const pinyinName = (value) => normalize(pinyin(String(value || ''), { toneType: 'none', type: 'array' }).join(''));

function districtEntries(cityNode) {
  return (cityNode.children || []).map((area) => [String(area.code), String(area.name)]);
}

function buildChinaDistricts() {
  const out = {};
  const provinceByCode = new Map(chinaDivision.pcaC.map((province) => [String(province.code), province]));
  const municipalities = new Set(['11', '12', '31', '50']);
  const cityRows = cities.filter((row) => row[1] === 'CN');
  for (const row of cityRows) {
    const [cityName, , stateCode] = row;
    const provinceCode = PROVINCE_CODES[stateCode];
    const province = provinceByCode.get(provinceCode);
    if (!province) continue;

    const cityNorm = normalize(cityName);
    let cityNode = null;
    if (municipalities.has(provinceCode)
      && (cityNorm === normalize(stateCode === 'SH' ? 'Shanghai' : cityName) || cityNorm === pinyinName(province.name))) {
      cityNode = province.children.find((child) => child.name === '市辖区') || province.children[0];
    }
    if (!cityNode) {
      cityNode = province.children.find((child) => pinyinName(child.name) === cityNorm);
    }
    if (!cityNode) {
      for (const city of province.children) {
        const area = (city.children || []).find((child) => pinyinName(child.name) === cityNorm);
        if (area) {
          out[`${stateCode}:${cityName}`] = [[String(area.code), String(area.name)]];
          break;
        }
      }
      continue;
    }
    const entries = districtEntries(cityNode);
    if (entries.length) out[`${stateCode}:${cityName}`] = entries;
  }
  return out;
}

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

const districts = buildChinaDistricts();
mkdirSync(resolve(output, 'districts'), { recursive: true });
writeFileSync(resolve(output, 'districts/CN.json'), JSON.stringify(districts));
console.log(`Generated location data for ${countries.length} countries, ${cities.length} cities and ${Object.keys(districts).length} China city district sets.`);
