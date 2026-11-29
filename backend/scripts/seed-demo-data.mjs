// Demo data for the client presentation (all fictional):
//
//   node backend/scripts/seed-demo-data.mjs              development database
//   node backend/scripts/cleanup-demo-data.mjs           take it all out again (and undo the changes)
//   add --live to either for the live project (only when the owner asks)
//
// On top of the seeded farmers (seed-barangay-sample.mjs, seed-test-data.mjs):
// - reference data: barangay map centres (approximate), Purok 1–7 and named
//   sitios added by each barangay's Farmers' Association President, one
//   "<Barangay> Farmers Association" per barangay, the commodity list with
//   kg/ha rates and types of farmer;
// - accounts: realistic names for the Farmers' Association Presidents (six
//   demo ones sign in with password123), the MAO Admin's and five demo
//   farmers' default-password reminders off;
// - farmers: Langapod (the pilot) gets the most; registration dates spread
//   over 2026; one duplicate-land pair and one near-duplicate name pair;
//   sample "family" records that shared a phone number and farm size made
//   distinct (so only the intended pair looks like duplicate land);
// - distributions (Completed and Ongoing), proof of planting (approved,
//   pending, rejected; one pair 20 m apart, one 80 m apart), harvest reports,
//   requests (some filed or recommended by the Farmers' Association
//   President) and announcements, written the way the apps write them so the
//   database's own notifications and Activity Log entries follow — then dated
//   to when each step "happened" and credited to who did it.
//
// Everything added, and the old value of everything changed, is in
// demo-data.ledger(.dev).json (gitignored); cleanup-demo-data.mjs uses it.
// Re-running after a finished run changes nothing.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createClient } = require("@supabase/supabase-js");

