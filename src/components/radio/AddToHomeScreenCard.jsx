import { useState } from "react";
import { Smartphone, ChevronDown, Copy, Check } from "lucide-react";

const RADIO_URL = "/RadioButton";

function isOnHomeScreen() {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function isIOS() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/**
 * How to put this radio-only screen on the phone's home screen. A browser can
 * only create the icon from its own menu, so this spells out the steps for the
 * device the member is holding and offers the link to paste elsewhere.
 */
export default function AddToHomeScreenCard() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isOnHomeScreen()) return null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + RADIO_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {
      /* clipboard blocked — the steps below still work */
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-[rgba(212,168,67,0.3)] bg-[#141f3d] p-2.5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#d4a843]">
          <Smartphone className="h-3.5 w-3.5" />
          Add radio icon to home screen
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="mt-2 space-y-2 text-[11px] leading-relaxed text-slate-300">
          {isIOS() ? (
            <p>
              Tap <span className="font-semibold text-white">Share</span> at the bottom of Safari, then{" "}
              <span className="font-semibold text-white">Add to Home Screen</span>. The new icon opens
              straight to this radio.
            </p>
          ) : (
            <p>
              Open the browser menu and tap{" "}
              <span className="font-semibold text-white">Add to Home screen</span>. The new icon opens
              straight to this radio.
            </p>
          )}
          <button
            type="button"
            onClick={copyLink}
            className="flex items-center gap-1.5 rounded-lg border border-[rgba(212,168,67,0.35)] px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#d4a843] active:scale-95"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "Link copied" : "Copy radio link"}
          </button>
        </div>
      )}
    </div>
  );
}