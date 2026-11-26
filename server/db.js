import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';

/**
 * Base de datos libSQL (SQLite):
 *  - Producción: Turso en la nube (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN).
 *  - Desarrollo: archivo local data/invitacion.db.
 * El mismo cliente y las mismas consultas funcionan en ambos casos.
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS guests (
    id         INTEGER PRIMARY KEY,
    code       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    seats      INTEGER NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 20),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS rsvps (
    id              INTEGER PRIMARY KEY,
    guest_id        INTEGER UNIQUE REFERENCES guests(id) ON DELETE SET NULL,
    name            TEXT NOT NULL,
    name_key        TEXT NOT NULL UNIQUE,
    attending       INTEGER NOT NULL CHECK (attending IN (0, 1)),
    companions      INTEGER NOT NULL DEFAULT 0 CHECK (companions >= 0),
    comment         TEXT,
    edit_token_hash TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  'CREATE INDEX IF NOT EXISTS rsvps_token ON rsvps(edit_token_hash)',
  `CREATE TABLE IF NOT EXISTS songs (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL,
    artist     TEXT NOT NULL,
    song_key   TEXT NOT NULL UNIQUE,
    guest_name TEXT,
    votes      INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS photos (
    id            INTEGER PRIMARY KEY,
    public_id     TEXT NOT NULL UNIQUE,
    url           TEXT NOT NULL,
    thumb_url     TEXT NOT NULL,
    storage_ref   TEXT NOT NULL,
    width         INTEGER,
    height        INTEGER,
    bytes         INTEGER,
    sha256        TEXT NOT NULL UNIQUE,
    uploader_name TEXT,
    owner_hash    TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    reviewed_at   TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS photos_status ON photos(status, id)',
  'CREATE INDEX IF NOT EXISTS photos_owner ON photos(owner_hash)',
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  )`,
];

function toObjects(rs) {
  return rs.rows.map((row) => Object.fromEntries(rs.columns.map((col, i) => [col, row[i]])));
}

/** Interfaz mínima: all / get / run sobre un cliente o una transacción. */
function wrap(executor) {
  const all = async (sql, args = []) => toObjects(await executor.execute({ sql, args }));
  return {
    all,
    async get(sql, args = []) {
      return (await all(sql, args))[0];
    },
    async run(sql, args = []) {
      const rs = await executor.execute({ sql, args });
      return {
        changes: rs.rowsAffected,
        lastInsertRowid: rs.lastInsertRowid === undefined ? null : Number(rs.lastInsertRowid),
      };
    },
  };
}

export function resolveDbUrl(cfg) {
  if (cfg.tursoUrl) return { url: cfg.tursoUrl, authToken: cfg.tursoToken || undefined, remote: true };
  const file = path.join(cfg.dataDir, 'invitacion.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return { url: pathToFileURL(file).href, remote: false };
}

/** Cambios de esquema posteriores a la primera versión (seguros de repetir). */
async function migrate(client) {
  const cols = toObjects(await client.execute('PRAGMA table_info(songs)')).map((c) => c.name);
  const add = [];
  if (!cols.includes('deezer_id')) add.push('ALTER TABLE songs ADD COLUMN deezer_id INTEGER');
  if (!cols.includes('cover_url')) add.push('ALTER TABLE songs ADD COLUMN cover_url TEXT');
  add.push('CREATE INDEX IF NOT EXISTS songs_deezer ON songs(deezer_id)');

  // Datos del evento corregidos: se actualizan también en los textos ya guardados desde el panel
  const textFixes = [
    ['Iglesia del Centro', 'Parroquia de San Bernardino de Siena'],
    ['Ámbar Muñoz Lira', 'Ámbar Azul Muñoz Lira'],
    [
      'Con la bendición de Dios y el amor de mi familia, tengo el honor',
      'Con la bendición de Dios y el amor de mis papás, tengo el honor',
    ],
  ];
  for (const [from, to] of textFixes) {
    add.push({
      sql: 'UPDATE settings SET value = REPLACE(value, ?, ?) WHERE instr(value, ?) > 0', // `to` nunca contiene `from`: es idempotente
      args: [from, to, from],
    });
  }
  await client.batch(add, 'write');
}

export async function openDb(cfg) {
  const { url, authToken, remote } = resolveDbUrl(cfg);
  const client = createClient({ url, authToken, intMode: 'number' });
  if (!remote) {
    await client.execute('PRAGMA journal_mode = WAL');
    await client.execute('PRAGMA busy_timeout = 5000');
  }
  await client.batch(SCHEMA, 'write');
  await migrate(client);

  const db = wrap(client);
  db.remote = remote;
  /** Ejecuta `fn(tx)` dentro de una transacción de escritura. */
  db.transaction = async (fn) => {
    const tx = await client.transaction('write');
    try {
      const out = await fn(wrap(tx));
      await tx.commit();
      return out;
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    } finally {
      tx.close();
    }
  };
  db.close = () => client.close();
  return db;
}
