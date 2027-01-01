import { useCallback, useEffect, useRef, useState } from "react";

/**
 * useDesktop — the extras available when the page runs inside the desktop app:
 * a talk key that works in any window, and the tray status. In a browser,
 * `window.pttDesktop` does not exist and this does nothing.
 */
export function useDesktop({ code, onDown, onUp, enabled, status, text }) {
  const bridge = window.pttDesktop;
  const held = useRef(false);
  const latest = useRef({});
  const [problem, setProblem] = useState(null); // why the key can't work, or null

  useEffect(() => { latest.current = { onDown, onUp, enabled }; });

  useEffect(() => {
    if (!bridge) return undefined;
    let current = true;
    bridge.setHotkey(code).then((reason) => { if (current) setProblem(reason); });
    return () => { current = false; };
  }, [bridge, code]);

  useEffect(() => bridge?.onHotkey((pressed) => {
    if (pressed && latest.current.enabled) {
      held.current = true;
      latest.current.onDown();
    } else if (!pressed && held.current) {
      held.current = false;
      latest.current.onUp();
    }
  }), [bridge]);

  useEffect(() => { bridge?.setStatus(status, text); }, [bridge, status, text]);

  return { present: !!bridge, active: !!bridge && !!code && !problem, problem, isHeld: useCallback(() => held.current, []) };
}
