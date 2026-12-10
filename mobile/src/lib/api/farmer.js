import { supabase } from "../supabaseClient";
import { dbStatusToLabel } from "../status";

const SELECT = `
  farmer_id, profile_id, rsbsa_no, surname, first_name, contact_no, status, org_affiliation,
  farmer_types ( id, name, sort_order ),
  addresses ( barangay, street, barangays ( name, center_lat, center_lng ) ),
  farm_parcels ( parcel_id, parcel_no, farm_size_hectares, farm_location, ownership_type, is_pcic_insured, barangays ( name ), crops ( crop_type ) ),
  profiles!profile_id ( avatar_url, must_change_password )
`;

// Maps a farmers row (joined with address/parcel/crop) to the shape every
// mobile screen already expects from the old mock `currentFarmer` object.
function mapFarmer(row) {
  const address = row.addresses?.[0];
  const parcels = [...(row.farm_parcels ?? [])].sort((a, b) => (a.parcel_no ?? 999) - (b.parcel_no ?? 999) || a.parcel_id - b.parcel_id);
  const parcel = parcels[0];
  const total = Math.round(parcels.reduce((a, p) => a + (Number(p.farm_size_hectares) || 0), 0) * 100) / 100;
  return {
    farmerId: row.farmer_id,
    profileId: row.profile_id,
    firstName: row.first_name,
    lastName: row.surname,
    rsbsaNo: row.rsbsa_no,
    barangay: address?.barangays?.name ?? address?.barangay ?? "",
    // The barangay's approximate center, when the MAO has one on file (for
    // the "far from your barangay" check on geotagged photos).
    barangayCenter: address?.barangays?.center_lat != null ? { lat: Number(address.barangays.center_lat), lng: Number(address.barangays.center_lng) } : null,
    // Sitio/purok and farmers' association (names from the MAO's lists).
    sitioPurok: address?.street ?? "",
    association: row.org_affiliation ?? "",
    contactNo: row.contact_no ?? "",
    // Every farm added up.
    farmSize: parcels.length ? `${total.toFixed(2)} ha` : "—",
    // Total farm size in hectares (every parcel), for suggested quantities.
    farmSizeHa: total,
    // Each farm (Farm 1 first), with its own barangay: the Profile lists
    // them and proof of planting asks which one when there are several.
    farms: parcels.map((p, i) => ({
      id: p.parcel_id,
      no: i + 1,
      barangay: p.barangays?.name ?? "",
      sitio: p.farm_location ?? "",
      sizeHa: Number(p.farm_size_hectares) || 0,
      ownership: p.ownership_type ?? "",
      pcic: p.is_pcic_insured === true ? "Yes" : p.is_pcic_insured === false ? "No" : "Not Applicable",
    })),
    // Types of farmer (one or more), e.g. Rice farmer and Livestock farmer,
    // in the MAO's list order.
    types: [...(row.farmer_types ?? [])]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name))
      .map((t) => ({ id: t.id, name: t.name })),
    primaryCommodity: parcel?.crops?.[0]?.crop_type ?? "—",
    // A farmer's own status is only Active/Inactive — validation belongs to
    // each proof-of-planting submission (see api/cropValidation).
    status: dbStatusToLabel(row.status),
    avatarUrl: row.profiles?.avatar_url ?? null,
    mustChangePassword: row.profiles?.must_change_password ?? false,
  };
}

export async function getMyFarmerProfile(authUserId) {
  const { data, error } = await supabase.from("farmers").select(SELECT).eq("profile_id", authUserId).single();
  if (error) throw error;
  return mapFarmer(data);
}
