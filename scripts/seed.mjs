// Seeds Firestore with the synthetic multi-district demo data (PRD.md
// section 9, Day 1, extended by Block F.2) — facility reference data for
// both the original 7-facility Nalgonda district and the newer 4-facility
// Warangal district, ~9 days of backdated historical raw_reports per
// tracked item (so the Forecast Agent has real time-series data from the
// very first run), and starter recommendations mirroring
// setu-design.html's pre-loaded demo cards (Nalgonda) plus one intra-
// district example for Warangal (Block F.2).
//
// Usage:
//   cd scripts && npm install && npm run seed
//
// Requires either:
//   - ../.secrets/setu-admin-sdk.json to exist (created by the setup steps
//     in docs/SETUP.md), or
//   - FIREBASE_SERVICE_ACCOUNT env var set to the full service account JSON.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { FACILITIES, neighborsOf, facilityById } from "../dashboard/lib/domain/facilities.js";
import { ITEM_POOL } from "../dashboard/lib/domain/facilities.js";
import { resolveHfrId, internalFallbackHfrId } from "../dashboard/lib/domain/hfrRegistry.js";
import { resolveDrugRegistryCode, internalFallbackDrugCode } from "../dashboard/lib/domain/drugRegistry.js";
import { DEFAULT_DISTRICT_ID } from "../dashboard/lib/domain/roles.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadCredential() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  }
  const keyPath = join(__dirname, "..", ".secrets", "setu-admin-sdk.json");
  if (!existsSync(keyPath)) {
    throw new Error(
      `No service account found. Set FIREBASE_SERVICE_ACCOUNT or place a key at ${keyPath}. See docs/SETUP.md.`
    );
  }
  return JSON.parse(readFileSync(keyPath, "utf8"));
}

initializeApp({ credential: cert(loadCredential()) });
const db = getFirestore();

const HISTORY_DAYS = 9;

function clamp(n, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, n));
}

async function clearCollection(name) {
  const snap = await db.collection(name).get();
  if (snap.empty) return 0;
  const batches = [];
  let batch = db.batch();
  let count = 0;
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
    count += 1;
    if (count % 400 === 0) {
      batches.push(batch.commit());
      batch = db.batch();
    }
  }
  batches.push(batch.commit());
  await Promise.all(batches);
  return snap.size;
}

function buildHistoryPoints({ endLevel, days, declining }) {
  const points = [];
  const now = Date.now();
  const startLevel = declining ? clamp(endLevel + 35 + Math.random() * 15) : clamp(endLevel + (Math.random() - 0.5) * 6);
  for (let i = days; i >= 1; i--) {
    const t = (days - i) / (days - 1 || 1); // 0 -> 1 across the window
    const base = startLevel + (endLevel - startLevel) * t;
    const noise = declining ? (Math.random() - 0.5) * 4 : (Math.random() - 0.5) * 5;
    const level = Math.round(clamp(base + noise));
    const msAgo = i * 24 * 60 * 60 * 1000 - Math.round(Math.random() * 3 * 60 * 60 * 1000);
    points.push({ level, date: new Date(now - msAgo) });
  }
  return points;
}

async function seedFacilities() {
  const batch = db.batch();
  for (const f of FACILITIES) {
    const items = {};
    for (const [item, level] of Object.entries(f.initialItemLevels)) {
      items[item] = { level, updated_at: Timestamp.now() };
    }
    const levels = Object.values(items).map((i) => i.level);
    const stockIndex = Math.round(levels.reduce((a, b) => a + b, 0) / levels.length);
    const connections = neighborsOf(f.id).map((nid) => facilityById(nid).code);

    // Block A — Pillar 1 identity: attempt a real HFR resolution, fall back
    // to a clearly-flagged internal ID and record *why* rather than
    // silently substituting one for the other. See docs/DECISIONS.md.
    const hfrResult = await resolveHfrId(f);
    const hfrId = hfrResult.status === "resolved" ? hfrResult.hfr_id : internalFallbackHfrId(f.code);

    const ref = db.collection("facilities").doc(f.code);
    batch.set(ref, {
      name: f.name,
      pos: f.pos,
      lat: f.lat,
      lng: f.lng,
      capacity_baseline: f.capacityBaseline,
      items,
      stock_index: stockIndex,
      watched_item: f.watchedItem,
      connections,
      // Block F.2 — read from the facility's own record (dashboard/lib/
      // domain/facilities.js now carries district_id directly on every
      // FACILITIES entry, both original and new) instead of hardcoding
      // DEFAULT_DISTRICT_ID for every facility regardless of which district
      // it actually belongs to.
      district_id: f.district_id ?? DEFAULT_DISTRICT_ID,
      hfr_id: hfrId,
      hfr_status: hfrResult.status,
      hfr_reason: hfrResult.reason || hfrResult.error || null,
      updated_at: Timestamp.now(),
    });
    // Contact info lives in a subcollection with its own, stricter
    // firestore.rules entry (district-office roles only) — see Block A,
    // docs/DECISIONS.md, and docs/GAP-ANALYSIS.md's Pillar 5 flag on why
    // phone numbers were pulled out of the publicly-listable parent doc.
    batch.set(ref.collection("private").doc("contact"), {
      whatsapp_number: null, // set manually per docs/SETUP.md if you want live Sandbox notifications
    });
    console.log(`  ${f.code}: hfr_status=${hfrResult.status} hfr_id=${hfrId}`);
  }
  await batch.commit();
  console.log(`Seeded ${FACILITIES.length} facilities.`);
}

