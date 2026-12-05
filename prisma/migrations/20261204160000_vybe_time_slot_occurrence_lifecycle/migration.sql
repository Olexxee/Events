ALTER TABLE vybe_time_slot_occurrences
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE vybe_time_slot_occurrences
  ADD CONSTRAINT vybe_time_slot_occurrences_version_positive
  CHECK (version > 0);
