import PublicNetworkScene from "./PublicNetworkScene.jsx";
import ProblemStats from "./ProblemStats.jsx";
import Stepper from "./Stepper.jsx";
import StackStrip from "./StackStrip.jsx";
import Footer from "./Footer.jsx";

// Shown to anonymous visitors instead of going straight to LoginScreen
// (App.jsx). Previously an anonymous visitor saw only a bare email/password
// form with zero context — reasonable for a returning district approver who
// already knows what Setu is, useless for anyone else landing on the URL
// cold. Reuses the exact same nav/hero/section class names the authenticated
// dashboard uses (see Hero.jsx, NavHeader.jsx, styles.css) so this reads as
// the front door of the same product, not a bolted-on marketing microsite —
// only the 3D scene (PublicNetworkScene, illustrative data, no auth needed)
// and the "who it's for" section below are new.
export default function LandingPage({ onEnter }) {
  return (
    <>
      <header className="nav">
        <div className="wrap nav-row">
          <div className="wordmark">
            Setu<span className="dot">.</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <div className="track-chip">
              <span className="pulse"></span> Track 3 · Smart Health · Live system
            </div>
            <button className="btn btn-primary" onClick={onEnter}>
              Sign in
            </button>
          </div>
        </div>
      </header>

      <section className="hero">
        <PublicNetworkScene />
        <div className="hero-veil"></div>
        <div className="hero-content">
          <div className="wrap">
            <span className="hero-file-ref">File No. SETU/DHRN/2026 — Public Register</span>
            <span className="hero-eyebrow">District Health Resource Network</span>
            <h1>
              The next stock-out is <em>predictable</em>.
              <br />
              The fix should be too.
            </h1>
            <p className="lede">
              Setu turns the WhatsApp updates health workers already send into a live district map —
              forecasting shortages before they happen, and recommending exactly which facility should send
              what to whom. A district approver reviews every transfer before anything moves.
            </p>
            <div className="hero-cta">
              <button className="btn btn-primary" onClick={onEnter}>
                Sign in to explore the live network
              </button>
              <a href="#how" className="btn btn-ghost">
                See how it works ↓
              </a>
            </div>
          </div>
        </div>
      </section>

      <ProblemStats />
      <Stepper />

      <section id="who">
        <div className="wrap">
          <div className="section-head">
            <span className="eyebrow-tag">Who it's for</span>
            <h2>Three roles, one shared network.</h2>
            <p>
              Nobody in Setu can act alone — every role sees exactly as much as their job needs, and every
              transfer still needs a human to say yes.
            </p>
          </div>
          <div className="who-grid">
            <div className="who-card">
              <span className="who-role">District Approver</span>
              <p>
                Reviews every AI-recommended transfer for their own district and approves or rejects it.
                Nothing moves stock without this signature.
              </p>
            </div>
            <div className="who-card">
              <span className="who-role">Facility Reporter</span>
              <p>
                Reports stock over WhatsApp in plain language — Telugu, Hindi, or English. No app to
                install, no training needed, no login required to send an update.
              </p>
            </div>
            <div className="who-card">
              <span className="who-role">Auditor</span>
              <p>
                Read-only oversight across every district in the network — sees the full picture, without
                the power to move anything.
              </p>
            </div>
          </div>
        </div>
      </section>

      <StackStrip />

      <section id="enter">
        <div className="wrap landing-final-cta">
          <span className="eyebrow-tag">Ready when you are</span>
          <h2>See it live — sign in with a role account.</h2>
          <p>
            Setu is a real, deployed system running against a live database, not a mockup — every card
            you'll see came from an actual forecast and an actual optimizer.
          </p>
          <button className="btn btn-primary" onClick={onEnter}>
            Sign in
          </button>
        </div>
      </section>

      <Footer />
    </>
  );
}
