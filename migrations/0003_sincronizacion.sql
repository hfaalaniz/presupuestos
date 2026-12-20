-- Sincronización entre la copia local y la nube desde la app (pantalla Nube).

-- Respaldos: cómo estaban el catálogo y los presupuestos de un usuario antes de que la
-- sincronización los reemplazara. En la nube, antes de cada subida o restauración; en la
-- copia local, antes de cada bajada. Se guardan los 10 últimos por usuario.
CREATE TABLE sync_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  motivo TEXT NOT NULL,
  rows TEXT NOT NULL,
  catalog_n INTEGER NOT NULL,
  budgets_n INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sync_backups_user ON sync_backups(user_id, id);

-- Sólo en la copia local: la sesión abierta en la nube y cómo estaba la nube en la última
-- sincronización (base), para saber si alguien la tocó después.
CREATE TABLE sync_estado (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  nube_cookie TEXT,
  base TEXT,
  base_at INTEGER
);
