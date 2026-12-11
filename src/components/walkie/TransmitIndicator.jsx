import React from 'react';

// A small glowing light that marks the member whose microphone is open right
// now, so the active talker is obvious at a glance on the channel list.
export default function TransmitIndicator({ className = '' }) {
  return (
    <span
      className={`relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center ${className}`}
      aria-label="Transmitting"
    >
      <span className="absolute inline-flex h-3.5 w-3.5 animate-ping rounded-full bg-emerald-400 opacity-60" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_8px_2px_rgba(52,211,153,0.95)]" />
    </span>
  );
}