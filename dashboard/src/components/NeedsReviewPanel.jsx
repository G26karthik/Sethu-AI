export default function NeedsReviewPanel({ reports }) {
  if (!reports.length) return null;
  return (
    <div className="panel" id="needs-review" style={{ marginTop: 20 }}>
      <div className="panel-title">
        Needs manual review <span className="count">{reports.length}</span>
      </div>
      {reports.map((r) => (
        <div className="review-row" key={r.id}>
          <span className="rr-text">"{r.source_text}"</span>
          <span className="rr-conf">{Math.round((r.confidence || 0) * 100)}% conf.</span>
        </div>
      ))}
    </div>
  );
}
