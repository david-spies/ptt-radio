import { useEffect, useRef, useCallback } from "react";

/**
 * useKeyBind — attach keydown/keyup handlers to a single key code.
 *
 * @param {string}   code     - KeyboardEvent.code value, e.g. "Space", "KeyV"
 * @param {Function} onDown   - called on first keydown (not on repeat)
 * @param {Function} onUp     - called on keyup
 * @param {boolean}  enabled  - when false the listeners are a no-op
 * @param {Function} onBlur   - called when the window loses focus (default: onUp)
 */
export function useKeyBind(code, onDown, onUp, enabled = true, onBlur = onUp) {
  // Keep stable refs so the effect doesn't re-run when callbacks change identity
  const downRef = useRef(onDown);
  const upRef   = useRef(onUp);
  const blurRef = useRef(onBlur);
  useEffect(() => {
    downRef.current = onDown;
    upRef.current   = onUp;
    blurRef.current = onBlur;
  });

  useEffect(() => {
    if (!code || !enabled) return;

    const handleDown = (e) => {
      // Ignore repeat events and ignore when user is typing in an input/textarea
      if (e.repeat) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
      if (e.code === code) {
        e.preventDefault();
        downRef.current(e);
      }
    };

    const handleUp = (e) => {
      if (e.code !== code) return;
      // Firefox clicks the focused button on keyup, so Space would also press it
      if (!["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) e.preventDefault();
      upRef.current(e);
    };

    // The keyup goes elsewhere if focus leaves mid-press: never leave the mic open
    const handleBlur = () => blurRef.current?.();

    window.addEventListener("keydown", handleDown);
    window.addEventListener("keyup",   handleUp);
    window.addEventListener("blur",    handleBlur);

    return () => {
      window.removeEventListener("keydown", handleDown);
      window.removeEventListener("keyup",   handleUp);
      window.removeEventListener("blur",    handleBlur);
      blurRef.current?.(); // e.g. CFG opened mid-press: the keyup will never reach us
    };
  }, [code, enabled]);
}

/**
 * useKeyCapture — one-shot key capture for rebinding.
 * Returns { start }. Escape cancels: onCapture then receives null.
 *
 * @param {Function} onCapture  - called with the new KeyboardEvent.code
 */
export function useKeyCapture(onCapture) {
  const capturing = useRef(false);
  const captureRef = useRef(onCapture);
  useEffect(() => { captureRef.current = onCapture; });

  const start = useCallback(() => {
    if (capturing.current) return;
    capturing.current = true;

    const handler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      capturing.current = false;
      window.removeEventListener("keydown", handler, { capture: true });
      captureRef.current(e.code === "Escape" ? null : e.code);
    };

    window.addEventListener("keydown", handler, { capture: true });
  }, []);

  return { start };
}
