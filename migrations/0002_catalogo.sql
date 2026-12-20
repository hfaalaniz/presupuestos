CREATE TABLE catalog (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  producto TEXT NOT NULL DEFAULT '',
  seccion TEXT NOT NULL DEFAULT '',
  d TEXT NOT NULL,
  x TEXT NOT NULL DEFAULT '',
  u TEXT NOT NULL DEFAULT 'u',
  p TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_catalog_user ON catalog(user_id, orden);
