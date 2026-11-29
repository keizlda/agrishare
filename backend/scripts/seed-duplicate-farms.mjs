// Test data for possible duplicate farm land (development database only):
//
//   node backend/scripts/seed-duplicate-farms.mjs           add it
//   node backend/scripts/seed-duplicate-farms.mjs --remove  take it out again
//
// In Barangay Upper Sang-an (Labangan coordinates):
// - Rey Cabiling, Purok 5, 2.63 ha, farm location Purok 5, with a farm GPS
//   point; and Meghan Pelaez with the same purok, address, farm size and
//   farm location, saved directly (like a record from before the check) —
//   the pair shows up as High in "Possible duplicate farms".
// - Proof of planting submitted by sample farmers (signed in as themselves):
//   two about 20 m apart (the second is flagged), two about 80 m apart (not
//   flagged), and one about 23 m from Rey Cabiling's farm (flagged).
// Everything added is written to duplicate-farms.ledger.dev.json (gitignored).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createClient } = require("@supabase/supabase-js");

const DEV_REF = "peyyzxbjcugyqfdrrlyz";
const here = path.dirname(fileURLToPath(import.meta.url));
const readEnv = (file) => Object.fromEntries(fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const env = readEnv(path.join(here, "..", ".env.seed.dev"));
if (!String(env.SUPABASE_URL).includes(DEV_REF)) {
  console.error("Stopped: this script only runs against the development database (agrishare-dev).");
  process.exit(1);
}
const anonKey = readEnv(path.join(here, "..", "..", "web", ".env.local")).VITE_SUPABASE_ANON_KEY;
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const LEDGER = path.join(here, "duplicate-farms.ledger.dev.json");
const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, "utf8")) : { farmers: [], validations: [], photos: [] };
const saveLedger = () => fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 1));
const must = async (p, what) => {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message || JSON.stringify({ name: error.name, status: error.status, cause: String(error.originalError ?? error.cause ?? "") })}`);
  return data;
};

if (process.argv.includes("--remove")) {
  if (ledger.validations.length) await must(sb.from("crop_validations").delete().in("validation_id", ledger.validations), "proofs of planting");
  if (ledger.photos.length) await sb.storage.from("crop-validation-photos").remove(ledger.photos);
  if (ledger.farmers.length) {
    await must(sb.from("farm_duplicate_reviews").delete().or(`farmer_a.in.(${ledger.farmers}),farmer_b.in.(${ledger.farmers})`), "reviews");
    for (const t of ["farmer_farmer_types", "farm_parcels", "addresses"]) await must(sb.from(t).delete().in("farmer_id", ledger.farmers), t);
    await must(sb.from("farmers").delete().in("farmer_id", ledger.farmers), "farmers");
  }
  console.log(`Removed ${ledger.farmers.length} farmers and ${ledger.validations.length} proofs of planting.`);
  fs.rmSync(LEDGER, { force: true });
  process.exit(0);
}
if (ledger.farmers.length || ledger.validations.length) {
  console.error("Already added (see the ledger). Run with --remove first to add it again.");
  process.exit(1);
}

const brgy = await must(sb.from("barangays").select("id, name").eq("name", "Upper Sang-an").single(), "barangay");
const purok5 = await must(sb.from("sitios").select("id, name").eq("barangay_id", brgy.id).eq("name", "Purok 5").single(), "Purok 5");
const riceType = await must(sb.from("farmer_types").select("id").ilike("name", "rice%").order("id").limit(1).single(), "type");
const REY_POINT = [7.8662, 123.519];

async function addFarmer({ rsbsa, first, last, sex, birth, contact, point }) {
  const f = await must(sb.from("farmers").insert({ rsbsa_no: rsbsa, first_name: first, surname: last, sex, birth_date: birth, contact_no: contact, status: "active" }).select("farmer_id").single(), `farmer ${first}`);
  ledger.farmers.push(f.farmer_id);
  saveLedger();
  await must(sb.from("addresses").insert({ farmer_id: f.farmer_id, street: purok5.name, sitio_id: purok5.id, barangay: brgy.name, barangay_id: brgy.id, municipality: "Labangan", province: "Zamboanga del Sur" }), "address");
  await must(sb.from("farm_parcels").insert({
    farmer_id: f.farmer_id, farm_location: purok5.name, sitio_id: purok5.id, farm_size_hectares: 2.63, ownership_type: "Owner", is_pcic_insured: false,
    ...(point ? { farm_latitude: point[0], farm_longitude: point[1], farm_location_source: "admin", farm_location_set_at: new Date().toISOString() } : {}),
  }), "farm");
  await must(sb.from("farmer_farmer_types").insert({ farmer_id: f.farmer_id, farmer_type_id: riceType.id }), "type");
  return f.farmer_id;
}
const rey = await addFarmer({ rsbsa: "09-73-00-025-390515", first: "Rey", last: "Cabiling", sex: "male", birth: "1978-03-14", contact: "09680837274", point: REY_POINT });
const meghan = await addFarmer({ rsbsa: "09-88-77-656-390565", first: "Meghan", last: "Pelaez", sex: "female", birth: "1996-08-02", contact: "09777372737" });
console.log(`Rey Cabiling (${rey}) and Meghan Pelaez (${meghan}) added in ${brgy.name}, ${purok5.name}.`);

// A photo to attach (any existing proof-of-planting photo, else the app icon).
let photo = { bytes: fs.readFileSync(path.join(here, "..", "..", "mobile", "assets", "icon.png")), type: "image/png", ext: "png" };
const { data: objects } = await sb.storage.from("crop-validation-photos").list("", { limit: 20 });
for (const folder of objects ?? []) {
  const { data: inside } = await sb.storage.from("crop-validation-photos").list(folder.name, { limit: 5 });
  const file = inside?.find((o) => /\.jpe?g$/i.test(o.name));
  if (!file) continue;
  const { data: blob } = await sb.storage.from("crop-validation-photos").download(`${folder.name}/${file.name}`);
  if (blob) {
    photo = { bytes: Buffer.from(await blob.arrayBuffer()), type: "image/jpeg", ext: "jpg" };
    break;
  }
}

// Sample farmers of the barangay with a login and nothing pending.
const { data: candidates } = await sb.from("farmers").select("farmer_id, rsbsa_no, first_name, surname, profile_id, addresses!inner ( barangay_id )")
  .eq("addresses.barangay_id", brgy.id).is("deleted_at", null).eq("status", "active").not("profile_id", "is", null).order("farmer_id");
const pending = new Set(((await sb.from("crop_validations").select("farmer_id").eq("status", "pending")).data ?? []).map((r) => r.farmer_id));
const pick = candidates.filter((f) => !pending.has(f.farmer_id) && !ledger.farmers.includes(f.farmer_id)).slice(0, 5);
if (pick.length < 5) throw new Error("Not enough sample farmers with a login in Upper Sang-an.");

async function submitAs(f, lat, lng, note) {
  const client = createClient(env.SUPABASE_URL, anonKey, { auth: { persistSession: false } });
  const loginId = f.rsbsa_no.replace(/\D/g, "").slice(-6);
  await must(client.auth.signInWithPassword({ email: `${loginId}@farmers.agrishare.ph`, password: "password123" }), `sign in ${loginId}`);
  const photoPath = `${f.farmer_id}/dupcheck-${Date.now()}.${photo.ext}`;
  await must(client.storage.from("crop-validation-photos").upload(photoPath, photo.bytes, { contentType: photo.type }), "photo");
  ledger.photos.push(photoPath);
  const row = await must(client.from("crop_validations").insert({
    farmer_id: f.farmer_id, photo_url: photoPath, latitude: lat, longitude: lng, gps_accuracy_meters: 12,
    captured_at: new Date().toISOString(), remarks: note, status: "pending",
  }).select("validation_id, duplicate_location").single(), "proof of planting");
  ledger.validations.push(row.validation_id);
  saveLedger();
  await client.auth.signOut();
  console.log(`  ${f.first_name} ${f.surname}: proof of planting ${row.validation_id} at ${lat}, ${lng} — ${row.duplicate_location ? "FLAGGED (possible duplicate location)" : "not flagged"}`);
  return row;
}
const A = [7.867, 123.52];
const C = [7.869, 123.523];
console.log("Proof of planting:");
await submitAs(pick[0], A[0], A[1], "Rice · 1.20 ha · planted Nov 20, 2026");
await submitAs(pick[1], +(A[0] + 0.00018).toFixed(6), A[1], "Rice · 1.10 ha · planted Nov 21, 2026"); // ~20 m
await submitAs(pick[2], C[0], C[1], "Corn · 0.80 ha · planted Nov 19, 2026");
await submitAs(pick[3], +(C[0] + 0.00072).toFixed(6), C[1], "Corn · 0.90 ha · planted Nov 22, 2026"); // ~80 m
await submitAs(pick[4], +(REY_POINT[0] + 0.000207).toFixed(6), REY_POINT[1], "Rice · 2.00 ha · planted Nov 23, 2026"); // ~23 m from Rey's farm
console.log(`Done. Ledger: ${LEDGER}`);
