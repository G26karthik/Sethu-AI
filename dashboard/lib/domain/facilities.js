// Canonical synthetic district dataset for Setu.
//
// This is the single source of truth for the demo's facility network —
// used by scripts/seed.mjs to populate Firestore, and by the Intake Agent
// (api/webhook/whatsapp.js, api/dev/simulate.js) to ground Gemini's
// extraction prompt with the real set of valid facility codes/items.
//
// Positions and adjacency (CONNECTIONS) for the original PHC-01..PHC-07 set
// are ported unchanged from the setu-design.html prototype so the 3D
// network visualization matches exactly. Lat/lng are illustrative, loosely
// centered on Nalgonda district, Telangana (several of these town names —
// Devarakonda, Narsapur — are real places there), NOT real facility
// coordinates. This is synthetic data, disclosed as such — see
// docs/DECISIONS.md and ARCHITECTURE.md section 7.
//
// Block F.2 (docs/DECISIONS.md §13) adds a second, smaller synthetic
// district — WGL-01..WGL-04, "Warangal" — illustrative and disclosed the
// same way as the original 7, loosely centered on real Warangal district,
// Telangana (distinct from Nalgonda), with its own coordinate cluster and
// adjacency list. Every facility object now carries its own `district_id`
// field directly (previously this was only injected at seed time via
// DEFAULT_DISTRICT_ID in scripts/seed.mjs) — see the DISTRICTS map below.

import { DEFAULT_DISTRICT_ID } from "./roles.js";

export const ITEM_POOL = [
  "Paracetamol",
  "ORS",
  "Amoxicillin",
  "IV Fluids",
  "Insulin",
  "Oxytocin",
];

// Block F.2 — second synthetic demo district. A real Telangana district
// name, distinct from Nalgonda, matching this file's existing "loosely
// centered on a real district, illustrative, not real coordinates"
// disclosure convention.
export const SECOND_DISTRICT_ID = "district-warangal-demo";

// Synthetic-demo placeholders for the HFR search call (dashboard/lib/domain/hfrRegistry.js).
// These are NOT verified real LGD (Local Government Directory) codes for
// Nalgonda/Warangal districts — they're plausible-shaped placeholders,
// flagged as such, because these are synthetic facility names to begin with
// (see docs/DECISIONS.md section 5) and would not match a real HFR entry
// regardless of code accuracy. Real facility onboarding replaces both the
// facility list and these placeholders together — see docs/DECISIONS.md,
// Block A.
const SYNTHETIC_STATE_LGD_CODE = "36"; // Telangana (placeholder, unverified — see note above)
const SYNTHETIC_DISTRICT_LGD_CODE = "523"; // Nalgonda (placeholder, unverified — see note above)
const SYNTHETIC_DISTRICT_LGD_CODE_WGL = "520"; // Warangal (placeholder, unverified — same caveat as above)

// district center used to derive lat/lng from the design file's 3D (x,z)
// layout — see docs/DECISIONS.md for the conversion math. Nalgonda cluster
// (original 7 facilities) unchanged from pre-F.2.
const CENTER_LAT = 16.9;
const CENTER_LNG = 79.4;
const KM_PER_UNIT = 3.2;
const KM_PER_DEG_LAT = 111.0;
const KM_PER_DEG_LNG = 111.0 * Math.cos((CENTER_LAT * Math.PI) / 180);

function toLatLng([x, , z]) {
  return {
    lat: Number((CENTER_LAT + (z * KM_PER_UNIT) / KM_PER_DEG_LAT).toFixed(4)),
    lng: Number((CENTER_LNG + (x * KM_PER_UNIT) / KM_PER_DEG_LNG).toFixed(4)),
  };
}

// Block F.2 — second district's own center, ~65km northeast of the Nalgonda
// cluster (loosely toward real Warangal district, Telangana — illustrative,
// not real facility coordinates, same disclosure as the Nalgonda cluster
// above). A separate center (not just an offset added to the same CENTER_LAT/
// LNG) keeps the two clusters visually and numerically distinct in the
// Firestore console and on any map view.
const CENTER_LAT_WGL = 17.98;
const CENTER_LNG_WGL = 79.6;
const KM_PER_DEG_LNG_WGL = 111.0 * Math.cos((CENTER_LAT_WGL * Math.PI) / 180);

function toLatLngWgl([x, , z]) {
  return {
    lat: Number((CENTER_LAT_WGL + (z * KM_PER_UNIT) / KM_PER_DEG_LAT).toFixed(4)),
    lng: Number((CENTER_LNG_WGL + (x * KM_PER_UNIT) / KM_PER_DEG_LNG_WGL).toFixed(4)),
  };
}

