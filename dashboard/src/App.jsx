import { useMemo, useRef, useState } from "react";
import NavHeader from "./components/NavHeader.jsx";
import Hero from "./components/Hero.jsx";
import ProblemStats from "./components/ProblemStats.jsx";
import Stepper from "./components/Stepper.jsx";
import DashboardSection from "./components/DashboardSection.jsx";
import StackStrip from "./components/StackStrip.jsx";
import Footer from "./components/Footer.jsx";
import ToastStack from "./components/ToastStack.jsx";
import LoginScreen from "./components/LoginScreen.jsx";
import LandingPage from "./components/LandingPage.jsx";
import FacilityReporterView from "./components/FacilityReporterView.jsx";
import { useFacilities, edgesFromFacilities } from "./hooks/useFacilities.js";
import { useRecommendations } from "./hooks/useRecommendations.js";
import { useNeedsReview } from "./hooks/useNeedsReview.js";
import { useDispatches } from "./hooks/useDispatches.js";
import { useToasts } from "./hooks/useToasts.js";
import { useAuth } from "./hooks/useAuth.js";
import { useOfflineQueue } from "./hooks/useOfflineQueue.js";
import { simulateNewReport } from "./lib/api.js";
import { QueuedOfflineError } from "./lib/offlineQueue.js";

// Block A — RBAC gate. Previously this component rendered the full
// dashboard to anyone (docs/DECISIONS.md's old "no auth layer" section) —
// see firestore.rules for why that's no longer safe once raw_reports/
// facilities carry phone numbers. Three structurally distinct experiences
// now exist below, one per role — not one dashboard with a role flag.
export default function App() {
  const session = useAuth();
  const [showLogin, setShowLogin] = useState(false);

  if (session.loading) {
    return <div className="wrap" style={{ padding: "120px 32px", textAlign: "center" }}>Loading…</div>;
  }
  if (!session.user) {
    // Anonymous visitors see the public landing page first (explains the
    // product, the 3D network visual, who each role is for) rather than a
    // bare login form with no context — clicking "Sign in" anywhere on it
    // reveals the actual form. Refreshing/deep-linking always lands back on
    // the landing page (showLogin is local component state, not a route),
    // which is the intended behavior here — there's no dedicated /login URL
    // to deep-link to yet.
    return showLogin ? (
      <LoginScreen onLogin={session.login} onBack={() => setShowLogin(false)} />
    ) : (
      <LandingPage onEnter={() => setShowLogin(true)} />
    );
  }
  if (!session.role) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="wordmark">Setu<span className="dot">.</span></div>
          <p className="login-sub">
            Signed in as {session.user.email}, but no role is assigned to this account yet. Ask a district
            administrator to run <code>scripts/create_user.mjs</code> for this email. See <code>docs/SETUP.md</code>.
          </p>
          <button className="btn btn-ghost" onClick={session.logout}>Sign out</button>
        </div>
      </div>
    );
  }
  if (session.role === "facility_reporter") {
    return (
      <>
        <NavHeader session={session} onLogout={session.logout} />
        <FacilityReporterView facilityId={session.facilityId} />
        <Footer />
      </>
    );
  }

  return <DistrictOfficeDashboard session={session} />;
}

