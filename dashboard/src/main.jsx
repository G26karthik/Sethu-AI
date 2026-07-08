import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Block E.2 (docs/DECISIONS.md section 12.4) — registers the minimal
// hand-rolled service worker at dashboard/public/sw.js. Registered after
// `load` (not immediately) so it never competes with the initial render for
// the main thread/network during first paint — standard practice, and this
// app has no urgent need for the SW to be active before first paint since
// the offline action queue itself lives in IndexedDB, independent of the SW
// (see dashboard/src/lib/offlineQueue.js).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.error("Service worker registration failed", err);
    });
  });
}