// pos: [x, y, z] — same coordinate space as setu-design.html's Three.js scene.
// initialItemLevels: starting stock index (0-100) per item for this facility.
const NALGONDA_FACILITIES = [
  {
    id: 0,
    code: "PHC-01",
    name: "Chandapur Town",
    pos: [-3.2, 0, 1.4],
    capacityBaseline: 100,
    watchedItem: null,
    initialItemLevels: { Paracetamol: 78, ORS: 70, Amoxicillin: 74, "IV Fluids": 68, Insulin: 60, Oxytocin: 72 },
  },
  {
    id: 1,
    code: "PHC-02",
    name: "Ramnagar",
    pos: [2.6, 0, -2.1],
    capacityBaseline: 100,
    watchedItem: "Paracetamol",
    initialItemLevels: { Paracetamol: 22, ORS: 58, Amoxicillin: 51, "IV Fluids": 44, Insulin: 55, Oxytocin: 49 },
  },
  {
    id: 2,
    code: "PHC-03",
    name: "Kothapalle",
    pos: [4.4, 0, 1.8],
    capacityBaseline: 100,
    watchedItem: null,
    initialItemLevels: { Paracetamol: 85, ORS: 80, Amoxicillin: 77, "IV Fluids": 82, Insulin: 71, Oxytocin: 75 },
  },
  {
    id: 3,
    code: "PHC-04",
    name: "Devarakonda",
    pos: [-0.6, 0, -3.4],
    capacityBaseline: 100,
    watchedItem: "ORS",
    initialItemLevels: { Paracetamol: 52, ORS: 45, Amoxicillin: 48, "IV Fluids": 50, Insulin: 40, Oxytocin: 46 },
  },
  {
    id: 4,
    code: "PHC-05",
    name: "Narsapur Rural",
    pos: [-4.8, 0, -1.6],
    capacityBaseline: 100,
    watchedItem: null,
    initialItemLevels: { Paracetamol: 90, ORS: 85, Amoxicillin: 90, "IV Fluids": 88, Insulin: 80, Oxytocin: 83 },
  },
  {
    id: 5,
    code: "PHC-06",
    name: "Bikkanapalle",
    pos: [0.8, 0, 3.2],
    capacityBaseline: 100,
    watchedItem: "Amoxicillin",
    initialItemLevels: { Paracetamol: 60, ORS: 55, Amoxicillin: 15, "IV Fluids": 58, Insulin: 50, Oxytocin: 53 },
  },
  {
    id: 6,
    code: "PHC-07",
    name: "Yellareddy",
    pos: [5.6, 0, -0.4],
    capacityBaseline: 100,
    watchedItem: "IV Fluids",
    initialItemLevels: { Paracetamol: 65, ORS: 60, Amoxicillin: 62, "IV Fluids": 38, Insulin: 58, Oxytocin: 57 },
  },
].map((f) => ({
  ...f,
  ...toLatLng(f.pos),
  district_id: DEFAULT_DISTRICT_ID,
  stateLGDCode: SYNTHETIC_STATE_LGD_CODE,
  districtLGDCode: SYNTHETIC_DISTRICT_LGD_CODE,
}));

// Block F.2 — second, smaller district (4 facilities), distinct code prefix
// (WGL- instead of PHC-) so they're visually distinguishable in the
// Firestore console and so findFacilityCodeInText() (below) can be
// generalized cleanly instead of hardcoding "PHC". id numbering continues
// from the Nalgonda set (7-10) since EDGES below references these ids and
// they must all be unique across the combined FACILITIES array.
const WARANGAL_FACILITIES = [
  {
    id: 7,
    code: "WGL-01",
    name: "Hanamkonda Central",
    pos: [-2.0, 0, 2.4],
    capacityBaseline: 100,
    watchedItem: "ORS",
    initialItemLevels: { Paracetamol: 66, ORS: 24, Amoxicillin: 58, "IV Fluids": 61, Insulin: 55, Oxytocin: 60 },
  },
  {
    id: 8,
    code: "WGL-02",
    name: "Kazipet",
    pos: [2.8, 0, 1.6],
    capacityBaseline: 100,
    watchedItem: null,
    initialItemLevels: { Paracetamol: 88, ORS: 82, Amoxicillin: 86, "IV Fluids": 80, Insulin: 75, Oxytocin: 79 },
  },
  {
    id: 9,
    code: "WGL-03",
    name: "Parkal Rural",
    pos: [1.2, 0, -3.0],
    capacityBaseline: 100,
    watchedItem: "Insulin",
    initialItemLevels: { Paracetamol: 55, ORS: 52, Amoxicillin: 50, "IV Fluids": 48, Insulin: 20, Oxytocin: 45 },
  },
  {
    id: 10,
    code: "WGL-04",
    name: "Narsampet",
    pos: [-3.4, 0, -1.8],
    capacityBaseline: 100,
    watchedItem: null,
    initialItemLevels: { Paracetamol: 91, ORS: 86, Amoxicillin: 84, "IV Fluids": 89, Insulin: 78, Oxytocin: 82 },
  },
].map((f) => ({
  ...f,
  ...toLatLngWgl(f.pos),
  district_id: SECOND_DISTRICT_ID,
  stateLGDCode: SYNTHETIC_STATE_LGD_CODE,
  districtLGDCode: SYNTHETIC_DISTRICT_LGD_CODE_WGL,
}));

