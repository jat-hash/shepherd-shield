import React, { useEffect, useState } from 'react';
import { Mic } from 'lucide-react';

// A direct link carries one voice at a time, so the panel says plainly who is
// speaking right now: this phone while the talk button is held, and the linked
// phone whenever sound is arriving from it.
export default function ActiveTalkers({ selfTalking = false, remoteStream = null }) {
  const [remoteTalking, setRemoteTalking] = useState(false);

  useEffect(() => {
    if (!remoteStream) {
      setRemoteTalking(false);
      return undefined;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return undefined;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(remoteStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let frame = 0;
    let lastLoud = 0;

    const tick = () => {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) sum += data[i];
      const now = Date.now();
      if (sum / data.length > 8) lastLoud = now;
      const talking = now - lastLoud < 700;
      setRemoteTalking((prev) => (prev === talking ? prev : talking));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      try {
        source.disconnect();
      } catch (_) {
        /* already gone */
      }
      ctx.close?.().catch?.(() => {});
    };
  }, [remoteStream]);

  const rows = [
    { key: 'self', name: 'You', talking: selfTalking },
    { key: 'remote', name: 'Linked phone', talking: remoteTalking },
  ];

  return (
    <div className="space-y-1.5 mb-5">
      {rows.map((row) => (
        <div
          key={row.key}
          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 transition-colors ${
            row.talking ? 'bg-emerald-500/15 ring-1 ring-emerald-400/40' : 'bg-[#0a1128]/60'
          }`}
        >
          <span
            className={`text-xs ${
              row.talking ? 'font-semibold text-emerald-200' : 'text-slate-300'
            }`}
          >
            {row.name}
          </span>
          {row.talking ? (
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              <Mic className="h-3.5 w-3.5 animate-pulse" /> Talking
            </span>
          ) : (
            <span className="text-[10px] uppercase tracking-wider text-slate-500">Listening</span>
          )}
        </div>
      ))}
    </div>
  );
}