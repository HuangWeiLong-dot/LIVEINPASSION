import { CDN_BASE } from './r2.js';

export function text(value, max = 120) {
  if (value == null) return null;
  const clean = String(value).trim().slice(0, max);
  return clean || null;
}

export function photoLocation(body, existing = {}) {
  const keys = ['locationCountry', 'locationCountryName', 'locationState', 'locationStateName', 'locationCity', 'locationDistrict', 'locationDistrictName', 'locationLatitude', 'locationLongitude'];
  const has = (key) => body[key] !== undefined;
  const value = (key, column, max = 120) => has(key) ? text(body[key], max) : text(existing[column], max);
  const latitude = has('locationLatitude') || has('locationLongitude')
    ? Number(body.locationLatitude)
    : existing.location_latitude == null ? null : Number(existing.location_latitude);
  const longitude = has('locationLatitude') || has('locationLongitude')
    ? Number(body.locationLongitude)
    : existing.location_longitude == null ? null : Number(existing.location_longitude);
  const provided = keys.filter(has);
  if (provided.length && provided.every((key) => body[key] == null || body[key] === '')) {
    return { country: null, countryName: null, state: null, stateName: null, city: null, district: null, districtName: null, latitude: null, longitude: null };
  }
  if ((latitude == null) !== (longitude == null)) throw new Error('Location coordinates must be a latitude/longitude pair');
  if (latitude != null && (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180)) {
    throw new Error('Location coordinates must be a valid latitude/longitude pair');
  }
  return {
    country: value('locationCountry', 'location_country', 2)?.toUpperCase() || null,
    countryName: value('locationCountryName', 'location_country_name'),
    state: value('locationState', 'location_state', 32),
    stateName: value('locationStateName', 'location_state_name'),
    city: value('locationCity', 'location_city'),
    district: value('locationDistrict', 'location_district', 32),
    districtName: value('locationDistrictName', 'location_district_name'),
    latitude,
    longitude,
  };
}

export function rowToPhoto(row) {
  return {
    id: row.id,
    albumId: row.album_id,
    fileName: row.file_name,
    originalKey: row.original_key,
    compressedKey: row.compressed_key,
    originalUrl: `${CDN_BASE}/${row.original_key}`,
    compressedUrl: row.compressed_key ? `${CDN_BASE}/${row.compressed_key}` : null,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    sortOrder: row.sort_order,
    visible: row.visible === 0 ? 0 : 1,
    mono: row.mono === 1 ? 1 : 0,
    locationCountry: row.location_country || null,
    locationCountryName: row.location_country_name || null,
    locationState: row.location_state || null,
    locationStateName: row.location_state_name || null,
    locationCity: row.location_city || null,
    locationDistrict: row.location_district || null,
    locationDistrictName: row.location_district_name || null,
    locationLatitude: row.location_latitude ?? null,
    locationLongitude: row.location_longitude ?? null,
    createdAt: row.created_at,
  };
}
