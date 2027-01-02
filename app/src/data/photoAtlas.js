function validPoint(photo) {
  if (photo?.locationLatitude == null || photo?.locationLatitude === ''
      || photo?.locationLongitude == null || photo?.locationLongitude === '') return null;
  const lat = Number(photo.locationLatitude);
  const lon = Number(photo.locationLongitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { lat, lon }
    : null;
}

export function atlasPlaces(photos, level = 'city') {
  const groups = new Map();
  for (const photo of photos) {
    const point = validPoint(photo);
    if (!point) continue;
    const country = photo.locationCountry || '';
    const coordinateId = `coordinates:${point.lat.toFixed(4)}:${point.lon.toFixed(4)}`;
    const state = photo.locationState || '';
    const city = photo.locationCity || '';
    const district = photo.locationDistrict || '';
    const id = !country ? coordinateId : level === 'country'
      ? country
      : level === 'state' ? `${country}:${state}` : `${country}:${state}:${city}`;
    if (!groups.has(id)) {
      groups.set(id, {
        id,
        level,
        country: photo.locationCountryName || country || `${point.lat.toFixed(2)}°, ${point.lon.toFixed(2)}°`,
        state: photo.locationStateName || state,
        city,
        district,
        lat: point.lat,
        lon: point.lon,
        photos: [],
      });
    }
    const group = groups.get(id);
    group.photos.push({ ...photo, ...point });
  }
  return [...groups.values()].map((group) => {
    const count = group.photos.length;
    group.lat = group.photos.reduce((sum, p) => sum + p.lat, 0) / count;
    group.lon = group.photos.reduce((sum, p) => sum + p.lon, 0) / count;
    group.label = level === 'country' ? group.country : level === 'state' ? group.state || group.country : group.city || group.district || group.state || group.country;
    return group;
  });
}

export function atlasLevel(zoom) {
  return zoom < 2 ? 'city' : zoom < 4 ? 'state' : 'country';
}
