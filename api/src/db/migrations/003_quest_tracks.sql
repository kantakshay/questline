-- Quests belong to a learning track: frontend (HTML/CSS/DOM JavaScript) or backend (Node/Express).
-- The quest board shows one section per track.
--
-- Adding a NOT NULL column to a table that already has rows, safely:
--   1. ADD COLUMN ... NOT NULL DEFAULT 'backend' fills every existing row in the same step
--      (the two quests seeded so far are backend missions, so 'backend' is correct for them).
--   2. DROP DEFAULT afterwards, so every NEW quest must say which track it's in.
--      A forgotten track then fails loudly instead of silently landing in "backend".
ALTER TABLE quests
  ADD COLUMN track TEXT NOT NULL DEFAULT 'backend'
  CONSTRAINT quests_track_check CHECK (track IN ('frontend', 'backend'));

ALTER TABLE quests ALTER COLUMN track DROP DEFAULT;
