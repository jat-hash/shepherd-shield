import React, { useState } from 'react';
import { toast } from 'sonner';
import { Mic, MicOff, RotateCcw, Users } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { useRadioSession } from '@/context/RadioSessionContext';
import TransmitIndicator from '@/components/walkie/TransmitIndicator';
import MemberAssignmentDialog from '@/components/radio/MemberAssignmentDialog';
import useTodayAssignments, { assignmentLabel } from '@/hooks/useTodayAssignments';
import useMemberRoles, { roleLabel } from '@/hooks/useMemberRoles';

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
  onReset,
}) {
  // Members whose microphone a leader has closed from this phone.
  const [mutedIds, setMutedIds] = useState([]);
  // The member whose assignment details are open.
  const [viewing, setViewing] = useState(null);
  const assignments = useTodayAssignments();
  const roles = useMemberRoles();
  const { activeChannel } = useRadioSession();

  // The open microphone is the exact push-to-talk state, so a headset button
  // press lights the person up immediately; voice detection is the backup.
  const isTalking = (participant) =>
    talkerIds.includes(participant.id) ||
    participant.speaking ||
    activeSpeakerIds.includes(participant.id);

  const assignmentsOf = (email) => assignments[String(email || '').toLowerCase()] || [];

  const toggleMic = (email) => {
    const key = String(email || '').split('#')[0].toLowerCase();
    if (!key) return;
    const muted = !mutedIds.includes(key);
    setMutedIds((prev) => (muted ? [...prev, key] : prev.filter((entry) => entry !== key)));
    onToggleMic?.(key, muted);
  };

  // Resetting a member drops their radio off the channel and it rejoins on its
  // own, so a stuck or hot microphone is cleared without losing them.
  const reset = (participant) => {
    const key = String(participant?.id || '').split('#')[0].toLowerCase();
    if (!key) return;
    onReset?.(key);
    // Tells the member they were reset, and clears a closed app's standby entry.
    base44.functions
      .invoke('removeFromRadioChannel', {
        email: key,
        channel_name: activeChannel?.name || 'the radio channel',
      })
      .catch(() => {});
    toast(`Resetting ${participant.name} — they rejoin in a moment`);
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
          const posted = assignmentLabel(assignmentsOf(participant.id));
          return (
            <div
              key={participant.id}
              className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${
                speaking ? 'bg-emerald-500/15 ring-1 ring-emerald-400/40' : 'bg-[#0a1128]/60'
              }`}
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5">
                  {speaking && <TransmitIndicator />}
                  <span
                    className={`truncate text-xs ${
                      speaking ? 'font-semibold text-emerald-200' : 'text-slate-300'
                    }`}
                  >
                    {participant.name}
                  </span>
                  {roleLabel(roles[String(participant.id).toLowerCase()]) && (
                    <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-1.5 text-[8px] font-bold uppercase tracking-wide text-slate-400">
                      {roleLabel(roles[String(participant.id).toLowerCase()])}
                    </span>
                  )}
                </span>
                {posted && (
                  <button
                    type="button"
                    onClick={() =>
                      setViewing({ name: participant.name, assignments: assignmentsOf(participant.id) })
                    }
                    className="truncate text-left text-[9px] font-medium uppercase tracking-wide text-[#d4a843]/80 underline decoration-dotted underline-offset-2"
                  >
                    {posted}
                  </button>
                )}
              </div>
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
                  <button
                    type="button"
                    onClick={() => reset(participant)}
                    className="rounded-full border border-white/15 bg-white/5 p-1 text-slate-400 transition-colors hover:border-[#d4a843] hover:text-[#d4a843]"
                    title={`Reset ${participant.name}'s radio — they drop off and rejoin`}
                    aria-label="Reset radio"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>

      <MemberAssignmentDialog
        open={!!viewing}
        onOpenChange={(next) => {
          if (!next) setViewing(null);
        }}
        memberName={viewing?.name}
        assignments={viewing?.assignments || []}
      />
    </div>
  );
}