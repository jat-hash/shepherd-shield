import { useNavigate } from "react-router-dom";
import { Radio, ChevronRight } from "lucide-react";

/**
 * Short instructions for putting the radio on the phone's home screen: the
 * radio-only screen opens straight to the talk button, so members can add it
 * as its own icon instead of opening the whole app.
 */
export default function HomeScreenRadioCard() {
  const navigate = useNavigate();

  return (
    <div className="rounded-xl border border-[rgba(212,168,67,0.25)] bg-[#1a2744] p-3">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[rgba(212,168,67,0.3)] bg-[#0a1128] text-[#d4a843]">
          <Radio className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white">Radio icon for your home screen</p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-300">iPhone:</span> open the radio below, tap Share, then “Add to Home Screen”.
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-300">Android:</span> long-press the Shepherd Shield icon and drag “Radio” to your home screen.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => navigate("/RadioButton")}
        className="mt-3 flex w-full items-center justify-between rounded-lg bg-[#d4a843] px-3 py-2 text-xs font-bold text-[#0a1128] active:scale-[0.99]"
      >
        Open the button to add it
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}