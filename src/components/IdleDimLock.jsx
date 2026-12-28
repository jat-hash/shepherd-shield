import { useEffect, useRef, useState } from "react";
import { Sun } from "lucide-react";
import { useRadioSession } from "@/context/RadioSessionContext";

// After this long with no touch or key press the screen dims and stops taking
// stray taps. The screen itself stays on (WakeLock), only the touch layer locks.
const IDLE_MS = 60 * 1000;

export default function IdleDimLock() {
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);
  const timerRef = useRef(null);
  const armRef = useRef(() => {});
  const { radioReady } = useRadioSession();
  const radioRunningRef = useRef(false);
  radioRunningRef.current = !!radioReady;

  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  // While the radio is live the screen stays awake: no dim, and if it was
  // already dimmed when the radio came up, wake it straight away.
  useEffect(() => {
    if (radioReady) {
      clearTimeout(timerRef.current);
      setLocked(false);
      lockedRef.current = false;
    } else {
      armRef.current();
    }
  }, [radioReady]);

  useEffect(() => {
    const arm = () => {
      clearTimeout(timerRef.current);
      if (radioRunningRef.current) return;
      timerRef.current = setTimeout(() => {
        if (document.visibilityState === "visible" && !radioRunningRef.current) {
          setLocked(true);
        }
      }, IDLE_MS);
    };
    armRef.current = arm;

    // Any real interaction pushes the dim back out while the app is awake.
    const onActivity = () => {
      if (lockedRef.current) return;
      arm();
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible" && !lockedRef.current) arm();
    };

    const events = ["touchstart", "pointerdown", "keydown", "wheel", "scroll"];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", onVisibility);
    arm();

    return () => {
      clearTimeout(timerRef.current);
      events.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }));
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const wake = () => {
    setLocked(false);
    lockedRef.current = false;
    armRef.current();
  };

  if (!locked) return null;

  return (
    <div
      className="fixed inset-0 z-[9997] flex flex-col items-center justify-center gap-4 bg-black/85 backdrop-blur-sm select-none"
      // Swallow every touch and click so stray taps cannot reach the app.
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <p className="text-xs font-medium uppercase tracking-widest text-slate-500">
        Screen dimmed
      </p>
      <button
        type="button"
        onClick={wake}
        className="flex min-h-[64px] items-center gap-3 rounded-full border border-[#d4a843]/60 bg-[#141f3d] px-8 text-base font-bold uppercase tracking-widest text-[#d4a843] shadow-lg transition-colors hover:bg-[#1a2744] active:scale-95"
      >
        <Sun className="h-5 w-5" />
        Wake
      </button>
    </div>
  );
}