ALTER TABLE runs ADD COLUMN claimed INTEGER;
UPDATE runs SET claimed=created;
CREATE INDEX runs_active ON runs(state, claimed);
