// Removes what the team created by hand while testing on the DEVELOPMENT
// database (agrishare-dev), keeping everything the seed scripts made:
//
//   node backend/scripts/remove-manual-dev-data.mjs --dry-run   list what would go
//   node backend/scripts/remove-manual-dev-data.mjs             remove it
//
// Kept: rows/accounts/files in the seed ledgers (test-data.ledger.dev.json,
// sample-farmers.ledger.dev.json, demo-data.ledger.dev.json), the MAO Admin
// account(s), and the Farmers' Association President accounts made by
// create-fa-presidents.mjs (fa-president-logins.dev.csv).
// Removed: farmers, accounts, distributions and announcements not made by a
// seed (with their requests, submissions, harvest reports, notifications and
// photos), the duplicate/wrong commodities (their records are moved to the
// right one first), sitios/associations no kept record uses, and the
// notifications and Activity Log entries of the testing.
// Take a backup first: node backend/scripts/backup-db.mjs --label=...
// A list of everything removed is written next to this script
// (removed-manual-dev-data.<date>.json, gitignored).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createClient } = require("@supabase/supabase-js");

const DRY = process.argv.includes("--dry-run");
// --live: the live project (only when the owner asks; back it up first).
const LIVE = process.argv.includes("--live");
const SUFFIX = LIVE ? "" : ".dev";
const here = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(fs.readFileSync(path.join(here, "..", LIVE ? ".env.seed" : ".env.seed.dev"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
if (!String(env.SUPABASE_URL).includes(LIVE ? "bofvqdywhyrlbzatvxve" : "peyyzxbjcugyqfdrrlyz")) {
  console.error(`Stopped: the env file isn't the ${LIVE ? "live" : "development"} project.`);
  process.exit(1);
}
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const readJson = (f, fallback) => (fs.existsSync(path.join(here, f)) ? JSON.parse(fs.readFileSync(path.join(here, f), "utf8")) : fallback);
const test = readJson(`test-data.ledger${SUFFIX}.json`, {});
const sample = readJson(`sample-farmers.ledger${SUFFIX}.json`, {});
const demo = readJson(`demo-data.ledger${SUFFIX}.json`, {});
const faCsv = fs.existsSync(path.join(here, `fa-president-logins${SUFFIX}.csv`)) ? fs.readFileSync(path.join(here, `fa-president-logins${SUFFIX}.csv`), "utf8") : "";

// Duplicate or wrong commodities: their records move to the right one.
const MERGE = { "Hybrid Rice Seeds": "Rice Seeds – Hybrid", "Rice Seeds (NSIC Rc222)": "Rice Seeds – Inbred (RCEF)", "RICE SEEDS-HYBRID": "Rice Seeds – Hybrid", Rice: "Rice Seeds – Inbred (RCEF)" };
// Not kg and not in the commodity list: removed with its records.
const DROP = ["Bio Plant Activator"];

async function all(table, select, build = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(sb.from(table).select(select)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
const must = async (p, what) => {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};
const chunks = (a, n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
async function del(table, col, ids, what = table) {
  if (!ids.length || DRY) return;
  for (const c of chunks(ids)) await must(sb.from(table).delete().in(col, c), `delete ${what}`);
}
const removed = {};
const note = (k, items) => { if (items.length) removed[k] = [...(removed[k] ?? []), ...items]; };

// ---------- what was made by a seed ----------
const seededFarmers = new Set([...(test.farmers ?? []).map((f) => f.farmer_id), ...(sample.farmers ?? []), ...(demo.farmers ?? [])]);
const seededEvents = new Set([...(test.events ?? []).map((e) => e.event_id), ...(demo.events ?? [])]);
const seededPosts = new Set([...(test.announcements ?? []).map((a) => a.announcement_id), ...(demo.announcements ?? [])]);
const seededUsers = new Set([...(test.authUsers ?? []).map((u) => u.id), ...(sample.authUsers ?? []), ...(demo.authUsers ?? [])]);
const keptNotifs = new Set([...(test.notifications ?? []), ...(demo.notifications ?? [])]);
const keptAudit = new Set([...(test.auditLogs ?? []), ...(demo.auditLogs ?? [])]);

// ---------- farmers (and their records) ----------
const farmers = await all("farmers", "farmer_id, first_name, surname, rsbsa_no, profile_id");
const goFarmers = farmers.filter((f) => !seededFarmers.has(f.farmer_id));
note("farmers", goFarmers.map((f) => `${f.first_name} ${f.surname} (${f.rsbsa_no})`));
const goFarmerIds = goFarmers.map((f) => f.farmer_id);

// ---------- distributions ----------
const events = await all("distribution_events", "event_id, program_name, barangay, event_date, is_deleted");
const goEvents = events.filter((e) => !seededEvents.has(e.event_id));
note("distributions", goEvents.map((e) => `${e.program_name} (${e.barangay}, ${e.event_date}${e.is_deleted ? ", already deleted in the app" : ""})`));
const goEventIds = goEvents.map((e) => e.event_id);

// ---------- announcements (a kept distribution's own schedule post stays) ----------
const keptEventIds = new Set(events.filter((e) => !goEventIds.includes(e.event_id) && !e.is_deleted).map((e) => e.event_id));
const posts = await all("announcements", "announcement_id, title, deleted_at, auto_for_distribution, linked_distribution_id, image_url");
const goPosts = posts.filter((p) => !seededPosts.has(p.announcement_id) && !(p.auto_for_distribution && keptEventIds.has(p.linked_distribution_id)));
note("announcements", goPosts.map((p) => `${p.title}${p.deleted_at ? " (already deleted in the app)" : ""}`));

// ---------- accounts ----------
const profiles = await all("profiles", "id, role, full_name");
const faEmails = new Set(faCsv.split(/\r?\n/).slice(1).map((l) => l.split(",")[2]).filter(Boolean));
const users = [];
for (let page = 1; ; page++) {
  const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw error;
  users.push(...data.users);
  if (data.users.length < 1000) break;
}
const roleOf = new Map(profiles.map((p) => [p.id, p]));
// The MAO Admin and every Farmers' Association President account always stay.
const goUsers = users.filter((u) => !seededUsers.has(u.id) && !["mao_admin", "fa_president"].includes(roleOf.get(u.id)?.role) && !faEmails.has(u.email));
note("accounts", goUsers.map((u) => `${u.email} (${roleOf.get(u.id)?.full_name ?? "no profile"})`));

// ---------- commodities ----------
const commodities = await all("commodities", "commodity_id, name");
const byName = new Map(commodities.map((c) => [c.name, c.commodity_id]));
const merges = Object.entries(MERGE).filter(([from, to]) => byName.has(from) && byName.has(to)).map(([from, to]) => ({ from, to, fromId: byName.get(from), toId: byName.get(to) }));
const drops = DROP.filter((n) => byName.has(n)).map((n) => ({ name: n, id: byName.get(n) }));
note("commodities", [...merges.map((m) => `${m.from} (its records moved to ${m.to})`), ...drops.map((d) => `${d.name} (with its records)`)]);

console.log(`${DRY ? "DRY RUN — " : ""}Removing from the ${LIVE ? "LIVE project" : "development database"}:`);
for (const [k, v] of Object.entries(removed)) console.log(`  ${k}: ${v.length}${v.length <= 60 ? `\n    - ${v.join("\n    - ")}` : ""}`);

if (!DRY) {
  // Records of removed farmers / distributions.
  const cvs = goFarmerIds.length ? await all("crop_validations", "validation_id, photo_url", (q) => q.in("farmer_id", goFarmerIds)) : [];
  const hrs = goFarmerIds.length ? await all("harvest_reports", "harvest_report_id, photo_path", (q) => q.in("farmer_id", goFarmerIds)) : [];
  const claimsOfEvents = goEventIds.length ? await all("distribution_claims", "claim_id", (q) => q.in("event_id", goEventIds)) : [];
  const claimsOfFarmers = goFarmerIds.length ? await all("distribution_claims", "claim_id, event_id", (q) => q.in("farmer_id", goFarmerIds)) : [];
  const goClaims = [...new Set([...claimsOfEvents, ...claimsOfFarmers].map((c) => c.claim_id))];
  note("proof of planting (of removed farmers)", cvs.map((c) => String(c.validation_id)));
  note("harvest reports (of removed farmers)", hrs.map((h) => String(h.harvest_report_id)));
  note("distribution claims", goClaims.map(String));

  // Commodities: move records, then remove.
  for (const m of merges) {
    for (const [table, col] of [["distribution_claims", "commodity_id"], ["requests", "commodity_id"], ["harvest_reports", "commodity_id"], ["farmers", "seed_program_id"]]) {
      await must(sb.from(table).update({ [col]: m.toId }).eq(col, m.fromId), `${table} → ${m.to}`);
    }
    // An event item: moved, or merged into the event's item of the right one.
    for (const it of await all("distribution_event_items", "event_item_id, event_id, quantity_allocated", (q) => q.eq("commodity_id", m.fromId))) {
      const [twin] = await must(sb.from("distribution_event_items").select("event_item_id, quantity_allocated").eq("event_id", it.event_id).eq("commodity_id", m.toId), "item twin");
      if (twin) {
        await must(sb.from("distribution_event_items").update({ quantity_allocated: Number(twin.quantity_allocated) + Number(it.quantity_allocated) }).eq("event_item_id", twin.event_item_id), "merge item");
        await must(sb.from("distribution_event_items").delete().eq("event_item_id", it.event_item_id), "merged item");
      } else {
        await must(sb.from("distribution_event_items").update({ commodity_id: m.toId }).eq("event_item_id", it.event_item_id), "move item");
      }
    }
    // Old variety links to its types go (the commodity is the right one now).
    const typeIds = (await all("commodity_types", "commodity_type_id", (q) => q.eq("commodity_id", m.fromId))).map((t) => t.commodity_type_id);
    for (const table of ["farmers", "distribution_claims", "requests", "harvest_reports"]) {
      if (typeIds.length) await must(sb.from(table).update({ commodity_type_id: null }).in("commodity_type_id", typeIds), `${table} type links`);
    }
    await must(sb.from("commodity_types").delete().eq("commodity_id", m.fromId), "commodity types");
  }
  for (const d of drops) {
    const reqs = await all("requests", "request_id", (q) => q.eq("commodity_id", d.id));
    note("requests", reqs.map((r) => `${r.request_id} (${d.name})`));
    await del("harvest_reports", "request_id", reqs.map((r) => r.request_id), "harvest links");
    await del("requests", "commodity_id", [d.id], "requests of dropped commodity");
    const items = await all("distribution_event_items", "event_item_id", (q) => q.eq("commodity_id", d.id));
    await del("distribution_claims", "commodity_id", [d.id], "claims of dropped commodity");
    await del("distribution_event_items", "event_item_id", items.map((i) => i.event_item_id));
    await del("harvest_reports", "commodity_id", [d.id], "harvests of dropped commodity");
    await must(sb.from("farmers").update({ seed_program_id: null }).eq("seed_program_id", d.id), "seed program");
    const dropTypes = (await all("commodity_types", "commodity_type_id", (q) => q.eq("commodity_id", d.id))).map((t) => t.commodity_type_id);
    for (const table of ["farmers", "distribution_claims", "requests", "harvest_reports"]) {
      if (dropTypes.length) await must(sb.from(table).update({ commodity_type_id: null }).in("commodity_type_id", dropTypes), `${table} type links`);
    }
    await del("commodity_types", "commodity_id", [d.id]);
  }

  // Requests of removed farmers.
  const reqs = goFarmerIds.length ? await all("requests", "request_id", (q) => q.in("farmer_id", goFarmerIds)) : [];
  note("requests", reqs.map((r) => String(r.request_id)));

  // Announcements first (they point at distributions).
  await del("announcement_reads", "announcement_id", goPosts.map((p) => p.announcement_id));
  await del("announcement_hides", "announcement_id", goPosts.map((p) => p.announcement_id));
  await del("announcements", "announcement_id", goPosts.map((p) => p.announcement_id));
  await must(sb.from("announcements").update({ linked_distribution_id: null }).in("linked_distribution_id", goEventIds.length ? goEventIds : [0]), "unlink posts");

  await must(sb.from("harvest_reports").update({ distribution_claim_id: null }).in("distribution_claim_id", goClaims.length ? goClaims : [0]), "harvest claim links");
  await must(sb.from("harvest_reports").update({ request_id: null }).in("request_id", reqs.length ? reqs.map((r) => r.request_id) : [0]), "harvest request links");
  await del("distribution_claims", "claim_id", goClaims);
  await del("distribution_event_items", "event_id", goEventIds);
  await del("distribution_events", "event_id", goEventIds);
  // Kept distributions that lost beneficiaries: the count follows.
  for (const ev of new Set(claimsOfFarmers.map((c) => c.event_id).filter((e) => !goEventIds.includes(e)))) {
    const n = (await all("distribution_claims", "farmer_id", (q) => q.eq("event_id", ev))).length;
    await must(sb.from("distribution_events").update({ beneficiaries_count: n }).eq("event_id", ev), "beneficiaries count");
  }

  await del("crop_validation_location_matches", "validation_id", cvs.map((c) => c.validation_id));
  await del("crop_validations", "validation_id", cvs.map((c) => c.validation_id));
  await del("harvest_reports", "harvest_report_id", hrs.map((h) => h.harvest_report_id));
  await del("requests", "request_id", reqs.map((r) => r.request_id));
  await del("farm_duplicate_reviews", "farmer_a", goFarmerIds);
  await del("farm_duplicate_reviews", "farmer_b", goFarmerIds);
  await del("announcement_reads", "farmer_id", goFarmerIds);
  await del("announcement_hides", "farmer_id", goFarmerIds);
  await del("farmer_farmer_types", "farmer_id", goFarmerIds);
  const parcels = goFarmerIds.length ? await all("farm_parcels", "parcel_id", (q) => q.in("farmer_id", goFarmerIds)) : [];
  await del("crops", "parcel_id", parcels.map((p) => p.parcel_id));
  await del("farm_parcels", "farmer_id", goFarmerIds);
  await del("addresses", "farmer_id", goFarmerIds);
  await del("farmers", "farmer_id", goFarmerIds);

  for (const m of merges) await must(sb.from("commodities").delete().eq("commodity_id", m.fromId), `remove ${m.from}`);
  for (const d of drops) await must(sb.from("commodities").delete().eq("commodity_id", d.id), `remove ${d.name}`);

  // Notifications and Activity Log entries of the testing (before the
  // accounts: an entry points at the account that acted).
  const notifs = (await all("user_notifications", "id")).filter((n) => !keptNotifs.has(n.id)).map((n) => n.id);
  note("notifications", [`${notifs.length} rows`]);
  await del("user_notifications", "id", notifs);
  const audit = (await all("audit_logs", "log_id")).filter((a) => !keptAudit.has(a.log_id)).map((a) => a.log_id);
  note("activity log entries", [`${audit.length} rows`]);
  await del("audit_logs", "log_id", audit);

  // Accounts (and their avatars).
  for (const u of goUsers) {
    const { error } = await sb.auth.admin.deleteUser(u.id);
    if (error) throw new Error(`delete account ${u.email}: ${error.message}`);
  }

  // Sitios / associations no kept record uses (and not made by a seed).
  const seededSitios = new Set([...(test.sitios ?? []).map((s) => s.id), ...(sample.sitios ?? []), ...(demo.sitios ?? [])]);
  const usedSitios = new Set([...(await all("addresses", "sitio_id")).map((a) => a.sitio_id), ...(await all("farm_parcels", "sitio_id")).map((p) => p.sitio_id)].filter(Boolean));
  const goSitios = (await all("sitios", "id, name, barangay_id")).filter((s) => !seededSitios.has(s.id) && !usedSitios.has(s.id));
  note("sitios/puroks", goSitios.map((s) => s.name));
  await del("sitios", "id", goSitios.map((s) => s.id));
  const seededAssoc = new Set([...(test.associations ?? []).map((a) => a.id), ...(demo.associations ?? [])]);
  const usedAssoc = new Set((await all("farmers", "association_id")).map((f) => f.association_id).filter(Boolean));
  const goAssoc = (await all("associations", "id, name")).filter((a) => !seededAssoc.has(a.id) && !usedAssoc.has(a.id));
  note("associations", goAssoc.map((a) => a.name));
  await del("associations", "id", goAssoc.map((a) => a.id));

  // Uploaded files no kept record uses.
  const used = {
    avatars: new Set((await all("profiles", "id")).map((p) => p.id)),
    "crop-validation-photos": new Set((await all("crop_validations", "photo_url")).map((c) => c.photo_url).filter(Boolean)),
    "harvest-photos": new Set((await all("harvest_reports", "photo_path")).map((h) => h.photo_path).filter(Boolean)),
    "announcement-images": new Set((await all("announcements", "image_url")).map((a) => a.image_url).filter(Boolean)),
  };
  const files = [];
  for (const bucket of Object.keys(used)) {
    const walk = async (prefix) => {
      const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000 });
      if (error) throw new Error(`${bucket}: ${error.message}`);
      for (const o of data) {
        const p = prefix ? `${prefix}/${o.name}` : o.name;
        if (o.id === null) await walk(p);
        else {
          const keep = bucket === "avatars" ? used.avatars.has(p.split("/")[0]) : used[bucket].has(p);
          if (!keep) files.push({ bucket, path: p });
        }
      }
    };
    await walk("");
  }
  note("files", files.map((f) => `${f.bucket}/${f.path}`));
  for (const bucket of Object.keys(used)) {
    const paths = files.filter((f) => f.bucket === bucket).map((f) => f.path);
    for (const c of chunks(paths, 100)) await sb.storage.from(bucket).remove(c);
  }

  const out = path.join(here, `removed-manual-${LIVE ? "live" : "dev"}-data.${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(out, JSON.stringify(removed, null, 1));
  console.log(`\nDone. Removed (full list): ${out}`);
  for (const [k, v] of Object.entries(removed)) console.log(`  ${k}: ${v.length}`);
}
