import React, { useState } from 'react';
import { Mic, MicOff, UserX, Users } from 'lucide-react';
import TransmitIndicator from '@/components/walkie/TransmitIndicator';

export default function TalkerPanel({
  participants,
  activeSpeakerIds,
  talkerIds = [],
  selfSpeaking = false,
  nearbyCount,
  selfName,
  connected,
  canControlMics = false,
  onToggleMic,
  onKick,
}) {
  // Members whose microphone a leader has closed from this phone.
  const [mutedIds, setMutedIds] = useState([]);
  // A removal is confirmed by a second tap, so nobody is kicked by accident.
  const [confirmKickId, setConfirmKickId] = useState(null);

  // The open microphone is the exact push-to-talk state, so a headset button
  // press lights the person up immediately; voice detection is the backup.
  const isTalking = (participant) =>
    talkerIds.includes(participant.id) ||
    participant.speaking ||
    activeSpeakerIds.includes(participant.id);

  const toggleMic = (email) => {
    const key = String(email || '').split('#')[0].toLowerCase();
    if (!key) return;
    const muted = !mutedIds.includes(key);
    setMutedIds((prev) => (muted ? [...prev, key] : prev.filter((entry) => entry !== key)));
    onToggleMic?.(key, muted);
  };

  // First tap arms the removal, the second one takes the member off the channel.
  const kick = (participant) => {
    const key = String(participant?.id || '').split('#')[0].toLowerCase();
    if (!key) return;
    if (confirmKickId !== key) {
      setConfirmKickId(key);
      setTimeout(() => setConfirmKickId((current) => (current === key ? null : current)), 4000);
      return;
    }
    setConfirmKickId(null);
    onKick?.(key);
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
          <Users className="h-3.5 w-3.5" /> {connected ? `On channel (${participants.length + 1})` : 'Not on channel'}
        </p>
        {nearbyCount > 0 && (
          <span className="text-[10px] font-semibold text-[#d4a843]">{nearbyCount} nearby</span>
        )}
      </div>

      <div className="space-y-1.5">
        <div
          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 transition-colors ${
            selfSpeaking ? 'bg-emerald-500/15 ring-1 ring-emerald-400/40' : 'bg-[#0a1128]/60'
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {selfSpeaking && <TransmitIndicator />}
            <span
              className={`truncate text-xs ${
                selfSpeaking
                  ? 'font-semibold text-emerald-200'
                  : connected
                  ? 'text-slate-300'
                  : 'text-slate-500'
              }`}
            >
              {selfName || 'You'}
            </span>
          </span>
          {selfSpeaking ? (
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              <Mic className="h-3.5 w-3.5 animate-pulse" /> Talking
            </span>
          ) : (
            <span className="text-[10px] uppercase tracking-wider text-slate-500">
              {connected ? 'You' : 'Not joined'}
            </span>
          )}
        </div>

        {participants.length === 0 && (
          <p className="px-1 py-1 text-[11px] text-slate-500">
            {connected
              ? 'Waiting for teammates to open the Radio tab and join this channel.'
              : 'You are not connected, so nobody else can appear here yet.'}
          </p>
        )}

        {participants.map((participant) => {
          const speaking = isTalking(participant);
          const muted = mutedIds.includes(String(participant.id).toLowerCase());
          return (
            <div
              key={participant.id}
              className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${
                speaking ? 'bg-emerald-500/15 ring-1 ring-emerald-400/40' : 'bg-[#0a1128]/60'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {speaking && <TransmitIndicator />}
                <span
                  className={`truncate text-xs ${
                    speaking ? 'font-semibold text-emerald-200' : 'text-slate-300'
                  }`}
                >
                  {participant.name}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {speaking && <Mic className="h-3.5 w-3.5 animate-pulse text-emerald-300" />}
                {canControlMics && (
                  <button
                    type="button"
                    onClick={() => toggleMic(participant.id)}
                    className={`rounded-full border p-1 transition-colors ${
                      muted
                        ? 'border-red-400/60 bg-red-500/20 text-red-300'
                        : 'border-white/15 bg-white/5 text-slate-400 hover:border-[#d4a843] hover:text-[#d4a843]'
                    }`}
                    title={muted ? `Turn ${participant.name}'s mic back on` : `Mute ${participant.name}'s mic`}
                    aria-label={muted ? 'Turn mic back on' : 'Mute mic'}
                  >
                    {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  </button>
                )}
                {canControlMics && (
                  confirmKickId === String(participant.id).toLowerCase() ? (
                    <button
                      type="button"
                      onClick={() => kick(participant)}
                      className="rounded-full border border-red-400/60 bg-red-500/25 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-red-200"
                      aria-label={`Confirm removing ${participant.name}`}
                    >
                      Kick
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => kick(participant)}
                      className="rounded-full border border-white/15 bg-white/5 p-1 text-slate-400 transition-colors hover:border-red-400 hover:text-red-300"
                      title={`Remove ${participant.name} from this channel`}
                      aria-label="Remove from channel"
                    >
                      <UserX className="h-3.5 w-3.5" />
                    </button>
                  )
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}