// Merged so every existing consumer that imports FACILITIES continues to
// work unchanged (same flat array shape, just more entries) — see
// docs/DECISIONS.md §13 for the Block F.2 write-up.
export const FACILITIES = [...NALGONDA_FACILITIES, ...WARANGAL_FACILITIES];

// adjacency — Nalgonda edges are the same edges as setu-design.html
// (unchanged). Recommendations and the particle-transfer animation are
// restricted to these routes so the visual network and the optimizer's
// feasible set always agree. Block F.2 adds a separate WGL_EDGES adjacency
// list for the second district — deliberately NOT merged into one
// undifferentiated list without review: no WGL-* id (7-10) is paired with
// any PHC-* id (0-6) anywhere below. This is the concrete mechanism that
// keeps the allocation LP's candidate routes (dashboard/api/agents/
// allocate.py's _candidate_arcs(), which walks facilities[s_id].connections)
// from ever proposing a cross-district transfer — a cross-district edge
// here would silently defeat Block F's whole isolation goal.
const NALGONDA_EDGES = [
  [0, 1], [0, 3], [0, 4], [0, 5],
  [1, 2], [1, 3], [1, 6],
  [2, 6],
  [3, 4], [3, 5],
  [4, 5],
];

const WARANGAL_EDGES = [
  [7, 8], [7, 9], [7, 10],
  [8, 9],
  [9, 10],
];

export const EDGES = [...NALGONDA_EDGES, ...WARANGAL_EDGES];

export function neighborsOf(id) {
  const out = [];
  for (const [a, b] of EDGES) {
    if (a === id) out.push(b);
    else if (b === id) out.push(a);
  }
  return out;
}

export function facilityByCode(code) {
  if (!code) return null;
  const norm = String(code).trim().toUpperCase();
  return FACILITIES.find((f) => f.code.toUpperCase() === norm) || null;
}

export function facilityById(id) {
  return FACILITIES.find((f) => f.id === id) || null;
}

// Block D.2 — a plain, non-AI facility-code scanner used ONLY by the
// delivery-confirmation reply path (dashboard/lib/intakePipeline.js,
// dashboard/lib/domain/deliveryWords.js). Every other facility resolution in
// this codebase (extractReport()'s facility_code field) goes through Gemini,
// not a regex — this one deliberately doesn't, because a delivery
// confirmation reply is matched by a fixed keyword list (see
// deliveryWords.js), not an AI extraction, and it would be inconsistent to
// keyword-match the "received" half of the message but AI-extract the
// facility half. Returns the canonical code only if it's a real, known
// facility — never a fabricated one.
//
// Block F.2 fix: the original version of this function hardcoded a
// `/PHC-?\s*0*(\d{1,2})/` regex, which would silently never match a WGL-*
// code (or any future non-"PHC" prefix) in a WhatsApp delivery-confirmation
// reply — a real, disclosed bug this block's second district would have
// exposed immediately (a Warangal facility replying "received" with its own
// code would never resolve). Generalized to derive the set of known code
// prefixes directly from FACILITIES itself (today: "PHC", "WGL") instead of
// hardcoding one, so a future third district's prefix does not require
// touching this function again. The contract is unchanged: matches
// "<PREFIX>-04", "<PREFIX>04", "<prefix> 4", etc., and only ever returns a
// code that facilityByCode() confirms is real — it still never fabricates one.
const CODE_PREFIXES = [...new Set(FACILITIES.map((f) => f.code.split("-")[0]))];

export function findFacilityCodeInText(text) {
  const upper = String(text || "").toUpperCase();
  const prefixPattern = CODE_PREFIXES.join("|");
  const re = new RegExp(`(${prefixPattern})-?\\s*0*(\\d{1,2})`);
  const match = upper.match(re);
  if (!match) return null;
  const candidate = `${match[1]}-${match[2].padStart(2, "0")}`;
  return facilityByCode(candidate) ? candidate : null;
}

// haversine distance in km — used by the seed script to precompute route
// distances and by the Allocation Agent's LP cost coefficients.
export function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(h));
}
