export default function ProblemStats() {
  return (
    <section id="problem">
      <div className="wrap">
        <div className="section-head">
          <span className="eyebrow-tag">The gap</span>
          <h2>1.6 lakh facilities. Zero shared visibility.</h2>
          <p>
            Diagnostic AI already tells a patient what's wrong. Nothing looks across a district and tells a health
            centre it's about to run out — while the PHC twelve kilometres away has surplus of the exact same item.
          </p>
        </div>
        <div className="stat-grid">
          <div className="stat-card">
            <span className="stat-tag">PHC-NET / scale</span>
            <div className="stat-num">
              1,60,000
              <small>Primary Health Centres nationwide, each tracking stock, footfall, beds and doctor attendance largely by hand.</small>
            </div>
          </div>
          <div className="stat-card">
            <span className="stat-tag">PHC-NET / gap</span>
            <div className="stat-num">
              0<small>Deployed India systems found that coordinate resources across a facility network in real time.</small>
            </div>
          </div>
          <div className="stat-card">
            <span className="stat-tag">PHC-NET / cost</span>
            <div className="stat-num">
              Days<small>Typical time between a shortage occurring and a manual escalation resolving it. Setu's target: hours.</small>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
