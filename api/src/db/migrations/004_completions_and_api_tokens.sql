-- M5: a quest is "complete" when the student's PR for it is merged. One row per student per
-- quest, written by the merge webhook. This is also what makes someone a "graduate" of a
-- quest, and graduates are the people who get auto-assigned to review that quest (M6).
-- xp_awarded is copied at completion time, so editing a quest's XP later doesn't rewrite history.
CREATE TABLE quest_completions (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  quest_id      BIGINT NOT NULL REFERENCES quests (id) ON DELETE RESTRICT,
  enrollment_id BIGINT REFERENCES quest_enrollments (id) ON DELETE SET NULL,
  pr_id         BIGINT REFERENCES pull_requests (id) ON DELETE SET NULL,
  xp_awarded    INTEGER NOT NULL CHECK (xp_awarded >= 0),
  completed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, quest_id)
);
-- "Who graduated from quest X?" (reviewer assignment).
CREATE INDEX quest_completions_quest_idx ON quest_completions (quest_id);

-- M10: personal API tokens for the `questline` CLI (sent as Authorization: Bearer).
-- Like sessions, only the SHA-256 of the token is stored. public_id is what URLs use
-- (revoking a token), so the internal id never leaves the database.
-- gen_random_uuid() is a v4 UUID (Postgres 16 has no built-in UUIDv7); fine for a small
-- table that is never range-scanned by id.
CREATE TABLE api_tokens (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id    UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_id      BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  token_hash   TEXT NOT NULL UNIQUE,
  token_hint   TEXT NOT NULL,                       -- last 4 characters, to tell tokens apart in the UI
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX api_tokens_user_idx ON api_tokens (user_id) WHERE revoked_at IS NULL;
