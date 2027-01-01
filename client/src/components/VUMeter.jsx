import { useEffect, useRef } from "react";

const SEGMENTS = 24;
const FRAME_MS = 50;
const colorOf = (i) => (i >= 21 ? "#ef4444" : i >= 17 ? "#f59e0b" : "#22c55e");

// VUMeter — 24-segment LED level display, -60 to 0 dBFS.
// Paints straight to the DOM: levels change 20 times a second, and sending
// them through React state would re-render the whole radio each time.
export function VUMeter({ getAnalyser, active }) {
  const barsRef = useRef(null);
  const textRef = useRef(null);

  useEffect(() => {
    const bars = [...barsRef.current.children];
    let lit = 0;
    const paint = (db) => {
      const next = Math.round(((Math.max(-60, Math.min(0, db)) + 60) / 60) * SEGMENTS);
      for (let i = Math.min(lit, next); i < Math.max(lit, next); i++) bars[i].style.opacity = i < next ? 1 : 0.16;
      lit = next;
      textRef.current.textContent = db > -100 ? `${Math.round(db)} dBFS` : "-- dBFS";
    };
    paint(-120);
    if (!active) return undefined;
    const buf = new Float32Array(1024);
    const timer = setInterval(() => {
      const analyser = getAnalyser();
      if (!analyser || document.hidden) return;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      paint(sum ? 10 * Math.log10(sum / buf.length) : -120);
    }, FRAME_MS);
    return () => { clearInterval(timer); paint(-120); };
  }, [getAnalyser, active]);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <div ref={barsRef} aria-hidden="true" style={{ display: "flex", gap: 2, flex: 1, height: 16 }}>
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <div key={i} style={{ flex: 1, background: colorOf(i), borderRadius: 1, opacity: 0.16 }} />
        ))}
      </div>
      <span ref={textRef} className="hint" style={{ width: 66, textAlign: "right" }}>-- dBFS</span>
    </div>
  );
}
