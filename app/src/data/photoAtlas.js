function validPoint(photo) {
  const lat = Number(photo?.locationLatitude);
  const lon = Number(photo?.locationLongitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { lat, lon }
    : null;
}

export function atlasPlaces(photos, level = 'city') {
  const groups = new Map();
  for (const photo of photos) {
    const point = validPoint(photo);
    if (!point || !photo.locationCountry) continue;
    const state = photo.locationState || '';
    const city = photo.locationCity || '';
    const district = photo.locationDistrict || '';
    const id = level === 'country'
      ? photo.locationCountry
      : level === 'state' ? `${photo.locationCountry}:${state}` : `${photo.locationCountry}:${state}:${city}`;
    if (!groups.has(id)) {
      groups.set(id, {
        id,
        level,
        country: photo.locationCountryName || photo.locationCountry,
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