function DistrictOfficeDashboard({ session }) {
  const canDecide = session.role === "district_approver";
  // Block F.5 (docs/DECISIONS.md §13) — an auditor's whole role is
  // cross-district oversight (firestore.rules keeps that unconditional, see
  // Block F.3), so their session passes `null` here, preserving the
  // pre-F.5 unfiltered query. A district_approver passes their own
  // session.districtId, scoping every hook below to just their district.
  const districtScope = session.role === "auditor" ? null : session.districtId;
  const { facilities } = useFacilities(districtScope);
  const edges = useMemo(() => edgesFromFacilities(facilities), [facilities]);
  const { recommendations, approve, reject } = useRecommendations(districtScope);
  const needsReview = useNeedsReview(districtScope);
  const dispatches = useDispatches(districtScope);
  const escalatedCount = dispatches.filter((d) => d.status === "escalated").length;
  const { toasts, push } = useToasts();
  // Block E.2 — offline action queue (docs/DECISIONS.md section 12.4/12.5).
  // Replays automatically on reconnect / on load if already back online;
  // queuedCount surfaces in NavHeader so a queued action stays visible even
  // after its "queued" toast has faded.
  const { queuedCount } = useOfflineQueue(push);

  const [selectedId, setSelectedId] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const sceneRef = useRef(null);

  const selectedFacility = facilities.find((f) => f.id === selectedId) || null;
  const connectionCount = selectedFacility ? (selectedFacility.connections || []).length : 0;
  const pendingCount = recommendations.filter((r) => r.uiStatus === "pending" || r.uiStatus === "approving").length;

  async function handleSimulate() {
    setSimulating(true);
    try {
      const result = await simulateNewReport();
      if (result.needsReview) {
        push("New WhatsApp report received — low confidence, flagged for manual review.", false);
      } else {
        push(`New report via WhatsApp — ${result.item} running low at ${result.facilityId}.`, true);
        if (result.forecast?.allocation?.recommendationsCreated?.length) {
          push(
            `Allocation Agent proposed ${result.forecast.allocation.recommendationsCreated.length} transfer(s) to cover the gap.`,
            true
          );
        }
      }
    } catch (err) {
      push(`Simulate failed: ${err.message}`, false);
    } finally {
      setSimulating(false);
    }
  }

  async function handleApprove(rec, modifiedQty) {
    if (!canDecide) {
      push("Auditors have read-only access — only a district approver can approve a transfer.", false);
      return;
    }
    const finalQty = modifiedQty ?? rec.qty;
    try {
      const result = await approve(rec, modifiedQty);
      sceneRef.current?.launchParticle(rec.from_facility, rec.to_facility);
      const notif = result?.notifications?.find((n) => n.direction === "destination");
      if (notif?.status === "sent") {
        push(`${rec.to_facility} confirmed via WhatsApp — ${finalQty} units of ${rec.item} incoming from ${rec.from_facility}.`, true);
      } else if (notif?.status === "skipped_sandbox_not_joined" || notif?.status === "skipped_no_number") {
        push(`Transfer approved — WhatsApp confirmation skipped (${notif.status.replaceAll("_", " ")}).`, true);
      } else {
        push(`Transfer approved — ${finalQty} units of ${rec.item}, ${rec.from_facility} → ${rec.to_facility}.`, true);
      }
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        // Block E.2 — not a failure: the approval click itself already
        // happened, it just couldn't reach the server right now. Queued
        // locally, will replay automatically on reconnect (see
        // useOfflineQueue.js) — surfaced distinctly from a real failure so
        // the district approver doesn't think the click was lost.
        push(
          `Offline — approval of ${finalQty} units of ${rec.item} (${rec.from_facility} → ${rec.to_facility}) has been queued and will complete once you're back online.`,
          false
        );
      } else {
        push(`Approve failed: ${err.message}`, false);
      }
    }
  }

  async function handleReject(rec) {
    if (!canDecide) {
      push("Auditors have read-only access — only a district approver can reject a transfer.", false);
      return;
    }
    try {
      await reject(rec);
      push("Recommendation dismissed — flagged for manual review by the district office.", false);
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        push(
          `Offline — rejection of ${rec.item} (${rec.from_facility} → ${rec.to_facility}) has been queued and will complete once you're back online.`,
          false
        );
      } else {
        push(`Reject failed: ${err.message}`, false);
      }
    }
  }

  return (
    <>
      <ToastStack toasts={toasts} />
      <NavHeader
        session={session}
        onLogout={session.logout}
        needsReviewCount={needsReview.length}
        escalatedCount={escalatedCount}
        queuedCount={queuedCount}
      />
      {!canDecide && (
        <div className="readonly-banner">
          Auditor role — read-only. You can see everything below, but Approve/Reject is disabled.
        </div>
      )}
      <Hero
        facilities={facilities}
        edges={edges}
        onSelectFacility={setSelectedId}
        selectedId={selectedId}
        onSimulate={handleSimulate}
        simulating={simulating}
        pendingCount={pendingCount}
        sceneRef={sceneRef}
      />
      <ProblemStats />
      <Stepper />
      <DashboardSection
        recommendations={recommendations}
        onApprove={handleApprove}
        onReject={handleReject}
        canDecide={canDecide}
        selectedFacility={selectedFacility}
        connectionCount={connectionCount}
        needsReview={needsReview}
        dispatches={dispatches}
        onSimulate={handleSimulate}
        simulating={simulating}
      />
      <StackStrip />
      <Footer />
    </>
  );
}
