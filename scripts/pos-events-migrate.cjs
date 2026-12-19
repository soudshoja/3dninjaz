/* eslint-disable no-console */
/**
 * POS events (bazaars, fairs, pop-ups).
 *
 *   pos_events            one row per event, id = client UUID made on the till
 *                         (an event can be started offline)
 *   orders.pos_event_id   which event a counter sale was rung up at
 *   expenses.pos_event_id costs entered against an event (stall fee, transport)
 *
 * Idempotent: every step is gated by INFORMATION_SCHEMA keyed off the LIVE
 * `SELECT DATABASE()` (never DB_NAME, see "Migration DB_NAME trap").
 * No FKs on purpose: an order synced before its event row must still insert.
 *
 * Run (dev):
 *   node scripts/pos-events-migrate.cjs --dry-run
 *   node scripts/pos-events-migrate.cjs --expect-db=ninjaz_3dn
 * Run (prod, human-approved step):
 *   node scripts/pos-events-migrate.cjs --expect-db=ninjaz_3dnp
 */

const mysql = require("mysql2/promise");
const fs = require("node:fs");
const path = require("node:path");

function parseArgs(argv) {
  const args = { dryRun: false, expectDb: null };
  for (const arg of argv) {
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg.startsWith("--expect-db=")) args.expectDb = arg.slice("--expect-db=".length);
  }
  return args;
}

function loadEnv() {
  const envPath = path.resolve(__dirname, "..", ".env.local");
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

async function columnExists(conn, dbName, tableName, columnName) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [dbName, tableName, columnName],
  );
  return rows.length > 0;
}

async function tableExists(conn, dbName, tableName) {
  const [rows] = await conn.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [dbName, tableName],
  );
  return rows.length > 0;
}

async function indexExists(conn, dbName, tableName, indexName) {
  const [rows] = await conn.query(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [dbName, tableName, indexName],
  );
  return rows.length > 0;
}

const CREATE_EVENTS = `CREATE TABLE \`pos_events\` (
  \`id\` VARCHAR(36) NOT NULL,
  \`name\` VARCHAR(80) NOT NULL,
  \`place\` VARCHAR(120) NULL,
  \`started_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`closed_at\` TIMESTAMP NULL DEFAULT NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  KEY \`idx_pos_events_started\` (\`started_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const STEPS = [
  { kind: "table", table: "pos_events", ddl: CREATE_EVENTS },
  { kind: "column", table: "orders", column: "pos_event_id", ddl: "ALTER TABLE `orders` ADD COLUMN `pos_event_id` VARCHAR(36) NULL DEFAULT NULL" },
  { kind: "index", table: "orders", index: "idx_orders_pos_event", ddl: "ALTER TABLE `orders` ADD INDEX `idx_orders_pos_event` (`pos_event_id`)" },
  { kind: "column", table: "expenses", column: "pos_event_id", ddl: "ALTER TABLE `expenses` ADD COLUMN `pos_event_id` VARCHAR(36) NULL DEFAULT NULL" },
  { kind: "index", table: "expenses", index: "idx_expenses_pos_event", ddl: "ALTER TABLE `expenses` ADD INDEX `idx_expenses_pos_event` (`pos_event_id`)" },
];

async function done(conn, dbName, s) {
  if (s.kind === "table") return tableExists(conn, dbName, s.table);
  if (s.kind === "column") return columnExists(conn, dbName, s.table, s.column);
  return indexExists(conn, dbName, s.table, s.index);
}

async function run() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));

  const url = process.env.DATABASE_URL || process.env.NEXT_PUBLIC_DATABASE_URL;
  if (!url) throw new Error("[pos-events-migrate] DATABASE_URL not set");

  const conn = await mysql.createConnection(url);
  try {
    const [dbRows] = await conn.query("SELECT DATABASE() AS db");
    const dbName = dbRows[0].db;
    console.log(`[pos-events-migrate] connected to ${dbName}`);

    if (process.env.DB_NAME && process.env.DB_NAME !== dbName) {
      console.warn(`[pos-events-migrate] WARNING: DB_NAME=${process.env.DB_NAME} but connected to ${dbName}, ignoring DB_NAME`);
    }
    if (args.expectDb && args.expectDb !== dbName) {
      console.error(`[pos-events-migrate] FATAL: --expect-db=${args.expectDb} but connected to ${dbName}. Aborting.`);
      process.exitCode = 1;
      return;
    }

    for (const s of STEPS) {
      const label = s.kind === "table" ? s.table : `${s.table}.${s.column ?? s.index}`;
      if (await done(conn, dbName, s)) {
        console.log(`[pos-events-migrate] ${label} already there`);
        continue;
      }
      if (args.dryRun) {
        console.log(`[pos-events-migrate] --dry-run: would run: ${s.ddl.split("\n")[0]}`);
        continue;
      }
      await conn.query(s.ddl);
      console.log(`[pos-events-migrate] added ${label}`);
    }

    if (!args.dryRun) {
      for (const s of STEPS) {
        if (!(await done(conn, dbName, s))) {
          console.error(`[pos-events-migrate] FATAL: step missing after migration: ${s.ddl.split("\n")[0]}`);
          process.exitCode = 1;
        }
      }
    }
  } finally {
    await conn.end();
  }
}

run().catch((err) => {
  console.error("[pos-events-migrate] failed:", err);
  process.exit(1);
});
