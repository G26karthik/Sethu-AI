import NetworkScene from "./NetworkScene.jsx";
import LiveTicker from "./LiveTicker.jsx";

export default function Hero({ facilities, edges, onSelectFacility, selectedId, onSimulate, simulating, pendingCount, sceneRef }) {
  return (
    <section className="hero">
      <NetworkScene ref={sceneRef} facilities={facilities} edges={edges} onSelectFacility={onSelectFacility} selectedId={selectedId} />
      <div className="hero-veil"></div>
      <div className="hero-content">
        <div className="wrap">
          <span className="hero-file-ref">File No. SETU/DHRN/2026 — Live Register</span>
          <span className="hero-eyebrow">District Health Resource Network</span>
          <h1>
            The next stock-out is <em>predictable</em>.
            <br />
            The fix should be too.
          </h1>
          <p className="lede">
            Setu turns the WhatsApp updates health workers already send into a live district map — forecasting
            shortages before they happen, and recommending exactly which facility should send what to whom.
          </p>
          <div className="hero-cta">
            <button className="btn btn-primary" onClick={onSimulate} disabled={simulating}>
              {simulating ? "Sending report\u2026" : "Simulate a new report"}
            </button>
            <a href="#how" className="btn btn-ghost">
              See how it works ↓
            </a>
          </div>
        </div>
      </div>
      <LiveTicker facilities={facilities} pendingCount={pendingCount} />
    </section>
  );
}
