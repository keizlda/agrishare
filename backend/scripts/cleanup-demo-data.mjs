// Takes out the demo data added by seed-demo-data.mjs and puts back what it
// changed (from demo-data.ledger(.dev).json):
//
//   node backend/scripts/cleanup-demo-data.mjs           development database
//   node backend/scripts/cleanup-demo-data.mjs --live    the live project (only when the owner asks)
//
// Then `node backend/scripts/seed-demo-data.mjs` adds it again — a fresh demo.
// The six demo Farmers' Association Presidents keep password123 (an old
// password can't be put back; give a new one in Settings if needed).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createClient } = require("@supabase/supabase-js");

const LIVE = process.argv.includes("--live");
const here = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(fs.readFileSync(path.join(here, "..", LIVE ? ".env.seed" : ".env.seed.dev"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
if (!String(env.SUPABASE_URL).includes(LIVE ? "bofvqdywhyrlbzatvxve" : "peyyzxbjcugyqfdrrlyz")) {
  console.error(`Stopped: the env file isn't the ${LIVE ? "live" : "development"} project.`);
  process.exit(1);
}
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const LEDGER_FILE = path.join(here, LIVE ? "demo-data.ledger.json" : "demo-data.ledger.dev.json");
if (!fs.existsSync(LEDGER_FILE)) {
  console.log("No demo data ledger: nothing to take out.");
  process.exit(0);
}
const L = JSON.parse(fs.readFileSync(LEDGER_FILE, "utf8"));
// Supabase calls are retried on a dropped connection (the query builder runs
// again each time it's awaited).
const NETWORK = /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|network/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const must = async (p, what) => {
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await p; } catch (e) { res = { error: e }; }
    if (!res.error) return res.data;
    if (attempt < 6 && NETWORK.test(String(res.error.message ?? res.error))) { await sleep(1500 * attempt); continue; }
    throw new Error(`${what}: ${res.error.message ?? res.error}`);
  }
};
const chunks = (a, n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
async function del(table, col, ids) {
  for (const c of chunks([...new Set(ids)])) await must(sb.from(table).delete().in(col, c), `delete ${table}`);
}
async function rows(table, select, col, ids) {
  const out = [];
  for (const c of chunks([...new Set(ids)])) out.push(...(await must(sb.from(table).select(select).in(col, c), table)));
  return out;
}
console.log(`Taking out the demo data from the ${LIVE ? "LIVE project" : "development database"}…`);
// The deletes and restores below write their own Activity Log entries and
// notifications; those are removed at the end.
const auditMark = (await must(sb.from("audit_logs").select("log_id").order("log_id", { ascending: false }).limit(1), "audit mark"))[0]?.log_id ?? 0;
const notifMark = (await must(sb.from("user_notifications").select("id").order("id", { ascending: false }).limit(1), "notification mark"))[0]?.id ?? 0;

// Posts (incl. the automatic schedule posts of demo distributions).
const autoPosts = L.events?.length ? (await rows("announcements", "announcement_id", "linked_distribution_id", L.events)).map((r) => r.announcement_id) : [];
const posts = [...(L.announcements ?? []), ...autoPosts];
await del("announcement_reads", "announcement_id", posts);
await del("announcement_hides", "announcement_id", posts);
await del("announcements", "announcement_id", posts);

// Requests, harvest reports, proof of planting (and the farm points their approval set).
await must(sb.from("harvest_reports").update({ request_id: null }).in("request_id", L.requests?.length ? L.requests : [0]), "harvest links");
await del("requests", "request_id", L.requests ?? []);
await del("harvest_reports", "harvest_report_id", L.harvests ?? []);
const cvs = L.validations?.length ? await rows("crop_validations", "validation_id, farmer_id, latitude, longitude, status", "validation_id", L.validations) : [];
for (const v of cvs.filter((x) => x.status === "approved" && x.latitude != null)) {
  await must(sb.from("farm_parcels").update({ farm_latitude: null, farm_longitude: null, farm_location_source: null, farm_location_set_at: null })
    .eq("farmer_id", v.farmer_id).eq("farm_location_source", "proof_of_planting").eq("farm_latitude", v.latitude).eq("farm_longitude", v.longitude), "farm point");
}
await del("crop_validation_location_matches", "validation_id", L.validations ?? []);
await del("crop_validations", "validation_id", L.validations ?? []);

// Distributions.
await must(sb.from("harvest_reports").update({ distribution_claim_id: null }).in("distribution_claim_id", L.claims?.length ? L.claims : [0]), "claim links");
await del("distribution_claims", "claim_id", L.claims ?? []);
await del("distribution_event_items", "event_item_id", L.eventItems ?? []);
await del("distribution_events", "event_id", L.events ?? []);

// Changes put back (newest first).
let skipped = 0;
for (const ch of [...(L.changes ?? [])].reverse()) {
  if (ch.table === "auth.password") { skipped++; continue; }
  if (ch.table === "auth.users") {
    const { error } = await sb.auth.admin.updateUserById(ch.id, { user_metadata: ch.old.user_metadata });
    if (error) console.log(`  (couldn't restore ${ch.id}: ${error.message})`);
    continue;
  }
  await must(sb.from(ch.table).update(ch.old).eq(ch.key, ch.id), `restore ${ch.table} ${ch.id}`);
}

// Demo farmers, their accounts and files.
const farmers = L.farmers ?? [];
if (farmers.length) {
  await del("farm_duplicate_reviews", "farmer_a", farmers);
  await del("farm_duplicate_reviews", "farmer_b", farmers);
  await del("announcement_reads", "farmer_id", farmers);
  await del("announcement_hides", "farmer_id", farmers);
  await del("farmer_farmer_types", "farmer_id", farmers);
  const parcels = await rows("farm_parcels", "parcel_id", "farmer_id", farmers);
  await del("crops", "parcel_id", parcels.map((p) => p.parcel_id));
  await del("farm_parcels", "farmer_id", farmers);
  await del("addresses", "farmer_id", farmers);
  await del("farmers", "farmer_id", farmers);
}
for (const id of L.authUsers ?? []) {
  const { error } = await sb.auth.admin.deleteUser(id);
  if (error && !/not found/i.test(error.message)) console.log(`  (account ${id}: ${error.message})`);
}
for (const bucket of [...new Set((L.storage ?? []).map((s) => s.bucket))]) {
  for (const c of chunks((L.storage ?? []).filter((s) => s.bucket === bucket).map((s) => s.path), 100)) await sb.storage.from(bucket).remove(c);
}

// Lists and commodities the demo added (if nothing else uses them by now).
await must(sb.from("farmers").update({ association_id: null }).in("association_id", L.associations?.length ? L.associations : [0]), "association links");
await del("associations", "id", L.associations ?? []);
const usedSitios = new Set([...(await must(sb.from("addresses").select("sitio_id").in("sitio_id", L.sitios?.length ? L.sitios : [0]), "addresses")).map((r) => r.sitio_id), ...(await must(sb.from("farm_parcels").select("sitio_id").in("sitio_id", L.sitios?.length ? L.sitios : [0]), "parcels")).map((r) => r.sitio_id)]);
await del("sitios", "id", (L.sitios ?? []).filter((id) => !usedSitios.has(id)));
await del("commodities", "commodity_id", L.commodities ?? []);

// Its notifications and Activity Log entries.
await del("user_notifications", "id", L.notifications ?? []);
await del("audit_logs", "log_id", L.auditLogs ?? []);

await must(sb.from("audit_logs").delete().gt("log_id", auditMark), "cleanup's own log entries");
await must(sb.from("user_notifications").delete().gt("id", notifMark), "cleanup's own notifications");
fs.rmSync(LEDGER_FILE);
console.log(`Done.${skipped ? " (The six demo Farmers' Association Presidents keep password123.)" : ""}`);
