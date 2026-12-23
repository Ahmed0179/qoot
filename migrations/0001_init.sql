-- Qoot on D1. Every row a person owns hangs from users.id.
-- Passwords are not here: Firebase Authentication keeps them. `auth_id` is the person's id there.
CREATE TABLE users (
  id       TEXT PRIMARY KEY,
  email    TEXT NOT NULL UNIQUE,
  name     TEXT NOT NULL DEFAULT '',
  created  INTEGER NOT NULL,
  auth_id  TEXT UNIQUE,                  -- null until the account has a password
  password INTEGER NOT NULL DEFAULT 0,   -- 1: may sign in with a password
  pw_at    INTEGER NOT NULL DEFAULT 0,   -- when Firebase says the password last changed
  google   TEXT UNIQUE,                  -- Google's id for the person, once linked
  pv       TEXT NOT NULL                 -- a new random value with each password change; sessions carry it
);

-- Only the hash of a session's token is kept, so a copy of the database opens nobody's account.
CREATE TABLE sessions (
  hash    TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  seen    INTEGER NOT NULL,
  pv      TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- One row per document (meta, foods, meals, conflicts, and each half month of days).
-- `r` names this exact version. `w` are the names of the latest 50 writes, so a device whose answer was
-- lost finds its own. `data` is null once deleted: the row stays, so other devices learn of it.
CREATE TABLE docs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id      TEXT NOT NULL,
  r       TEXT NOT NULL,
  u       INTEGER NOT NULL,
  size    INTEGER NOT NULL,
  w       TEXT NOT NULL,
  data    TEXT,
  PRIMARY KEY (user_id, id)
);

-- Counters for tries (sign-in, sign-up, reset). Keys are hashes: no address or email is kept.
CREATE TABLE hits (
  key   TEXT PRIMARY KEY,
  until INTEGER NOT NULL,
  n     INTEGER NOT NULL
);
CREATE INDEX hits_until ON hits(until);
