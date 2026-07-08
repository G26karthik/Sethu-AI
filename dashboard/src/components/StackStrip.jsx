export default function StackStrip() {
  const items = [
    ["intake", "Twilio WhatsApp Sandbox"],
    ["extraction", "Gemini 2.5 Flash"],
    ["forecast", "Regression time-series (open-source, in-house)"],
    ["allocation", "PuLP transportation LP solver"],
    ["database", "Firestore (Firebase Spark)"],
    ["compute", "Vercel Functions (Node + Python)"],
    ["visualization", "Three.js"],
  ];
  return (
    <section id="stack">
      <div className="wrap">
        <div className="section-head">
          <span className="eyebrow-tag">Built on</span>
          <h2>Zero-budget, card-free, Google Cloud–compliant.</h2>
        </div>
        <div className="stack-strip">
          {items.map(([k, v]) => (
            <div className="stack-badge" key={k}>
              <span className="k">{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
