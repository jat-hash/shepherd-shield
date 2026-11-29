import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Mic } from 'lucide-react';
import { useRadioSession } from '@/context/RadioSessionContext';
import { TALK_STATUS } from '@/hooks/useTalkSession';

// Pages that already carry the radio in full.
const FULL_RADIO_PAGES = ['/', '/Dashboard', '/WalkieTalkie', '/Radio', '/DirectLink'];

/**
 * A slim radio strip that stays on every other page, so the channel keeps
 * running while the team works elsewhere in the app: the live status is always
 * in sight, and holding the mic talks without opening the radio screen.
 */
export default function RadioMiniBar() {
  const { channelId, activeChannel, checkInRequired, session } = useRadioSession();
  const location = useLocation();
  const navigate = useNavigate();
  const talkingRef = useRef(false);

  const ready =
    !checkInRequired &&
    !!channelId &&
    (session.status === TALK_STATUS.ONLINE || session.status === TALK_STATUS.OFFLINE);

  // The microphone stays ready on every page, so a press anywhere talks.
  const warmMicrophone = session.warmMicrophone;
  useEffect(() => {
    if (ready && warmMicrophone) warmMicrophone();
  }, [ready, warmMicrophone]);

  if (!ready || FULL_RADIO_PAGES.includes(location.pathname)) return null;

  const start = (event) => {
    event.preventDefault();
    talkingRef.current = true;
    session.startTransmitting();
  };

  const stop = () => {
    if (!talkingRef.current) return;
    talkingRef.current = false;
    session.stopTransmitting();
  };

  return (
    <div className="fixed bottom-[calc(3.9rem+env(safe-area-inset-bottom))] left-3 right-3 z-[41] lg:bottom-4 lg:left-60 lg:right-4">
      <div className="flex items-center gap-2 rounded-full border border-[rgba(212,168,67,0.3)] bg-[#141f3d]/95 px-3 py-1.5 shadow-2xl backdrop-blur">
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${
            session.transmitting ? 'animate-pulse bg-red-500' : 'bg-emerald-400'
          }`}
        />
        <button
          type="button"
          onClick={() => navigate('/WalkieTalkie')}
          className="min-w-0 flex-1 text-left"
        >
          <p className="truncate text-[11px] font-bold text-white">
            {activeChannel?.name || 'Team Radio'}
          </p>
          <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
            {session.transmitting ? 'Transmitting' : 'Radio live'}
          </p>
        </button>
        <button
          type="button"
          onPointerDown={start}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          onContextMenu={(event) => event.preventDefault()}
          aria-label="Hold to talk"
          className={`flex h-10 w-10 shrink-0 touch-none select-none items-center justify-center rounded-full transition-all ${
            session.transmitting
              ? 'scale-95 bg-red-600 text-white'
              : 'bg-[#d4a843] text-[#0a1128]'
          }`}
        >
          <Mic className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}