async function seedDrugRegistry() {
  const batch = db.batch();
  for (const item of ITEM_POOL) {
    const result = await resolveDrugRegistryCode(item);
    const code = result.status === "resolved" ? result.code : internalFallbackDrugCode(item);
    const ref = db.collection("drug_items").doc(item);
    batch.set(ref, {
      name: item,
      drug_registry_code: code,
      drug_registry_status: result.status,
      drug_registry_reason: result.reason || result.error || null,
      updated_at: Timestamp.now(),
    });
    console.log(`  ${item}: drug_registry_status=${result.status} code=${code}`);
  }
  await batch.commit();
  console.log(`Seeded ${ITEM_POOL.length} drug_items reference records.`);
}

async function seedHistory() {
  let batch = db.batch();
  let count = 0;
  let flushes = [];

  for (const f of FACILITIES) {
    const secondaryItem = ITEM_POOL.find((i) => i !== f.watchedItem) || ITEM_POOL[0];
    const historyTargets = [
      { item: f.watchedItem, declining: true },
      { item: secondaryItem, declining: false },
    ].filter((h) => h.item);

    for (const { item, declining } of historyTargets) {
      const endLevel = f.initialItemLevels[item] ?? 60;
      const points = buildHistoryPoints({ endLevel, days: HISTORY_DAYS, declining });
      for (const { level, date } of points) {
        const ref = db.collection("raw_reports").doc();
        batch.set(ref, {
          facility_id: f.code,
          facility_code_guess: f.code,
          item,
          channel: "synthetic_history",
          source_text: `[synthetic seed data] ${f.name} — ${item} stock check`,
          from_phone: null,
          extracted: null,
          numeric_level: level,
          confidence: 1.0,
          needs_review: false,
          // Block F.1/F.2 — sourced from the facility this report concerns
          // (facilities.js now carries district_id on every FACILITIES
          // entry directly), not a global constant, so district-scoped
          // reads (firestore.rules, dashboard/src/hooks) work correctly
          // per-facility from seed time. Fallback kept defensively in case
          // a future facility entry omits the field.
          district_id: f.district_id ?? DEFAULT_DISTRICT_ID,
          timestamp: Timestamp.fromDate(date),
        });
        count += 1;
        if (count % 400 === 0) {
          flushes.push(batch.commit());
          batch = db.batch();
        }
      }
    }
  }
  flushes.push(batch.commit());
  await Promise.all(flushes);
  console.log(`Seeded ${count} synthetic historical raw_reports.`);
}

async function seedStarterRecommendations() {
  const starters = [
    {
      from_facility: "PHC-03",
      to_facility: "PHC-02",
      item: "Paracetamol",
      qty: 40,
      distance_km: null,
      rationale:
        "Kothapalle holds surplus Paracetamol stock; Ramnagar's forecast shows a possible stockout within 2 days.",
      method: "seed_example",
    },
    {
      from_facility: "PHC-05",
      to_facility: "PHC-06",
      item: "Amoxicillin",
      qty: 25,
      distance_km: null,
      rationale:
        "Narsapur Rural holds surplus Amoxicillin stock; Bikkanapalle's forecast shows a possible stockout within 1 day.",
      method: "seed_example",
    },
    // Block F.2 — one starter recommendation for the second district,
    // sourced only from district 2's own facilities (WGL-02 -> WGL-01, both
    // Warangal) — deliberately intra-district, not a cross-district example,
    // so the seeded starter data itself demonstrates isolation rather than
    // accidentally undermining it.
    {
      from_facility: "WGL-02",
      to_facility: "WGL-01",
      item: "ORS",
      qty: 30,
      distance_km: null,
      rationale:
        "Kazipet holds surplus ORS stock; Hanamkonda Central's forecast shows a possible stockout within 2 days.",
      method: "seed_example",
    },
  ];

  const batch = db.batch();
  for (const rec of starters) {
    const fromF = FACILITIES.find((f) => f.code === rec.from_facility);
    const toF = FACILITIES.find((f) => f.code === rec.to_facility);
    const distance = fromF && toF ? haversine(fromF, toF) : null;
    const ref = db.collection("recommendations").doc();
    batch.set(ref, {
      ...rec,
      distance_km: distance != null ? Math.round(distance * 10) / 10 : null,
      status: "pending",
      trigger_facility_id: null,
      trigger_item: null,
      // Block F.1 — sourced from the facility the recommendation concerns
      // (the destination facility, i.e. where the shortage triggering this
      // transfer lives). fromF/toF are always in the same district in this
      // seed data (a starter recommendation is intentionally intra-district
      // — see Block F.2), so either facility's district_id would agree; we
      // read it from toF for consistency with allocate.py's convention of
      // sourcing district_id from the demand (destination) side. Same
      // pre-F.2 fallback as seedHistory() above.
      district_id: (toF ? toF.district_id : fromF?.district_id) ?? DEFAULT_DISTRICT_ID,
      created_at: Timestamp.now(),
    });
  }
  await batch.commit();
  console.log(`Seeded ${starters.length} starter recommendations.`);
}

function haversine(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(h));
}

async function main() {
  console.log("Clearing raw_reports, forecasts, recommendations, notifications...");
  for (const name of ["raw_reports", "forecasts", "recommendations", "notifications"]) {
    const n = await clearCollection(name);
    console.log(`  cleared ${n} docs from ${name}`);
  }
  await seedFacilities();
  await seedDrugRegistry();
  await seedHistory();
  await seedStarterRecommendations();
  console.log("Done. Firestore is ready for the dashboard.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
