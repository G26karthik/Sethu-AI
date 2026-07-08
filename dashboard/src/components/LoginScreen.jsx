import { useState } from "react";

// Block A — RBAC. Replaces the previous "no login, public read-only
// dashboard" design (docs/DECISIONS.md, old section 6) now that
// firestore.rules scopes reads by role. There is deliberately no
// self-service "sign up" here — accounts are provisioned with
// scripts/create_user.mjs (see that file's header comment for why an
// in-app admin flow is out of scope for Block A).
export default function LoginScreen({ onLogin, onBack }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(email, password);
    } catch (err) {
      setError(err.message || "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="wordmark">
          Setu<span className="dot">.</span>
        </div>
        <p className="login-sub">
          District Health Resource Network — sign in with your facility, district-approver, or auditor account.
        </p>
        <label className="login-label">
          Email
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="login-label">
          Password
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <div className="login-error">{error}</div>}
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {submitting ? "Signing in\u2026" : "Sign in"}
        </button>
        <p className="login-hint">
          No account yet? Ask whoever holds the deployment's service account to run{" "}
          <code>scripts/create_user.mjs</code> — see <code>docs/SETUP.md</code>.
        </p>
        {onBack && (
          <button type="button" className="login-back" onClick={onBack}>
            ← Back
          </button>
        )}
      </form>
    </div>
  );
}
