ALTER TABLE vybe_accommodation_properties
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT vybe_accommodation_properties_version_positive CHECK (version > 0);

ALTER TABLE vybe_accommodation_room_categories
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT vybe_accommodation_room_categories_version_positive CHECK (version > 0);

ALTER TABLE vybe_accommodation_allocations
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT vybe_accommodation_allocations_version_positive CHECK (version > 0);
