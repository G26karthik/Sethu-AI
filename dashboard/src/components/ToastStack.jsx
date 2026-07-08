export default function ToastStack({ toasts }) {
  return (
    <div id="toast-stack">
      {toasts.map((t) => (
        <div className={`toast${t.leaving ? " leave" : ""}`} key={t.id}>
          <span className="wa-dot" style={{ background: t.positive ? "#4F9D69" : "#5A6478" }}></span>
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
