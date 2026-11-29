/**
 * MinimizedAppBar
 *
 * When minimized:
 * - App content is hidden but stays mounted (state/subscriptions alive)
 * - The radio shrinks to a small floating talk button that stays on the screen:
 *   hold it to talk, tap it to open the radio again
 * - A persistent browser notification is shown so the user can tap it from the
 *   notification shade while using other apps to jump back
 */
import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Shield, AlertTriangle, Minimize2, Mic, Radio } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { useRadioSession } from "@/context/RadioSessionContext";
import { TALK_STATUS } from "@/hooks/useTalkSession";

// Show a persistent notification the user can tap from outside the browser
function showPersistentNotification(activeAlert, unreadCount, channelName, transmitting) {
  if (!("serviceWorker" in navigator) || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  navigator.serviceWorker.ready.then(reg => {
    const title = activeAlert
      ? `🚨 ${activeAlert.alert_type} — Shepherd Shield`
      : channelName
        ? `Radio · ${channelName}`
        : "Shepherd Shield — Running";
    const body = activeAlert
      ? activeAlert.message
      : transmitting
        ? "You are live on the radio — tap to open"
        : unreadCount > 0
          ? `${unreadCount} unread notification${unreadCount > 1 ? "s" : ""} — Tap to open the radio`
          : "Radio is on in the background — tap to open";

    reg.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: "shepherd-minimized",       // tag ensures only ONE persistent notification
      renotify: false,
      silent: true,                    // no sound/vibration for the persistent one
      requireInteraction: true,        // stays until user taps or app is restored
      data: { url: "/Radio" },
    });
  }).catch(() => {});
}

function clearPersistentNotification() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready.then(reg => {
    reg.getNotifications({ tag: "shepherd-minimized" })
      .then(notifs => notifs.forEach(n => n.close()))
      .catch(() => {});
  }).catch(() => {});
}

// How long the button has to be held before it starts transmitting instead of
// opening the app.
const HOLD_MS = 180;

