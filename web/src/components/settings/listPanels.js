// Settings → Lists: the four lists the MAO Admin manages (the menu key is
// what the URL keeps: ?tab=lists&list=types).
export const LIST_PANELS = {
  barangays: { kind: "barangays", title: "Barangays", noun: "barangay", nouns: ["barangay", "barangays"], add: "Add barangay", description: "The barangays of Labangan. Farmers, sitios/puroks, associations, distributions and posts each belong to one." },
  sitios: { kind: "sitios", title: "Sitios / Puroks", noun: "sitio/purok", nouns: ["sitio/purok", "sitios/puroks"], add: "Add sitio/purok", description: "Each barangay's sitios and puroks, offered in the farmer form.", perBarangay: true },
  associations: { kind: "associations", title: "Farmers' Associations", noun: "farmers' association", nouns: ["association", "associations"], add: "Add association", description: "Each barangay's farmers' associations, offered in the farmer form.", perBarangay: true },
  units: { kind: "units", title: "Units", noun: "unit", nouns: ["unit", "units"], add: "Add unit", countLabel: "Commodities", description: "The units commodities and distributions are given in. Whole-numbers-only units (bags, pieces…) can't be split between farmers." },
  types: { kind: "farmerTypes", title: "Types of Farmer", noun: "type of farmer", nouns: ["type", "types"], add: "Add type of farmer", description: "How farmers are classified in the farmer form; the grey line shows the examples beside each type." },
};
