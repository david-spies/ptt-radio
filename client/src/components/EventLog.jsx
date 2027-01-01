// EventLog — scrollable activity log, newest first
export function EventLog({ entries }) {
  return (
    <div
      role="log"
      aria-label="Activity"
      tabIndex={0}
      className="hint panel"
      style={{ maxHeight: 96, overflowY: "auto", lineHeight: 1.65 }}
    >
      {entries.length === 0 ? "Ready." : entries.map((entry, i) => (
        <div key={entry.id} style={{ color: i === 0 ? "#4ade80" : undefined }}>
          {entry.time} {entry.text}
        </div>
      ))}
    </div>
  );
}
