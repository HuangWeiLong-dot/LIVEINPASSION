ALTER TABLE photos ADD COLUMN location_country TEXT;
ALTER TABLE photos ADD COLUMN location_country_name TEXT;
ALTER TABLE photos ADD COLUMN location_state TEXT;
ALTER TABLE photos ADD COLUMN location_state_name TEXT;
ALTER TABLE photos ADD COLUMN location_city TEXT;
ALTER TABLE photos ADD COLUMN location_latitude REAL;
ALTER TABLE photos ADD COLUMN location_longitude REAL;

CREATE INDEX idx_photos_location ON photos(location_country, location_state, location_city);