export default function MinimizedAppBar({ children }) {
  const [minimized, setMinimized] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeAlert, setActiveAlert] = useState(null);
  const navigate = useNavigate();
  const { channelId, activeChannel, checkInRequired, session } = useRadioSession();
  const holdTimerRef = useRef(null);
  const talkingRef = useRef(false);

  const ready =
    !checkInRequired &&
    !!channelId &&
    (session.status === TALK_STATUS.ONLINE || session.status === TALK_STATUS.OFFLINE);

  // Unread notifications
  useEffect(() => {
    const unsub = base44.entities.Notification.subscribe((event) => {
      if (event.type === "create" && !event.data?.read) setUnreadCount(c => c + 1);
    });
    return () => unsub();
  }, []);

  // Emergency alerts
  useEffect(() => {
    base44.entities.EmergencyAlert.filter({ is_active: true })
      .then(alerts => setActiveAlert(alerts[0] || null))
      .catch(() => {});

    const unsub = base44.entities.EmergencyAlert.subscribe((event) => {
      if (event.type === "create" && event.data?.is_active) {
        setActiveAlert(event.data);
        setMinimized(false); // always pop up for emergencies
      } else if (event.type === "update" || event.type === "delete") {
        base44.entities.EmergencyAlert.filter({ is_active: true })
          .then(alerts => setActiveAlert(alerts[0] || null))
          .catch(() => {});
      }
    });
    return () => unsub();
  }, []);

  // When minimized, show persistent notification; update it when alert/unread changes
  useEffect(() => {
    if (minimized) {
      showPersistentNotification(activeAlert, unreadCount, activeChannel?.name, session.transmitting);
    } else {
      clearPersistentNotification();
    }
  }, [minimized, activeAlert, unreadCount, activeChannel?.name, session.transmitting]);

  // Clear persistent notification and any held transmission on unmount
  useEffect(() => () => {
    clearPersistentNotification();
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    if (talkingRef.current) {
      talkingRef.current = false;
      session.stopTransmitting();
    }
  }, []);

  // Like a navigation app: leaving the app keeps the radio running and leaves a
  // notification you can tap to come back, and returning brings the whole app up.
  useEffect(() => {
    if (!channelId) return undefined;
    const onVisibilityChange = () => {
      setMinimized(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [channelId]);

  const handleMinimize = () => setMinimized(true);

  const restore = (toRadio) => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (talkingRef.current) {
      talkingRef.current = false;
      session.stopTransmitting();
    }
    setMinimized(false);
    setUnreadCount(0);
    if (toRadio) navigate("/Radio");
  };

  // Hold the small radio button to talk; a quick tap opens the radio.
  const pressDown = (event) => {
    event.preventDefault();
    if (!ready) return;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      talkingRef.current = true;
      session.startTransmitting();
    }, HOLD_MS);
  };

  const pressUp = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      restore(true);
      return;
    }
    if (talkingRef.current) {
      talkingRef.current = false;
      session.stopTransmitting();
    }
  };

  return (
    <>
      {/* Full app — hidden but alive when minimized */}
      <div style={{ display: minimized ? "none" : "contents" }}>
        {children}
      </div>

      {/* Minimize button — top right, only when not minimized */}
      {!minimized && (
        <button
          onClick={handleMinimize}
          title="Minimize — the radio stays as a small button on screen"
          className="fixed top-3 right-[120px] z-[10002] flex items-center gap-1 bg-[#1a2744]/80 border border-[rgba(212,168,67,0.2)] text-slate-400 text-[11px] px-2.5 py-1 rounded-full hover:text-[#d4a843] hover:border-[rgba(212,168,67,0.5)] transition-all active:scale-95 backdrop-blur-sm"
        >
          <Minimize2 className="w-3 h-3" />
          <span>Minimize</span>
        </button>
      )}

      {/* Minimized: the radio shrinks to one small button on screen */}
      {minimized && (
        <div
          className="fixed z-[10001] flex flex-col items-center gap-1.5"
          style={{
            right: "calc(1rem + env(safe-area-inset-right))",
            bottom: "calc(1rem + env(safe-area-inset-bottom))",
          }}
        >
          <button
            type="button"
            onPointerDown={pressDown}
            onPointerUp={pressUp}
            onPointerLeave={pressUp}
            onPointerCancel={pressUp}
            onContextMenu={(event) => event.preventDefault()}
            disabled={!ready}
            aria-label="Hold to talk on the team radio"
            className={`relative flex h-20 w-20 touch-none select-none items-center justify-center rounded-full border-2 shadow-2xl transition-all disabled:opacity-50 ${
              session.transmitting
                ? "scale-95 border-red-300 bg-red-600 text-white shadow-[0_0_40px_rgba(220,38,38,0.7)]"
                : activeAlert
                ? "border-red-400 bg-[#141f3d] text-red-300"
                : "border-[#d4a843] bg-[#141f3d] text-[#d4a843]"
            }`}
          >
            {session.transmitting && (
              <span className="absolute inset-0 animate-ping rounded-full border-2 border-red-300" />
            )}
            {session.transmitting ? (
              <Mic className="h-8 w-8" />
            ) : activeAlert ? (
              <AlertTriangle className="h-8 w-8" />
            ) : (
              <Radio className="h-8 w-8" />
            )}
            <span
              className={`absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#0a1128] ${
                ready ? "bg-emerald-400" : "bg-slate-500"
              }`}
            />
            {unreadCount > 0 && (
              <span className="absolute -left-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#d4a843] px-1 text-[10px] font-black text-[#0a1128]">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </button>
          <p className="rounded-full bg-[#0a1128]/85 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-300">
            {session.transmitting
              ? "Live"
              : ready
              ? `Hold to talk · ${activeChannel?.name || "Team Radio"}`
              : "Radio offline"}
          </p>
          <button
            type="button"
            onClick={() => restore(true)}
            className="rounded-full border border-[rgba(212,168,67,0.3)] bg-[#141f3d]/90 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-slate-300 active:scale-95"
          >
            Open app
          </button>
        </div>
      )}
    </>
  );
}