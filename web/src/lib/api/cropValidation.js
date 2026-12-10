import { supabase } from "../supabaseClient.js";

const SELECT = `
  validation_id, farmer_id, photo_url, latitude, longitude, gps_accuracy_meters,
  captured_at, status, remarks, reviewed_by, reviewed_at, created_at, duplicate_location,
  crop:crops ( crop_type, area_planted ),
  parcel:farm_parcels!crop_validations_parcel_id_fkey ( parcel_no, farm_size_hectares, farm_location, barangays ( name ) ),
  location_matches:crop_validation_location_matches!crop_validation_location_matches_validation_id_fkey (
    distance_m, source, other_validation_id, other_farmer_id, other_latitude, other_longitude,
    other:farmers!crop_validation_location_matches_other_farmer_id_fkey ( first_name, surname, rsbsa_no )
  ),
  farmers!crop_validations_farmer_id_fkey (
    farmer_id, rsbsa_no, surname, first_name, sex, birth_date, contact_no, status, deleted_at,
    addresses ( street, barangay, barangay_id, municipality, province ),
    farm_parcels ( parcel_id, parcel_no, farm_location, farm_size_hectares, ownership_type, crops ( crop_type ) ),
    profiles!profile_id ( avatar_url )
  ),
  reviewer:profiles!reviewed_by ( full_name )
`;

// Proof of planting and harvest reports share one set of words (Nov 27,
// 2026): Pending, Approved, Rejected.
const STATUS_LABELS = { pending: "Pending", approved: "Approved", rejected: "Rejected" };

function mapSubmission(row) {
  const farmer = row.farmers;
  const address = farmer?.addresses?.[0];
  const parcels = [...(farmer?.farm_parcels ?? [])].sort((a, b) => (a.parcel_no ?? 999) - (b.parcel_no ?? 999));
  const parcel = parcels[0];
  return {
    id: row.validation_id,
    farmerId: row.farmer_id,
    photoPath: row.photo_url,
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
    gpsAccuracyMeters: row.gps_accuracy_meters != null ? Number(row.gps_accuracy_meters) : null,
    capturedAt: row.captured_at,
    submittedAt: row.created_at,
    status: STATUS_LABELS[row.status] ?? row.status,
    // The submission's own crop when it was linked to one, otherwise the
    // farmer's recorded commodity (mobile submissions don't set crop_id).
    crop: row.crop?.crop_type ?? parcel?.crops?.[0]?.crop_type ?? "",
    areaPlanted: row.crop?.area_planted != null ? Number(row.crop.area_planted) : null,
    remarks: row.remarks ?? "",
    // The farm this proof of planting is for (the farmer picks it in the
    // app when they have more than one).
    farm: row.parcel
      ? { no: row.parcel.parcel_no ?? 1, size: Number(row.parcel.farm_size_hectares) || 0, location: row.parcel.farm_location ?? "", barangay: row.parcel.barangays?.name ?? "" }
      : null,
    farmCount: parcels.length,
    reviewedBy: row.reviewer?.full_name ?? null,
    reviewedAt: row.reviewed_at,
    // Within the set distance of another farmer's farm or proof of
    // planting: the nearest first. `otherName` is empty when the other
    // farmer is in a barangay this account can't see.
    duplicateLocation: !!row.duplicate_location,
    locationMatches: (row.location_matches ?? [])
      .map((m) => ({
        distanceM: Number(m.distance_m),
        source: m.source, // "farm" | "submission"
        otherValidationId: m.other_validation_id,
        otherFarmerId: m.other_farmer_id,
        otherName: m.other ? `${m.other.first_name} ${m.other.surname}` : "",
        otherRsbsa: m.other?.rsbsa_no ?? "",
        latitude: Number(m.other_latitude),
        longitude: Number(m.other_longitude),
      }))
      .sort((a, b) => a.distanceM - b.distanceM),
    farmer: farmer
      ? {
          id: farmer.farmer_id,
          rsbsaNo: farmer.rsbsa_no,
          firstName: farmer.first_name,
          lastName: farmer.surname,
          fullName: `${farmer.first_name} ${farmer.surname}`,
          sex: farmer.sex === "male" ? "Male" : "Female",
          birthDate: farmer.birth_date,
          contactNo: farmer.contact_no ?? "",
          address: [address?.street, address?.barangay, address?.municipality, address?.province].filter(Boolean).join(", "),
          barangay: address?.barangay ?? "",
          barangayId: address?.barangay_id ?? null,
          commodity: parcel?.crops?.[0]?.crop_type ?? "",
          // Every farm added up.
          farmSize: parcels.length ? Math.round(parcels.reduce((t, p) => t + (Number(p.farm_size_hectares) || 0), 0) * 100) / 100 : null,
          farmLocation: parcel?.farm_location ?? "",
          status: farmer.status === "active" ? "Active" : "Inactive",
          avatarUrl: farmer.profiles?.avatar_url ?? null,
        }
      : null,
  };
}

export async function listSubmissions() {
  const { data, error } = await supabase.from("crop_validations").select(SELECT).order("created_at", { ascending: false });
  if (error) throw error;
  // A deleted farmer's pending/past submissions drop out of this list —
  // their crop_validations rows still exist (no cascade), just no longer
  // surfaced here.
  return data.filter((row) => !row.farmers?.deleted_at).map(mapSubmission);
}

// photo_url is a private Storage object path (e.g. "12/1735600000000.jpg"),
// not a public URL — the bucket is private (RLS-gated to the owning farmer
// + staff), so every render needs a fresh short-lived signed URL.
export async function getSignedPhotoUrl(path, expiresInSeconds = 3600) {
  if (!path) return null;
  const { data, error } = await supabase.storage.from("crop-validation-photos").createSignedUrl(path, expiresInSeconds);
  if (error) throw error;
  return data.signedUrl;
}

async function reviewSubmission(validationId, status, remarks) {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase
    .from("crop_validations")
    .update({
      status,
      remarks: remarks || null,
      reviewed_by: user?.id ?? null,
      reviewed_at: new Date().toISOString(),
    })
    .eq("validation_id", validationId);
  if (error) throw error;

  const { data: fresh, error: fetchErr } = await supabase.from("crop_validations").select(SELECT).eq("validation_id", validationId).single();
  if (fetchErr) throw fetchErr;
  return mapSubmission(fresh);
}

export function approveSubmission(validationId, remarks) {
  return reviewSubmission(validationId, "approved", remarks);
}

export function rejectSubmission(validationId, remarks) {
  return reviewSubmission(validationId, "rejected", remarks);
}
// Farmer Profile drawer: every proof-of-planting submission from one
// farmer, newest first, each with its own status.
export async function listSubmissionsForFarmer(farmerId) {
  const { data, error } = await supabase
    .from("crop_validations")
    .select("validation_id, status, remarks, created_at, reviewed_at, crop:crops ( crop_type ), reviewer:profiles!reviewed_by ( full_name )")
    .eq("farmer_id", farmerId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map((row) => ({
    id: row.validation_id,
    status: STATUS_LABELS[row.status] ?? row.status,
    crop: row.crop?.crop_type ?? "",
    submittedAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewer?.full_name ?? null,
    remarks: row.remarks ?? "",
  }));
}
