// A full backup of a database, read-only, as JSON (one file per table) plus
// the sign-in accounts and the uploaded files:
//
//   node backend/scripts/backup-db.mjs              development database (agrishare-dev)
//   node backend/scripts/backup-db.mjs --live       the live project
//   node backend/scripts/backup-db.mjs --no-files   skip downloading the uploaded files
//
// Written to backend/backups/<dev|live>-<label>-<date>/ (gitignored):
//   tables/<table>.json   every row of each public table
//   auth-users.json       the sign-in accounts (id, email, metadata, bans; no passwords)
//   auth-users-full.json  the same rows from auth.users with their password hashes (to restore logins)
//   storage/<bucket>/...  the uploaded files (photos, avatars), and storage-objects.json
//   summary.json          row counts
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { createClient } = require("@supabase/supabase-js");

const LIVE = process.argv.includes("--live");
const FILES = !process.argv.includes("--no-files");
const label = (process.argv.find((a) => a.startsWith("--label=")) ?? "--label=backup").slice(8);
const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, "..", LIVE ? ".env.seed" : ".env.seed.dev");
const env = Object.fromEntries(fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const REF = LIVE ? "bofvqdywhyrlbzatvxve" : "peyyzxbjcugyqfdrrlyz";
if (!String(env.SUPABASE_URL).includes(REF)) throw new Error(`${envFile} isn't the ${LIVE ? "live" : "development"} project.`);
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const date = new Date().toISOString().slice(0, 10);
const out = path.join(here, "..", "backups", `${LIVE ? "live" : "dev"}-${label}-${date}`);
fs.mkdirSync(path.join(out, "tables"), { recursive: true });
console.log(`Backing up the ${LIVE ? "LIVE" : "development"} database to ${out}`);

// SQL through db-query.mjs (read-only statements only).
const sql = (q) => JSON.parse(execFileSync(process.execPath, [path.join(here, "db-query.mjs"), q], { env: { ...process.env, ...(LIVE ? {} : { AGRISHARE_DB: "dev" }) }, maxBuffer: 1 << 30 }).toString());

const tables = sql("select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1").map((r) => r.t);
const summary = { database: LIVE ? "live" : "dev", at: new Date().toISOString(), tables: {} };
for (const t of tables) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(t).select("*").range(from, from + 999);
    if (error) throw new Error(`${t}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  fs.writeFileSync(path.join(out, "tables", `${t}.json`), JSON.stringify(rows, null, 1));
  summary.tables[t] = rows.length;
}

const users = [];
for (let page = 1; ; page++) {
  const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw error;
  users.push(...data.users.map((u) => ({ id: u.id, email: u.email, user_metadata: u.user_metadata, app_metadata: u.app_metadata, banned_until: u.banned_until ?? null, created_at: u.created_at })));
  if (data.users.length < 1000) break;
}
fs.writeFileSync(path.join(out, "auth-users.json"), JSON.stringify(users, null, 1));
summary.authUsers = users.length;
const fullUsers = sql("select id, email, encrypted_password, raw_user_meta_data, raw_app_meta_data, banned_until, email_confirmed_at, created_at from auth.users order by created_at");
fs.writeFileSync(path.join(out, "auth-users-full.json"), JSON.stringify(fullUsers, null, 1));

const objects = sql("select bucket_id, name, metadata ->> 'mimetype' as mimetype, created_at from storage.objects order by bucket_id, name");
fs.writeFileSync(path.join(out, "storage-objects.json"), JSON.stringify(objects, null, 1));
summary.storageObjects = objects.length;
if (FILES) {
  let saved = 0;
  for (const o of objects) {
    const { data, error } = await sb.storage.from(o.bucket_id).download(o.name);
    if (error || !data) continue;
    const file = path.join(out, "storage", o.bucket_id, ...o.name.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await data.arrayBuffer()));
    saved++;
  }
  summary.storageFilesSaved = saved;
}
fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
