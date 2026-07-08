import { statusOf } from "../lib/colors.js";

export default function LiveTicker({ facilities, pendingCount }) {
  const counts = { critical: 0, low: 0, healthy: 0 };
  for (const f of facilities) {
    const s = statusOf(f.stock_index);
    if (counts[s] !== undefined) counts[s] += 1;
  }
  return (
    <div className="wrap live-ticker">
      <span className="lt-crit">
        Critical <b>{counts.critical}</b>
      </span>
      <span className="lt-low">
        Low stock <b>{counts.low}</b>
      </span>
      <span className="lt-ok">
        Healthy <b>{counts.healthy}</b>
      </span>
      <span>
        Pending approvals <b>{pendingCount}</b>
      </span>
    </div>
  );
}