// ---------------------------------------------------------------- setup
const LIVE = process.argv.includes("--live");
const here = path.dirname(fileURLToPath(import.meta.url));
const readEnv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const env = readEnv(path.join(here, "..", LIVE ? ".env.seed" : ".env.seed.dev"));
const REF = LIVE ? "bofvqdywhyrlbzatvxve" : "peyyzxbjcugyqfdrrlyz";
if (!String(env.SUPABASE_URL).includes(REF)) {
  console.error(`Stopped: the env file isn't the ${LIVE ? "live" : "development"} project.`);
  process.exit(1);
}
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const LEDGER_FILE = path.join(here, LIVE ? "demo-data.ledger.json" : "demo-data.ledger.dev.json");
const EMPTY = { batch: "demo-2026-11", complete: false, farmers: [], authUsers: [], events: [], eventItems: [], claims: [], validations: [], harvests: [], requests: [], announcements: [], notifications: [], auditLogs: [], sitios: [], associations: [], commodities: [], storage: [], changes: [] };
const ledger = fs.existsSync(LEDGER_FILE) ? { ...EMPTY, ...JSON.parse(fs.readFileSync(LEDGER_FILE, "utf8")) } : structuredClone(EMPTY);
const save = () => fs.writeFileSync(LEDGER_FILE, JSON.stringify(ledger, null, 1));
if (ledger.complete) {
  console.log("The demo data is already in place (ledger says complete). Nothing to do. To start over: node backend/scripts/cleanup-demo-data.mjs");
  process.exit(0);
}
if (ledger.farmers.length || ledger.events.length || ledger.changes.length) {
  console.error("An earlier run stopped partway. Run node backend/scripts/cleanup-demo-data.mjs first, then seed again.");
  process.exit(1);
}
console.log(`Seeding the demo data into the ${LIVE ? "LIVE project" : "development database (agrishare-dev)"}…`);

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
async function all(table, select, build = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const data = await must(build(sb.from(table).select(select)).range(from, from + 999), table);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
const chunks = (a, n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// Deterministic randomness.
let seed = 20261129;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + rnd() * (b - a);
const int = (a, b) => Math.floor(between(a, b + 1));
const chance = (p) => rnd() < p;
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const round2 = (n) => Math.round(n * 100) / 100;

// Philippine time.
const at = (date, hhmm = "09:00") => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const addDays = (date, n) => new Date(new Date(`${date}T12:00:00+08:00`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = "2026-11-29";
const NOW = Date.now();
const cap = (iso) => new Date(Math.min(new Date(iso).getTime(), NOW - 60_000)).toISOString();
const randomDate = (from, to) => addDays(from, int(0, Math.round((new Date(to) - new Date(from)) / 86_400_000)));
const READ_BEFORE = at("2026-11-18", "00:00");

// A change to an existing row, kept so cleanup-demo-data.mjs can undo it.
async function change(table, keyCol, keyVal, values, what) {
  const [row] = await must(sb.from(table).select(Object.keys(values).join(",")).eq(keyCol, keyVal), `read ${what}`);
  if (!row) return;
  const old = {};
  for (const k of Object.keys(values)) if (JSON.stringify(row[k]) !== JSON.stringify(values[k])) old[k] = row[k];
  if (!Object.keys(old).length) return;
  ledger.changes.push({ table, key: keyCol, id: keyVal, old });
  await must(sb.from(table).update(Object.fromEntries(Object.keys(old).map((k) => [k, values[k]]))).eq(keyCol, keyVal), `change ${what}`);
}

// ---------------------------------------------------------------- notifications + Activity Log of each step
let notifMark = 0;
let auditMark = 0;
async function marks() {
  notifMark = (await must(sb.from("user_notifications").select("id").order("id", { ascending: false }).limit(1), "notification mark"))[0]?.id ?? 0;
  auditMark = (await must(sb.from("audit_logs").select("log_id").order("log_id", { ascending: false }).limit(1), "audit mark"))[0]?.log_id ?? 0;
}
// What the triggers just wrote: dated `when`, credited to `actor` ({ id, role }).
async function stamp(when, actor) {
  const t = cap(when);
  const notes = await all("user_notifications", "id", (q) => q.gt("id", notifMark).order("id"));
  if (notes.length) {
    for (const c of chunks(notes.map((n) => n.id))) {
      await must(sb.from("user_notifications").update({ created_at: t, is_read: t < READ_BEFORE, read_at: t < READ_BEFORE ? t : null }).in("id", c), "date notifications");
    }
    ledger.notifications.push(...notes.map((n) => n.id));
    notifMark = notes.at(-1).id;
  }
  const logs = await all("audit_logs", "log_id", (q) => q.gt("log_id", auditMark).order("log_id"));
  if (logs.length) {
    for (const c of chunks(logs.map((l) => l.log_id))) {
      await must(sb.from("audit_logs").update({ created_at: t, ...(actor ? { actor_id: actor.id, user_role: actor.role } : {}) }).in("log_id", c), "date activity log");
    }
    ledger.auditLogs.push(...logs.map((l) => l.log_id));
    auditMark = logs.at(-1).log_id;
  }
}

// Housekeeping changes (dates, links, reminders): no Activity Log entries or
// notifications for them.
async function discard() {
  await must(sb.from("audit_logs").delete().gt("log_id", auditMark), "discard log");
  await must(sb.from("user_notifications").delete().gt("id", notifMark), "discard notifications");
}

// Farms that look like the same land only by chance (same purok and exactly
// the same farm size): the later one's size is nudged, so the one intended
// pair (Rosalinda Sabanal, login 418204) is the only duplicate.
export async function separateLookalikes(farmers, changeFn, discardFn) {
  const groups = new Map();
  for (const f of farmers) {
    if (!f.parcel || !f.bid || f.status !== "active") continue;
    const k = `${f.bid}|${f.addresses?.[0]?.sitio_id}|${Number(f.size).toFixed(2)}`;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  let n = 0;
  for (const g of groups.values()) {
    if (g.length < 2 || g.some((f) => f.login === "418204")) continue;
    for (const [i, f] of g.slice(1).entries()) {
      const size = Math.round(Math.min(4.9, Math.max(0.3, f.size + (i % 2 ? -1 : 1) * (0.15 + 0.1 * i))) * 100) / 100;
      await changeFn("farm_parcels", "parcel_id", f.parcel.parcel_id, { farm_size_hectares: size }, `farm size ${f.name}`);
      n++;
    }
  }
  await discardFn();
  console.log(`  farms that only looked alike: ${n} sizes nudged`);
}

// ---------------------------------------------------------------- images (generated, no people)
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
async function fieldPhoto(caption, look = {}) {
  const w = 1280, h = 960, horizon = int(290, 380);
  const [top, bottom] = look.field ?? pick([["#8cc06a", "#4f8f37"], ["#9ccf6f", "#5a9a3c"], ["#7fb35e", "#3f7f30"]]);
  const rowColor = look.rowColor ?? "#2f7a33";
  const rows = Array.from({ length: 17 }, (_, i) => {
    const x = (i - 8) * 170;
    return `<path d="M${w / 2 + x * 0.12} ${horizon} L${w / 2 + x * 1.7 - 36} ${h} L${w / 2 + x * 1.7 + 36} ${h} Z" fill="${rowColor}" opacity="0.5"/>`;
  }).join("");
  const trees = Array.from({ length: int(3, 7) }, () => { const x = int(30, 1250), s = int(18, 34); return `<circle cx="${x}" cy="${horizon - s}" r="${s}" fill="#3d7a3a"/><rect x="${x - 3}" y="${horizon - s}" width="6" height="${s}" fill="#5b4630"/>`; }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8cc8ec"/><stop offset="1" stop-color="#e3f2f8"/></linearGradient>
    <linearGradient id="field" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
    <rect width="${w}" height="${horizon}" fill="url(#sky)"/><circle cx="${int(120, 1160)}" cy="${int(80, 150)}" r="50" fill="#ffe08a"/>
    <path d="M0 ${horizon} Q 320 ${horizon - int(40, 90)} 640 ${horizon} T 1280 ${horizon} V ${horizon + 10} H 0 Z" fill="#6d9f55"/>${trees}
    <rect y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#field)"/>${rows}
    <rect y="${h - 92}" width="${w}" height="92" fill="#0b1f12" opacity="0.55"/>
    <text x="32" y="${h - 38}" font-family="Segoe UI, Arial, sans-serif" font-size="30" fill="#f1f7f2">${xml(caption)}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}
async function postPhoto(kind, caption) {
  if (kind === "harvest") return fieldPhoto(caption, { field: ["#e2c15a", "#b48a2c"], rowColor: "#9c7424" });
  if (kind !== "sacks") return fieldPhoto(caption);
  const w = 1280, h = 860;
  const sacks = Array.from({ length: 9 }, (_, i) => { const x = 90 + (i % 5) * 230, y = 250 + Math.floor(i / 5) * 230; return `<rect x="${x}" y="${y}" rx="28" width="190" height="230" fill="#f3ead3" stroke="#c9b98f" stroke-width="5"/><rect x="${x + 30}" y="${y + 70}" width="130" height="70" fill="#3f8f3a"/><text x="${x + 95}" y="${y + 116}" text-anchor="middle" font-family="Segoe UI, Arial" font-size="30" font-weight="700" fill="#fff">SEEDS</text>`; }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#e8efe4"/><rect y="${h - 220}" width="${w}" height="220" fill="#b9a27a"/>${sacks}
    <rect y="${h - 92}" width="${w}" height="92" fill="#0b1f12" opacity="0.55"/><text x="32" y="${h - 38}" font-family="Segoe UI, Arial, sans-serif" font-size="30" fill="#f1f7f2">${xml(caption)}</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}
// Auth and storage calls, retried on a dropped connection too.
async function retry(fn, what) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fn(); } catch (e) { res = { error: e }; }
    if (!res?.error) return res?.data;
    if (attempt < 6 && NETWORK.test(String(res.error.message ?? res.error))) { await sleep(1500 * attempt); continue; }
    throw new Error(`${what}: ${res.error.message ?? res.error}`);
  }
}
async function upload(bucket, p, buf) {
  await retry(() => sb.storage.from(bucket).upload(p, buf, { contentType: "image/jpeg", upsert: true }), `upload ${bucket}/${p}`);
  ledger.storage.push({ bucket, path: p });
}
async function avatarFor(rsbsa, first, last) {
  try {
    const res = await fetch(`https://api.dicebear.com/9.x/personas/svg?seed=${encodeURIComponent(rsbsa)}&size=512&backgroundColor=e3efe0,dff1ec,e3ecf8,fbefd9`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(String(res.status));
    return await sharp(Buffer.from(await res.arrayBuffer()), { density: 144 }).resize(512, 512).flatten({ background: "#e3efe0" }).jpeg({ quality: 88 }).toBuffer();
  } catch {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#4c9a5f"/><text x="256" y="256" dy="0.35em" text-anchor="middle" font-family="Segoe UI, Arial" font-size="200" font-weight="600" fill="#fff">${first[0]}${last[0]}</text></svg>`;
    return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
  }
}

// ---------------------------------------------------------------- reference names
const MALE = ["Rodel", "Arnel", "Joel", "Eduardo", "Rolando", "Ramon", "Antonio", "Danilo", "Ernesto", "Virgilio", "Romeo", "Jerome", "Junrey", "Nestor", "Reynaldo", "Alfredo", "Teodoro", "Rogelio", "Felipe", "Marlon", "Jonathan", "Bernard", "Ricardo", "Pablo", "Ruben", "Elmer", "Dante", "Wilfredo"];
const FEMALE = ["Marites", "Merlyn", "Evangeline", "Jessa", "Corazon", "Teresita", "Rosalinda", "Elena", "Maricel", "Analyn", "Jocelyn", "Rowena", "Nenita", "Imelda", "Cristina", "Leticia", "Aida", "Josefina", "Charlyn", "Divina", "Melba", "Gloria", "Erlinda", "Lilibeth"];
const SURNAMES = ["Abellanosa", "Abrenica", "Acain", "Alcantara", "Amper", "Bacus", "Bangcaya", "Cagas", "Calamba", "Catubig", "Cuyos", "Dagatan", "Dalisay", "Daligdig", "Gabutan", "Gumapac", "Labis", "Lumacad", "Lumapas", "Macalisang", "Maglasang", "Mamalias", "Omay", "Pacatang", "Paglinawan", "Pasilan", "Pepito", "Ranoco", "Sabanal", "Tumulak", "Villamor", "Ybañez", "Bongcawel", "Ligutan", "Ompad", "Inting", "Abella", "Dumdum", "Bagaipo", "Enriquez"];
const NAMED_SITIOS = ["Sitio Proper", "Sitio Mahayag", "Sitio Maligaya", "Sitio Riverside", "Sitio Bagong Silang", "Sitio Tinago", "Sitio Kalubihan", "Sitio Paglaum", "Sitio Malipayon", "Sitio Lumbia"];
// Approximate map centres (fictional approximation inside Labangan).
const CENTRES = {
  Bagalupa: [7.8795, 123.5345], "Balimbingan (West Luya)": [7.902, 123.488], Binayan: [7.841, 123.548], Bokong: [7.8925, 123.556], Bulanit: [7.856, 123.5795],
  Cogonan: [7.918, 123.5235], Combo: [7.8705, 123.5605], Dalapang: [7.8285, 123.516], Dimasangca: [7.9065, 123.541], Dipaya: [7.8475, 123.5935],
  Lantian: [7.884, 123.5055], "Lower Campo Islam (Poblacion)": [7.8645, 123.512], "Lower Pulacan": [7.852, 123.4965], "Lower Sang-an": [7.836, 123.5715],
  "New Labangan": [7.876, 123.5175], Noboran: [7.8195, 123.542], "Old Labangan": [7.859, 123.5265], "San Isidro": [7.899, 123.572], "Santa Cruz": [7.8455, 123.532],
  Tapodoc: [7.9235, 123.5605], "Tawagan Norte": [7.888, 123.479], "Upper Campo Islam (Poblacion)": [7.8685, 123.5075], "Upper Pulacan": [7.8605, 123.488], "Upper Sang-an": [7.827, 123.5855],
};
const DEMO_FA = {
  Langapod: { email: "fapresident@agrishare.test" }, Bokong: { email: "fapresident.bokong@agrishare.test" }, Bagalupa: { email: "fapresident.bagalupa@agrishare.test" },
  Combo: { email: "fapresident@combo.gov.ph", name: "Rogelio Dagatan" }, "New Labangan": { email: "fapresident@newlabangan.gov.ph", name: "Teresita Mamalias" }, "Lower Sang-an": { email: "fapresident@lowersangan.gov.ph", name: "Ernesto Lumacad" },
};
const DEMO_FARMER_LOGINS = ["000201", "000202", "000203", "000230", "000227"];

async function main() {
  const MAO = (await must(sb.from("profiles").select("id, full_name").eq("role", "mao_admin").order("created_at").limit(1), "MAO Admin"))[0];
  if (!MAO) throw new Error("No MAO Admin account.");
  const mao = { id: MAO.id, role: "mao_admin" };
  await marks();

  // ------------------------------------------------ barangays: map centres
  const barangays = await all("barangays", "id, name, center_lat, center_lng", (q) => q.eq("is_active", true).order("name"));
  for (const b of barangays) {
    if (b.center_lat == null && CENTRES[b.name]) await change("barangays", "id", b.id, { center_lat: CENTRES[b.name][0], center_lng: CENTRES[b.name][1] }, `centre ${b.name}`);
    const c = CENTRES[b.name] ?? [Number(b.center_lat), Number(b.center_lng)];
    b.lat = b.center_lat != null ? Number(b.center_lat) : c[0];
    b.lng = b.center_lng != null ? Number(b.center_lng) : c[1];
  }
  await discard();
  const brgyByName = new Map(barangays.map((b) => [b.name, b]));
  const brgyById = new Map(barangays.map((b) => [b.id, b]));
  save();

  // ------------------------------------------------ accounts: Farmers' Association Presidents
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  const userByEmail = new Map(users.map((u) => [u.email, u]));
  const faProfiles = await all("profiles", "id, full_name, barangay_id, must_change_password", (q) => q.eq("role", "fa_president"));
  const faByBrgy = new Map();
  const usedNames = new Set();
  for (const p of faProfiles) {
    const b = brgyById.get(p.barangay_id);
    if (!b) continue;
    const u = users.find((x) => x.id === p.id);
    if (faByBrgy.has(b.id) && u?.email !== DEMO_FA[b.name]?.email) continue; // the demo one wins in a barangay with two
    faByBrgy.set(b.id, { id: p.id, role: "fa_president", email: u?.email, name: p.full_name });
  }
  for (const [bid, fa] of faByBrgy) {
    const b = brgyById.get(bid);
    let name = DEMO_FA[b.name]?.name ?? (fa.name?.startsWith("FA President") ? null : fa.name);
    while (!name || usedNames.has(name)) name = `${chance(0.5) ? pick(MALE) : pick(FEMALE)} ${pick(SURNAMES)}`;
    usedNames.add(name);
    if (name !== fa.name) {
      await change("profiles", "id", fa.id, { full_name: name }, `FA name ${b.name}`);
      const u = users.find((x) => x.id === fa.id);
      ledger.changes.push({ table: "auth.users", id: fa.id, old: { user_metadata: u.user_metadata } });
      await retry(() => sb.auth.admin.updateUserById(fa.id, { user_metadata: { ...u.user_metadata, full_name: name } }), "FA name");
      fa.name = name;
    }
    if (DEMO_FA[b.name] && !LIVE) {
      // The six demo presidents: password123, no temporary-password reminder.
      ledger.changes.push({ table: "auth.password", id: fa.id, note: "demo password set to password123 (the old one can't be restored; use New password in Settings)" });
      await retry(() => sb.auth.admin.updateUserById(fa.id, { password: "password123" }), "FA password");
      await change("profiles", "id", fa.id, { must_change_password: false }, `FA reminder ${b.name}`);
    }
  }
  await change("profiles", "id", MAO.id, { must_change_password: false }, "MAO reminder");
  save();
  await discard();

  // ------------------------------------------------ commodities
  const types = new Map((await all("farmer_types", "id, name")).map((t) => [t.name, t.id]));
  const commodityRows = await all("commodities", "commodity_id, name, unit, category, allocation_per_hectare, farmer_type_id, status", (q) => q.is("deleted_at", null));
  const COMMODITIES = [
    { name: "Rice Seeds – Inbred (RCEF)", category: "Rice", unit: "kg", rate: 40, type: "Rice farmer" },
    { name: "Rice Seeds – Hybrid", category: "Rice", unit: "kg", rate: 15, type: "Rice farmer" },
    { name: "Corn Seeds", category: "Corn", unit: "kg", rate: 20, type: "Corn farmer" },
    { name: "Organic Fertilizer", category: "Fertilizer", unit: "kg", rate: 400, type: "Vegetable farmer" },
    { name: "Urea Fertilizer (46-0-0)", category: "Fertilizer", unit: "kg", rate: 100, type: "Rice farmer" },
    { name: "Vegetable Seeds", category: "Vegetables", unit: "kg", rate: 2, type: "Vegetable farmer" },
    { name: "Coconut Seedlings", category: "Coconut", unit: "pc", rate: null, type: "Coconut farmer" },
    { name: "Farm Tools Set", category: "Farm Tools", unit: "set", rate: null, type: null },
    { name: "Livestock Assistance (Native Chicken)", category: "Livestock", unit: "head", rate: null, type: "Poultry farmer" },
  ];
  const C = {};
  for (const c of COMMODITIES) {
    let row = commodityRows.find((r) => r.name === c.name);
    const values = { category: c.category, unit: c.unit, allocation_per_hectare: c.rate, farmer_type_id: c.type ? types.get(c.type) : null, status: "active" };
    if (row) {
      await change("commodities", "commodity_id", row.commodity_id, values, `commodity ${c.name}`);
    } else {
      row = await must(sb.from("commodities").insert({ name: c.name, ...values }).select("commodity_id").single(), `add ${c.name}`);
      ledger.commodities.push(row.commodity_id);
    }
    C[c.name] = { id: row.commodity_id, ...c };
  }
  save();
  await stamp(at("2026-01-06", "09:00"), mao);

  // ------------------------------------------------ sitios / puroks and associations
  const sitios = await all("sitios", "id, name, barangay_id, created_by");
  const sitiosOf = new Map();
  for (const b of barangays) {
    const fa = faByBrgy.get(b.id);
    const have = sitios.filter((s) => s.barangay_id === b.id);
    const wanted = [...Array.from({ length: 7 }, (_, i) => `Purok ${i + 1}`), ...shuffle(NAMED_SITIOS).slice(0, 2)];
    for (const name of wanted) {
      if (have.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
      const row = await must(sb.from("sitios").insert({ name, barangay_id: b.id, created_by: fa?.id ?? null }).select("id, name, barangay_id, created_by").single(), `sitio ${name}`);
      ledger.sitios.push(row.id);
      have.push(row);
    }
    for (const s of have) if (fa && s.created_by !== fa.id) await change("sitios", "id", s.id, { created_by: fa.id }, `sitio ${s.name}`);
    sitiosOf.set(b.id, have);
    await stamp(at(randomDate("2026-01-08", "2026-01-20"), "10:00"), fa ?? mao);
  }
  const associations = await all("associations", "id, name, barangay_id");
  const assocOf = new Map();
  for (const b of barangays) {
    const name = `${b.name.replace(/ \(.*\)$/, "")} Farmers Association`;
    let row = associations.find((a) => a.barangay_id === b.id && a.name === name);
    if (!row) {
      row = await must(sb.from("associations").insert({ name, barangay_id: b.id, created_by: MAO.id }).select("id, name, barangay_id").single(), `association ${name}`);
      ledger.associations.push(row.id);
    }
    assocOf.set(b.id, row.id);
  }
  save();
  await stamp(at("2026-01-12", "10:00"), mao);

  // ------------------------------------------------ farmers
  const loadFarmers = async () => {
    const rows = await all("farmers", "farmer_id, rsbsa_no, first_name, surname, sex, birth_date, contact_no, status, association_id, profile_id, created_at, addresses ( barangay_id, barangay, street, sitio_id ), farm_parcels ( parcel_id, farm_size_hectares, farm_location, sitio_id, farm_latitude ), farmer_farmer_types ( farmer_type_id )", (q) => q.is("deleted_at", null).order("farmer_id"));
    return rows.map((f) => {
      const a = f.addresses?.[0];
      const bid = a?.barangay_id ?? barangays.find((b) => b.name.toLowerCase() === String(a?.barangay ?? "").toLowerCase())?.id;
      return { ...f, bid, size: Number(f.farm_parcels?.[0]?.farm_size_hectares ?? 1), parcel: f.farm_parcels?.[0], typeIds: (f.farmer_farmer_types ?? []).map((t) => t.farmer_type_id), name: `${f.first_name} ${f.surname}`, login: f.rsbsa_no.replace(/\D/g, "").slice(-6) };
    });
  };
  let farmers = await loadFarmers();

  // Sample "families" that shared a phone number, farm size and purok: made distinct.
  const contacts = new Set(farmers.map((f) => f.contact_no));
  const newContact = () => { let c; do c = `09${int(10, 99)}${String(int(0, 9999999)).padStart(7, "0")}`; while (contacts.has(c)); contacts.add(c); return c; };
  const byKey = new Map();
  for (const f of farmers) {
    const k = `${f.bid}|${f.contact_no}`;
    byKey.set(k, [...(byKey.get(k) ?? []), f]);
  }
  let madeDistinct = 0;
  for (const group of byKey.values()) {
    for (const f of group.slice(1)) {
      await change("farmers", "farmer_id", f.farmer_id, { contact_no: newContact(), birth_date: addDays(f.birth_date, int(200, 3000) * (chance(0.5) ? 1 : -1)) }, `farmer ${f.name}`);
      if (f.parcel) await change("farm_parcels", "parcel_id", f.parcel.parcel_id, { farm_size_hectares: round2(Math.min(4.8, Math.max(0.3, f.size + pick([-1, 1]) * between(0.25, 0.7)))) }, `farm size ${f.name}`);
      madeDistinct++;
    }
  }
  await discard();
  console.log(`  sample family records made distinct: ${madeDistinct}`);

  // Langapod (the pilot): more farmers.
  const lang = brgyByName.get("Langapod");
  const langSitios = sitiosOf.get(lang.id);
  const takenLogins = new Set(farmers.map((f) => f.login));
  const newFarmers = [];
  for (let i = 0; i < 18; i++) {
    const male = chance(0.55);
    let rsbsa, login;
    do { login = `4${String(int(10000, 99999))}`; rsbsa = `09-73-00-011-${login}`; } while (takenLogins.has(login));
    takenLogins.add(login);
    const typeNames = pick([["Rice farmer"], ["Rice farmer"], ["Rice farmer", "Corn farmer"], ["Corn farmer"], ["Rice farmer", "Poultry farmer"], ["Vegetable farmer"], ["Coconut farmer", "Corn farmer"], ["Integrated farmer"], ["Rice farmer", "Livestock farmer"]]);
    newFarmers.push({ rsbsa, login, first: pick(male ? MALE : FEMALE), last: pick(SURNAMES), sex: male ? "male" : "female", birth: randomDate("1951-06-01", "2004-01-01"), contact: newContact(), size: round2(between(0.4, 4.8)), sitio: pick(langSitios), farmSitio: chance(0.7) ? null : pick(langSitios), types: typeNames, status: i === 7 ? "inactive" : "active", avatar: i % 5 !== 3, ownership: pick(["Owner", "Owner", "Tenant", "Lessee", "Farmworker"]), registered: randomDate("2026-01-12", "2026-10-30") });
  }
  // One realistic duplicate-land pair: a newer record with an existing Langapod farmer's purok, address, farm size and farm location.
  const twinOf = farmers.find((f) => f.login === "000204") ?? farmers.find((f) => f.bid === lang.id);
  newFarmers.push({ rsbsa: "09-73-00-011-418204", login: "418204", first: "Rosalinda", last: "Sabanal", sex: "female", birth: "1979-04-11", contact: newContact(), size: twinOf.size, sitio: langSitios.find((s) => s.id === twinOf.addresses?.[0]?.sitio_id) ?? langSitios[0], farmSitio: langSitios.find((s) => s.id === twinOf.parcel?.sitio_id) ?? null, farmLocationText: twinOf.parcel?.farm_location ?? null, types: ["Rice farmer"], status: "active", avatar: true, ownership: "Tenant", registered: "2026-10-21" });
  // One near-duplicate name / birth date pair (a typo of an existing farmer).
  const nameTwin = farmers.find((f) => f.login === "000201") ?? farmers.find((f) => f.bid === lang.id);
  newFarmers.push({ rsbsa: "09-73-00-011-418201", login: "418201", first: `${nameTwin.first_name}l`, last: nameTwin.surname, sex: nameTwin.sex, birth: nameTwin.birth_date, contact: newContact(), size: round2(between(0.8, 2.5)), sitio: pick(langSitios), farmSitio: null, types: ["Rice farmer"], status: "active", avatar: false, ownership: "Owner", registered: "2026-11-03" });

  for (const nf of newFarmers) {
    const created = at(nf.registered, "10:30");
    const f = await must(sb.from("farmers").insert({ rsbsa_no: nf.rsbsa, first_name: nf.first, surname: nf.last, sex: nf.sex, birth_date: nf.birth, contact_no: nf.contact, status: nf.status, association_id: assocOf.get(lang.id), created_at: created }).select("farmer_id").single(), `farmer ${nf.first}`);
    ledger.farmers.push(f.farmer_id);
    save();
    await must(sb.from("addresses").insert({ farmer_id: f.farmer_id, street: nf.sitio.name, sitio_id: nf.sitio.id, barangay: lang.name, barangay_id: lang.id, municipality: "Labangan", province: "Zamboanga del Sur" }), "address");
    await must(sb.from("farm_parcels").insert({ farmer_id: f.farmer_id, farm_location: nf.farmLocationText ?? nf.farmSitio?.name ?? null, sitio_id: nf.farmLocationText ? (nf.farmSitio?.id ?? null) : (nf.farmSitio?.id ?? null), farm_size_hectares: nf.size, ownership_type: nf.ownership, is_pcic_insured: chance(0.4) }), "parcel");
    for (const t of nf.types) await must(sb.from("farmer_farmer_types").insert({ farmer_id: f.farmer_id, farmer_type_id: types.get(t) }), "type");
    const email = `${nf.login}@farmers.agrishare.ph`;
    let u = userByEmail.get(email);
    if (!u) {
      const data = await retry(() => sb.auth.admin.createUser({ email, password: "password123", email_confirm: true, user_metadata: { full_name: `${nf.first} ${nf.last}`, contact_no: nf.contact }, app_metadata: { seed_batch: ledger.batch } }), `login ${email}`);
      u = data.user;
      ledger.authUsers.push(u.id);
    }
    await must(sb.from("farmers").update({ profile_id: u.id }).eq("farmer_id", f.farmer_id), "link login");
    if (nf.avatar) {
      const p = `${u.id}/avatar.jpg`;
      await upload("avatars", p, await avatarFor(nf.rsbsa, nf.first, nf.last));
      const signed = await retry(() => sb.storage.from("avatars").createSignedUrl(p, 60 * 60 * 24 * 365 * 5), "sign avatar");
      await must(sb.from("profiles").update({ avatar_url: signed.signedUrl }).eq("id", u.id), "avatar");
    }
    save();
    await stamp(created, mao);
  }
  console.log(`  Langapod demo farmers added: ${newFarmers.length}`);

  farmers = await loadFarmers();
  await separateLookalikes(farmers, change, discard);
  farmers = await loadFarmers();
  const demoIds = new Set(ledger.farmers);
  // Registration dates spread over 2026 (Langapod first: the pilot), each with its Activity Log entry.
  const regLogs = [];
  for (const f of farmers) {
    if (demoIds.has(f.farmer_id)) continue;
    const when = f.bid === lang.id ? randomDate("2026-01-05", "2026-03-31") : randomDate("2026-02-01", "2026-10-31");
    const created = at(when, `${String(int(8, 16)).padStart(2, "0")}:${pick(["00", "15", "30", "45"])}`);
    await change("farmers", "farmer_id", f.farmer_id, { created_at: created }, `registered ${f.name}`);
    regLogs.push({ actor_id: MAO.id, user_role: "mao_admin", table_name: "farmers", action: "insert", record_id: String(f.farmer_id), summary: `Insert on farmers (id ${f.farmer_id})`, details: { farmer_id: f.farmer_id, rsbsa_no: f.rsbsa_no, first_name: f.first_name, surname: f.surname, status: f.status }, changes: { new: { rsbsa_no: f.rsbsa_no, first_name: f.first_name, surname: f.surname } }, barangay_id: f.bid ?? null, created_at: created });
  }
  await discard();
  for (const c of chunks(regLogs)) {
    const ins = await must(sb.from("audit_logs").insert(c).select("log_id"), "registration log");
    ledger.auditLogs.push(...ins.map((r) => r.log_id));
  }
  auditMark = Math.max(auditMark, ...ledger.auditLogs);
  // Farmers' association: the barangay's, for those without one.
  for (const f of farmers) if (!f.association_id && f.bid && assocOf.get(f.bid)) await change("farmers", "farmer_id", f.farmer_id, { association_id: assocOf.get(f.bid) }, `association ${f.name}`);
  // Some keep initials only.
  const withAvatar = farmers.filter((f) => !demoIds.has(f.farmer_id) && f.profile_id && !DEMO_FARMER_LOGINS.includes(f.login));
  for (const f of shuffle(withAvatar).slice(0, 14)) await change("profiles", "id", f.profile_id, { avatar_url: null }, `initials ${f.name}`);
  // Five demo farmers: no default-password reminder.
  for (const login of DEMO_FARMER_LOGINS) {
    const f = farmers.find((x) => x.login === login);
    if (f?.profile_id) await change("profiles", "id", f.profile_id, { must_change_password: false }, `demo farmer ${login}`);
  }
  save();
  await discard();
  farmers = await loadFarmers();
  const active = farmers.filter((f) => f.status === "active" && f.bid);
  const inBrgy = (bid) => active.filter((f) => f.bid === bid);
  const hasType = (f, t) => f.typeIds.includes(types.get(t));
  const typeOf = (f) => (["Rice farmer", "Corn farmer", "Vegetable farmer", "Coconut farmer", "Poultry farmer", "Livestock farmer"].find((t) => hasType(f, t)) ?? "Integrated farmer");

  // ------------------------------------------------ distributions
  // The seeded ones: past "Ongoing" ones were completed; Combo's moves to December.
  const seededEvents = await all("distribution_events", "event_id, program_name, event_date, status, barangay, is_deleted", (q) => q.eq("is_deleted", false));
  for (const e of seededEvents) {
    if (e.status !== "ongoing") continue;
    if (e.barangay === "Combo") {
      await change("distribution_events", "event_id", e.event_id, { event_date: "2026-12-09" }, `move ${e.program_name}`);
      await stamp(at("2026-11-20", "15:00"), mao);
    } else if (e.event_date < TODAY) {
      await change("distribution_events", "event_id", e.event_id, { status: "completed", completed_at: at(e.event_date, "16:00") }, `complete ${e.program_name}`);
      await stamp(at(e.event_date, "16:00"), mao);
    }
  }
  save();

  const qtyFor = (c, f) => {
    if (c.rate) return round2(f.size * c.rate);
    if (c.unit === "pc") return Math.max(20, Math.round(f.size * 100));
    if (c.unit === "head") return 5;
    return 1;
  };
  const EVENTS = [
    { b: "Combo", program: "RCEF Seed Distribution - Dry Season", c: "Rice Seeds – Inbred (RCEF)", date: "2026-01-22", fund: "DA-RCEF", type: "Rice farmer", n: 14 },
    { b: "Bokong", program: "Corn Program Seed Assistance", c: "Corn Seeds", date: "2026-02-18", fund: "DA Corn Program", type: "Corn farmer", n: 12 },
    { b: "New Labangan", program: "Hybrid Rice Seed Assistance", c: "Rice Seeds – Hybrid", date: "2026-03-10", fund: "DA Rice Program", type: "Rice farmer", n: 12, byName: 3 },
    { b: "Bagalupa", program: "Organic Fertilizer Assistance", c: "Organic Fertilizer", date: "2026-04-21", fund: "LGU Labangan", type: "Vegetable farmer", n: 10, byName: 4 },
    { b: "Lower Sang-an", program: "Urea Fertilizer Assistance", c: "Urea Fertilizer (46-0-0)", date: "2026-05-14", fund: "DA Rice Program", type: "Rice farmer", n: 12 },
    { b: "Dipaya", program: "Coconut Seedling Distribution", c: "Coconut Seedlings", date: "2026-06-25", fund: "PCA", type: "Coconut farmer", n: 8, byName: 4 },
    { b: "Tapodoc", program: "HVCDP Vegetable Seed Distribution", c: "Vegetable Seeds", date: "2026-07-16", fund: "DA-HVCDP", type: "Vegetable farmer", n: 10, byName: 4 },
    { b: "San Isidro", program: "Farm Tools Distribution", c: "Farm Tools Set", date: "2026-08-12", fund: "LGU Labangan", type: null, n: 8, byName: 8 },
    { b: "Upper Sang-an", program: "RCEF Seed Distribution - Wet Season", c: "Rice Seeds – Inbred (RCEF)", date: "2026-09-23", fund: "DA-RCEF", type: "Rice farmer", n: 12 },
    { b: "Bokong", program: "Corn Program Seed Assistance - Wet Season", c: "Corn Seeds", date: "2026-12-02", fund: "DA Corn Program", type: "Corn farmer", n: 10, ongoing: true },
    { b: "Bagalupa", program: "Corn Seed Distribution", c: "Corn Seeds", date: "2026-12-03", fund: "DA Corn Program", type: "Corn farmer", n: 10, byName: 2, ongoing: true },
    { b: "Langapod", program: "Hybrid Rice Seed Assistance", c: "Rice Seeds – Hybrid", date: "2026-12-10", fund: "DA Rice Program", type: "Rice farmer", n: 16, ongoing: true },
  ];
  for (const e of EVENTS) {
    const b = brgyByName.get(e.b);
    const c = C[e.c];
    const pool = inBrgy(b.id);
    const ofType = e.type ? shuffle(pool.filter((f) => hasType(f, e.type))) : [];
    const others = shuffle(pool.filter((f) => !ofType.includes(f)));
    const chosen = [...ofType.slice(0, e.n - (e.byName ?? 0)), ...others.slice(0, e.byName ?? 0)];
    while (chosen.length < Math.min(e.n, pool.length)) chosen.push(others.find((f) => !chosen.includes(f)) ?? pool.find((f) => !chosen.includes(f)));
    const rows = chosen.filter(Boolean).map((f) => ({ f, qty: qtyFor(c, f) }));
    const total = round2(rows.reduce((a, r) => a + r.qty, 0));
    const createdAt = at(addDays(e.date, -int(7, 12)), "09:30");
    const ev = await must(sb.from("distribution_events").insert({
      program_name: e.program, event_date: e.date, venue: `${e.b} Barangay Hall`, barangay: e.b, funding_source: e.fund, status: "ongoing",
      beneficiaries_count: rows.length, created_by: MAO.id, created_at: createdAt, ...(c.unit === "kg" ? { allocation_kg: Math.ceil((total + 200) / 100) * 100 } : {}),
    }).select("event_id").single(), `event ${e.program}`);
    ledger.events.push(ev.event_id);
    save();
    const item = await must(sb.from("distribution_event_items").insert({ event_id: ev.event_id, commodity_id: c.id, quantity_allocated: total }).select("event_item_id").single(), "event item");
    ledger.eventItems.push(item.event_item_id);
    await stamp(createdAt, mao);
    const claims = await must(sb.from("distribution_claims").insert(rows.map((r) => ({
      event_id: ev.event_id, commodity_id: c.id, farmer_id: r.f.farmer_id, quantity_received: r.qty, claimed_at: createdAt,
      ...(c.rate ? { farm_size_hectares: r.f.size, rate_kg_per_ha: c.rate, quantity_adjusted: false } : {}),
    }))).select("claim_id"), `tag ${e.program}`);
    ledger.claims.push(...claims.map((x) => x.claim_id));
    save();
    // The automatic schedule post (Ongoing distributions) is dated with it.
    const autoPosts = await all("announcements", "announcement_id", (q) => q.eq("linked_distribution_id", ev.event_id).eq("auto_for_distribution", true));
    for (const p of autoPosts) await must(sb.from("announcements").update({ created_at: createdAt, published_at: createdAt }).eq("announcement_id", p.announcement_id), "date auto post");
    await stamp(createdAt, mao);
    if (!e.ongoing) {
      const done = at(e.date, "16:00");
      await must(sb.from("distribution_events").update({ status: "completed", completed_at: done, status_updated_by: MAO.id, status_updated_at: done }).eq("event_id", ev.event_id), "complete");
      await stamp(done, mao);
    }
  }
  console.log(`  distributions added: ${EVENTS.length}`);

  // ------------------------------------------------ proof of planting + harvest reports
  const points = [
    ...(await all("crop_validations", "latitude, longitude")).filter((p) => p.latitude != null).map((p) => [Number(p.latitude), Number(p.longitude)]),
    ...(await all("farm_parcels", "farm_latitude, farm_longitude")).filter((p) => p.farm_latitude != null).map((p) => [Number(p.farm_latitude), Number(p.farm_longitude)]),
  ];
  const dist = (a, b) => { const r = (d) => (d * Math.PI) / 180; const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2; return 2 * 6371000 * Math.asin(Math.sqrt(h)); };
  const pointNear = (b) => {
    for (let i = 0; i < 200; i++) {
      const m = between(250, 1400), ang = between(0, 2 * Math.PI);
      const p = [round6(b.lat + (m * Math.cos(ang)) / 111320), round6(b.lng + (m * Math.sin(ang)) / (111320 * Math.cos((b.lat * Math.PI) / 180)))];
      if (points.every((q) => dist(p, q) > 130)) { points.push(p); return p; }
    }
    throw new Error(`No free spot near ${b.name}`);
  };
  function round6(n) { return Math.round(n * 1e6) / 1e6; }
  const offset = (p, meters) => [round6(p[0] + meters / 111320), p[1]];
  const REJECT = ["Photo is blurry; please retake in daylight.", "The photo doesn't show the planted area; please include the whole field.", "GPS location is outside your registered farm; please submit from the farm itself.", "Crops in the photo don't match the commodity received; please check and resubmit."];
  const cropOf = (f) => (hasType(f, "Rice farmer") ? "Rice" : hasType(f, "Corn farmer") ? "Corn" : hasType(f, "Vegetable farmer") ? "Vegetables" : "Rice");
  const harvestPool = [];
  async function plant(f, b, date, p, status, opts = {}) {
    const crop = cropOf(f);
    const area = round2(Math.min(f.size, Math.max(0.25, f.size * between(0.6, 1))));
    const captured = at(date, `${String(int(7, 15)).padStart(2, "0")}:${String(int(0, 59)).padStart(2, "0")}`);
    const photo = `${f.farmer_id}/demo-${date}-${f.login}.jpg`;
    await upload("crop-validation-photos", photo, await fieldPhoto(`Sample field photo · ${crop} · ${area} ha · ${date}`));
    const v = await must(sb.from("crop_validations").insert({
      farmer_id: f.farmer_id, photo_url: photo, latitude: p[0], longitude: p[1], gps_accuracy_meters: opts.accuracy ?? int(4, 15), captured_at: captured, created_at: captured, status: "pending",
      remarks: `${crop} · ${area.toFixed(2)} ha · planted ${new Date(`${addDays(date, -int(3, 12))}T12:00:00+08:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`,
    }).select("validation_id, duplicate_location").single(), `proof of planting ${f.name}`);
    ledger.validations.push(v.validation_id);
    save();
    await stamp(captured, f.profile_id ? { id: f.profile_id, role: "farmer" } : null);
    if (status !== "pending") {
      const reviewed = at(addDays(date, int(1, 3)), "14:00");
      await must(sb.from("crop_validations").update({ status, remarks: status === "rejected" ? pick(REJECT) : "Approved. Thank you for submitting.", reviewed_by: MAO.id, reviewed_at: cap(reviewed) }).eq("validation_id", v.validation_id), "review");
      await stamp(reviewed, mao);
      if (status === "approved") harvestPool.push({ f, b, date, crop, area, p });
    }
    return v;
  }
  let planted = 0;
  for (const b of barangays) {
    const n = b.id === lang.id ? 12 : 5;
    const pool = shuffle(inBrgy(b.id).filter((f) => f.profile_id));
    for (let i = 0; i < Math.min(n, pool.length); i++) {
      const date = i === 0 && chance(0.5) ? randomDate("2026-11-10", "2026-11-27") : randomDate("2026-01-15", "2026-11-25");
      const recent = date >= "2026-11-01";
      const status = recent ? pick(["pending", "pending", "approved"]) : pick(["approved", "approved", "approved", "approved", "approved", "rejected", "pending"]);
      await plant(pool[i], b, date, pointNear(b), status === "pending" && !recent ? "approved" : status);
      planted++;
    }
  }
  // Two submissions about 20 m apart from different farmers (the second is flagged), and two about 80 m apart (not flagged).
  const lp = shuffle(inBrgy(lang.id).filter((f) => f.profile_id && !harvestPool.some((h) => h.f === f)));
  const p20 = pointNear(lang);
  await plant(lp[0], lang, "2026-11-20", p20, "pending", { accuracy: 6 });
  const p20b = offset(p20, 20);
  points.push(p20b);
  const flagged = await plant(lp[1], lang, "2026-11-24", p20b, "pending", { accuracy: 9 });
  const p80 = pointNear(lang);
  await plant(lp[2], lang, "2026-11-18", p80, "pending", { accuracy: 7 });
  const p80b = offset(p80, 80);
  points.push(p80b);
  const notFlagged = await plant(lp[3], lang, "2026-11-22", p80b, "pending", { accuracy: 8 });
  console.log(`  proof of planting added: ${planted + 4} (20 m pair flagged: ${flagged.duplicate_location}, 80 m pair flagged: ${notFlagged.duplicate_location})`);

  const HARVEST_COMMODITY = { Rice: () => (chance(0.7) ? C["Rice Seeds – Inbred (RCEF)"] : C["Rice Seeds – Hybrid"]), Corn: () => C["Corn Seeds"], Vegetables: () => C["Vegetable Seeds"] };
  const YIELD = { Rice: [3000, 6000], Corn: [2500, 4500], Vegetables: [8000, 14000] };
  let harvested = 0;
  const harvestCount = new Map();
  for (const h of shuffle(harvestPool)) {
    const limit = h.b.id === lang.id ? 5 : 2;
    if ((harvestCount.get(h.b.id) ?? 0) >= limit) continue;
    const date = addDays(h.date, h.crop === "Vegetables" ? int(60, 80) : int(100, 120));
    if (date > "2026-11-27") continue;
    harvestCount.set(h.b.id, (harvestCount.get(h.b.id) ?? 0) + 1);
    const [lo, hi] = YIELD[h.crop];
    const yieldKg = Math.round(h.area * between(lo, hi) / 10) * 10;
    const fa = faByBrgy.get(h.b.id);
    const byFa = fa && chance(0.25);
    const created = at(addDays(date, int(1, 3)), "09:00");
    let photo = null;
    if (chance(0.6)) {
      photo = `${h.f.farmer_id}/demo-harvest-${date}.jpg`;
      await upload("harvest-photos", photo, await postPhoto("harvest", `Sample harvest photo · ${h.crop} · ${yieldKg.toLocaleString("en-US")} kg · ${date}`));
    }
    const p = offset(h.p, between(-15, 15));
    const row = await must(sb.from("harvest_reports").insert({
      farmer_id: h.f.farmer_id, commodity_id: HARVEST_COMMODITY[h.crop]().id, area_harvested_ha: h.area, yield_kg: yieldKg, harvest_date: date,
      remarks: chance(0.3) ? pick(["Good weather this season.", "Some areas affected by heavy rain.", "Used the seeds from the MAO distribution.", "Harvested with the help of the barangay's combine harvester."]) : null,
      photo_path: photo, latitude: p[0], longitude: p[1], gps_accuracy_meters: int(5, 14), photo_captured_at: photo ? at(date, "15:00") : null,
      status: "pending", submitted_by: byFa ? fa.id : h.f.profile_id, created_at: created, updated_at: created,
    }).select("harvest_report_id").single(), `harvest ${h.f.name}`);
    ledger.harvests.push(row.harvest_report_id);
    save();
    await stamp(created, byFa ? fa : { id: h.f.profile_id, role: "farmer" });
    const recent = created >= at("2026-11-10");
    const status = recent ? pick(["pending", "pending", "approved"]) : pick(["approved", "approved", "approved", "approved", "rejected", "pending"]);
    if (status !== "pending") {
      const reviewed = at(addDays(date, int(3, 6)), "10:00");
      await must(sb.from("harvest_reports").update({ status, review_remarks: status === "rejected" ? pick(["Yield looks too high for the area harvested; please check the kilograms.", "Area harvested is more than the registered farm size; please correct it."]) : null, reviewed_by: MAO.id, reviewed_at: cap(reviewed), updated_at: cap(reviewed) }).eq("harvest_report_id", row.harvest_report_id), "review harvest");
      await stamp(reviewed, mao);
    }
    harvested++;
  }
  console.log(`  harvest reports added: ${harvested}`);

  // ------------------------------------------------ requests
  const REASONS = ["For the coming planting season.", "My seeds from last season were damaged by flooding.", "To expand my planted area this season.", "Replanting after the typhoon.", "For my farm's next cropping.", "Our old tools are already worn out."];
  const REJECTS = ["Already received this commodity this season.", "Farm size not yet verified by the Farmers' Association.", "Requested quantity is more than the farm-size allocation.", "Not available for this barangay's schedule; please request again next quarter."];
  const RECOMMEND = ["Verified with the farmer; recommending approval.", "Active member of our association; recommended.", "Farm visited by the association; recommended."];
  const commodityFor = (f) => {
    const t = typeOf(f);
    if (t === "Rice farmer") return pick([C["Rice Seeds – Inbred (RCEF)"], C["Rice Seeds – Inbred (RCEF)"], C["Rice Seeds – Hybrid"], C["Urea Fertilizer (46-0-0)"]]);
    if (t === "Corn farmer") return C["Corn Seeds"];
    if (t === "Vegetable farmer") return pick([C["Vegetable Seeds"], C["Organic Fertilizer"]]);
    if (t === "Coconut farmer") return C["Coconut Seedlings"];
    if (t === "Poultry farmer" || t === "Livestock farmer") return C["Livestock Assistance (Native Chicken)"];
    return C["Farm Tools Set"];
  };
  let requested = 0;
  for (const b of barangays) {
    const n = b.id === lang.id ? 6 : 10;
    const fa = faByBrgy.get(b.id);
    const pool = shuffle(inBrgy(b.id).filter((f) => f.profile_id));
    for (let i = 0; i < Math.min(n, pool.length); i++) {
      const f = pool[i];
      const c = commodityFor(f);
      const date = i < 3 ? randomDate("2026-10-20", "2026-11-27") : randomDate("2026-01-10", "2026-10-31");
      const created = at(date, `${String(int(8, 15)).padStart(2, "0")}:${pick(["05", "20", "35", "50"])}`);
      const byFa = fa && chance(0.2);
      const req = await must(sb.from("requests").insert({
        farmer_id: f.farmer_id, commodity_id: c.id, quantity_requested: qtyFor(c, f), reason: pick(REASONS), status: "pending", created_at: created, ...(byFa ? { filed_by: fa.id } : {}),
      }).select("request_id").single(), `request ${f.name}`);
      ledger.requests.push(req.request_id);
      save();
      await stamp(created, byFa ? fa : { id: f.profile_id, role: "farmer" });
      if (fa && (byFa || chance(0.3))) {
        const when = at(addDays(date, byFa ? 0 : 1), "10:00");
        await must(sb.from("requests").update({ fa_recommended: true, fa_recommended_at: cap(when), fa_remarks: pick(RECOMMEND), reviewed_by_fa: fa.id }).eq("request_id", req.request_id), "recommend");
        await stamp(when, fa);
      }
      const recent = date >= "2026-10-20";
      const status = recent ? pick(["pending", "pending", "approved", "rejected"]) : pick(["approved", "approved", "approved", "rejected", "rejected"]);
      if (status !== "pending") {
        const when = at(addDays(date, int(2, 6)), "14:00");
        await must(sb.from("requests").update({ status, mao_remarks: status === "rejected" ? pick(REJECTS) : pick([null, "Approved; please claim at the Municipal Agriculture Office.", "Approved; include in the next distribution in your barangay."]), reviewed_by_mao: MAO.id, admin_decision_at: cap(when) }).eq("request_id", req.request_id), "decide");
        await stamp(when, mao);
      }
      requested++;
    }
  }
  console.log(`  requests added: ${requested}`);

  // ------------------------------------------------ announcements
  const ids = (names) => names.map((n) => brgyByName.get(n).id);
  const POSTS = [
    { title: "Rice farming seminar on integrated crop management", date: "2026-06-18", time: "08:00", venue: "Labangan Municipal Gymnasium", audience: "everyone", body: "The MAO and DA-ATI will hold a one-day seminar on integrated crop management for rice: seed selection, proper spacing, fertilizer timing and pest control.\n\nBring a notebook and your RSBSA ID. Snacks will be provided.", posted: "2026-06-05", photo: "field" },
    { title: "Proof-of-planting deadline for the dry season", date: "2026-12-15", venue: null, audience: "farmers", body: "Farmers who received seeds or fertilizer this season: please submit your proof of planting in the AgriShare app on or before December 15.\n\nTake the photo at your farm in daylight so the location and the crop are clear.", posted: "2026-11-16", pinned: true },
    { title: "RSBSA updating for the 2027 cropping season", date: "2026-12-01", time: "08:00", venue: "Municipal Agriculture Office", audience: "farmers", body: "Farmers whose farm size, crops or contact number changed this year may update their RSBSA record at the Municipal Agriculture Office.\n\nBring a valid ID and your barangay certification.", posted: "2026-11-12" },
    { title: "PCIC crop insurance enrollment drive", date: "2026-10-07", time: "09:00", venue: "Labangan Municipal Hall Lobby", audience: "farmers", body: "Protect your crops against typhoons, floods and pests. PCIC staff will enroll rice and corn farmers for free crop insurance under the RSBSA program.\n\nBring your RSBSA stub and a valid ID.", posted: "2026-09-28", photo: "field" },
    { title: "Monthly meeting of Farmers' Association Presidents", date: "2026-12-04", time: "14:00", venue: "MAO Conference Room", audience: "fa_president", body: "Agenda: dry-season distribution schedule, pending requests per barangay, and the proof-of-planting deadline.\n\nPlease bring your association's list of members who still need to submit.", posted: "2026-11-24", pinned: true },
    { title: "Free soil testing at the Municipal Agriculture Office", date: "2026-08-20", time: "08:00", venue: "Municipal Agriculture Office", audience: "everyone", body: "Bring about 1 kg of soil from your farm (mixed from several spots) in a clean plastic bag. Results and fertilizer recommendations will be ready after two weeks.", posted: "2026-08-10" },
    { title: "Hybrid rice seed assistance for Langapod, Combo and New Labangan", date: "2026-12-10", time: "08:30", venue: "Each barangay hall", audience: "everyone", barangays: ["Langapod", "Combo", "New Labangan"], body: "Rice farmers who were tagged will receive hybrid rice seeds at 15 kg per hectare. Check your AgriShare app to see if you are listed.", posted: "2026-11-25", photo: "sacks" },
    { title: "Corn farmers' field day in Bokong and Bagalupa", date: "2026-09-12", time: "08:00", venue: "Bokong Demo Farm", audience: "everyone", barangays: ["Bokong", "Bagalupa"], body: "See the results of the corn demo farm: varieties, spacing and fertilizer rates. Open to all corn farmers of Bokong and Bagalupa.", posted: "2026-09-01", photo: "field" },
    { title: "Coconut seedling distribution in Dipaya and Tapodoc", date: "2026-06-25", time: "09:00", venue: "Dipaya Barangay Hall", audience: "farmers", barangays: ["Dipaya", "Tapodoc"], body: "Tagged coconut farmers will receive seedlings from the Philippine Coconut Authority. Please bring your RSBSA ID.", posted: "2026-06-15", photo: "field" },
  ];
  for (const b of barangays) {
    const day = randomDate("2026-07-01", "2026-11-20");
    POSTS.push({ title: `${b.name.replace(/ \(.*\)$/, "")} Farmers Association general assembly`, date: addDays(day, 7), time: pick(["08:00", "09:00", "13:30", "14:00"]), venue: `${b.name.replace(/ \(.*\)$/, "")} Barangay Hall`, audience: "everyone", barangays: [b.name], body: `All members of the ${b.name.replace(/ \(.*\)$/, "")} Farmers Association are invited to the general assembly.\n\nAgenda: election of officers, the coming distribution schedule, and updating of the members' list.`, posted: day });
  }
  // Only these two are pinned.
  for (const p of await all("announcements", "announcement_id, is_pinned", (q) => q.eq("is_pinned", true))) await change("announcements", "announcement_id", p.announcement_id, { is_pinned: false }, "unpin");
  await discard();
  for (const a of POSTS) {
    const exists = await all("announcements", "announcement_id", (q) => q.eq("title", a.title).is("deleted_at", null));
    if (exists.length) continue;
    const postedAt = at(a.posted, `${String(int(8, 16)).padStart(2, "0")}:00`);
    let image = null;
    if (a.photo) {
      image = `demo/${a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.jpg`;
      await upload("announcement-images", image, await postPhoto(a.photo, a.title));
    }
    const row = await must(sb.from("announcements").insert({
      title: a.title, body: a.body, distribution_date: a.date ?? null, distribution_time: a.time ?? null, venue: a.venue ?? null,
      audience: a.audience, all_barangays: !a.barangays, barangay_ids: a.barangays ? ids(a.barangays) : [], is_pinned: !!a.pinned,
      status: "published", image_url: image, created_by: MAO.id, created_at: postedAt,
    }).select("announcement_id").single(), `post ${a.title}`);
    ledger.announcements.push(row.announcement_id);
    await must(sb.from("announcements").update({ published_at: postedAt }).eq("announcement_id", row.announcement_id), "published at");
    save();
    await stamp(postedAt, mao);
  }
  console.log(`  announcements added: ${ledger.announcements.length}`);

  ledger.complete = true;
  save();
  console.log(`\nDone. Ledger: ${LEDGER_FILE}`);
  console.log(`Demo Farmers' Association Presidents (password123): ${[...faByBrgy.entries()].filter(([bid]) => DEMO_FA[brgyById.get(bid).name]).map(([bid, fa]) => `${brgyById.get(bid).name}: ${fa.email} (${fa.name})`).join("; ")}`);
}

main().then(() => process.exit(0)).catch((err) => {
  save();
  console.error(`\nSEED FAILED: ${err.message}\nRun node backend/scripts/cleanup-demo-data.mjs to undo what was added, then seed again.`);
  process.exit(1);
});
