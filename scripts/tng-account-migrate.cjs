/* eslint-disable no-console */
/**
 * Touch 'n Go account (2026-12-05).
 *
 * 1. Adds 'tng' to every account / payment-method ENUM column:
 *      orders.payment_method, expenses.paid_from, assets.paid_from,
 *      asset_payments.paid_from, income_entries.account,
 *      payouts.from_account, payouts.paid_into
 *    Each column keeps its existing values, order, NULL-ability and default;
 *    'tng' is appended at the end (appending to an ENUM never rewrites rows).
 * 2. Backfills hand-delivered orders with no payment method to
 *    'bank_transfer' (owner: hand delivery is paid by bank transfer).
 *
 * Idempotent: a column that already has 'tng' is skipped; the backfill only
 * touches rows whose payment_method IS NULL.
 * Checks are keyed off the LIVE `SELECT DATABASE()`, never DB_NAME (see the
 * "Migration DB_NAME trap": prod's .env.local carries the DEV schema name).
 *
 * Run (dev):
 *   node scripts/tng-account-migrate.cjs --dry-run
 *   node scripts/tng-account-migrate.cjs --expect-db=ninjaz_3dn
 * Run (prod, human-approved step):
 *   node scripts/tng-account-migrate.cjs --expect-db=ninjaz_3dnp
 */

const mysql = require("mysql2/promise");
const fs = require("node:fs");
const path = require("node:path");

const TAG = "[tng-migrate]";
const COLUMNS = [
  ["orders", "payment_method"],
  ["expenses", "paid_from"],
  ["assets", "paid_from"],
  ["asset_payments", "paid_from"],
  ["income_entries", "account"],
  ["payouts", "from_account"],
  ["payouts", "paid_into"],
];
const HAND_DELIVERY_NAME = "Hand delivery";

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

async function columnInfo(conn, dbName, table, column) {
  const [rows] = await conn.query(
    `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [dbName, table, column],
  );
  return rows[0] || null;
}

/** "enum('a','b')" -> ["a","b"] */
function enumValues(columnType) {
  const m = /^enum\((.*)\)$/i.exec(columnType);
  if (!m) return null;
  return [...m[1].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'"));
}

function buildDdl(table, column, info) {
  const values = enumValues(info.COLUMN_TYPE);
  const list = [...values, "tng"].map((v) => `'${v.replace(/'/g, "''")}'`).join(",");
  const nullSql = info.IS_NULLABLE === "YES" ? "NULL" : "NOT NULL";
  let defSql = "";
  if (info.COLUMN_DEFAULT !== null && info.COLUMN_DEFAULT !== undefined) {
    // MariaDB reports string defaults already quoted ('bank'); NULL as the word NULL.
    const d = String(info.COLUMN_DEFAULT);
    defSql = d.toUpperCase() === "NULL" ? " DEFAULT NULL" : ` DEFAULT ${d.startsWith("'") ? d : `'${d}'`}`;
  }
  return `ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ENUM(${list}) ${nullSql}${defSql}`;
}

async function run() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL || process.env.NEXT_PUBLIC_DATABASE_URL;
  if (!url) throw new Error(`${TAG} DATABASE_URL not set`);

  const conn = await mysql.createConnection(url);
  try {
    const [dbRows] = await conn.query("SELECT DATABASE() AS db");
    const dbName = dbRows[0].db;
    console.log(`${TAG} connected to ${dbName}`);
    if (args.expectDb && args.expectDb !== dbName) {
      console.error(`${TAG} FATAL: --expect-db=${args.expectDb} but connected to ${dbName}. Aborting.`);
      process.exitCode = 1;
      return;
    }

    // 1. ENUM columns
    for (const [table, column] of COLUMNS) {
      const info = await columnInfo(conn, dbName, table, column);
      if (!info) {
        console.error(`${TAG} FATAL: ${table}.${column} not found in ${dbName}`);
        process.exitCode = 1;
        return;
      }
      const values = enumValues(info.COLUMN_TYPE);
      if (!values) {
        console.error(`${TAG} FATAL: ${table}.${column} is not an ENUM (${info.COLUMN_TYPE})`);
        process.exitCode = 1;
        return;
      }
      if (values.includes("tng")) {
        console.log(`${TAG} ${table}.${column} already has 'tng' - skip`);
        continue;
      }
      const ddl = buildDdl(table, column, info);
      console.log(`${TAG} ${table}.${column}: ${info.COLUMN_TYPE} ${info.IS_NULLABLE === "YES" ? "NULL" : "NOT NULL"} default=${info.COLUMN_DEFAULT}`);
      if (args.dryRun) {
        console.log(`${TAG}   --dry-run would run: ${ddl}`);
      } else {
        await conn.query(ddl);
        const after = await columnInfo(conn, dbName, table, column);
        const ok =
          enumValues(after.COLUMN_TYPE).includes("tng") &&
          after.IS_NULLABLE === info.IS_NULLABLE &&
          String(after.COLUMN_DEFAULT) === String(info.COLUMN_DEFAULT);
        console.log(`${TAG}   now ${after.COLUMN_TYPE} ${after.IS_NULLABLE === "YES" ? "NULL" : "NOT NULL"} default=${after.COLUMN_DEFAULT} ${ok ? "OK" : "MISMATCH"}`);
        if (!ok) {
          process.exitCode = 1;
          return;
        }
      }
    }

    // 2. Backfill hand-delivered orders
    const [cnt] = await conn.query(
      "SELECT COUNT(*) AS n FROM `orders` WHERE `shipping_service_name` = ? AND `payment_method` IS NULL",
      [HAND_DELIVERY_NAME],
    );
    console.log(`${TAG} hand-delivered orders with no payment method: ${cnt[0].n}`);
    if (Number(cnt[0].n) > 0) {
      if (args.dryRun) {
        console.log(`${TAG}   --dry-run would set them to 'bank_transfer'`);
      } else {
        const [res] = await conn.query(
          "UPDATE `orders` SET `payment_method` = 'bank_transfer' WHERE `shipping_service_name` = ? AND `payment_method` IS NULL",
          [HAND_DELIVERY_NAME],
        );
        console.log(`${TAG}   set ${res.affectedRows} to 'bank_transfer'`);
      }
    }
  } finally {
    await conn.end();
  }
}

run().catch((err) => {
  console.error(`${TAG} failed:`, err);
  process.exit(1);
});
