import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import { Users, ChevronDown, Check, Mic, RotateCcw } from 'lucide-react';
import useRadioPresence from '@/hooks/useRadioPresence';
import useTodayAssignments, { assignmentLabel } from '@/hooks/useTodayAssignments';
import { roleLabel } from '@/hooks/useMemberRoles';
import MemberAssignmentDialog from '@/components/radio/MemberAssignmentDialog';
import { useRadioSession } from '@/context/RadioSessionContext';
import { useAuth } from '@/lib/AuthContext';
import { canControlRadioMics } from '@/lib/leadership';
import TransmitIndicator from '@/components/walkie/TransmitIndicator';

const canJoin = (member, channel) => {
  const roles = (channel?.allowed_roles || []).map((role) => String(role).toLowerCase());
  const emails = (channel?.allowed_emails || []).map((email) => String(email).toLowerCase());
  const roleOk = roles.length === 0 || roles.includes(String(member?.role || '').toLowerCase());
  const emailOk = emails.length === 0 || emails.includes(String(member?.email || '').toLowerCase());
  return roleOk && emailOk;
};

/**
 * Dropdown of the members who can be reached on the chosen channel, with their
 * live status. Picking people opens a temporary private contact with them: only
 * they hear this device, they can call back privately, and the channel itself
 * stays on so the rest of the team can still reach you.
 */
export default function ChannelMembers({ channel, audience = [], onSelect, liveEmails = [] }) {
  const [members, setMembers] = useState([]);
  const [open, setOpen] = useState(false);
  // The member whose assignment details are open.
  const [viewing, setViewing] = useState(null);
  const { presence } = useRadioPresence();
  // Today's postings, so the leader sees where each member is assigned.
  const assignments = useTodayAssignments();
  const { speakingEmails, radioReady, session } = useRadioSession();
  const { user } = useAuth();
  const canReset = canControlRadioMics(user);

  const selected = Array.isArray(audience) ? audience : [];

  useEffect(() => {
    if (!channel) return;
    let cancelled = false;
    base44.entities.User.list()
      .then((users) => {
        if (cancelled) return;
        const allowed = (users || [])
          .filter((member) => member?.email && canJoin(member, channel))
          .map((member) => ({
            email: member.email,
            name: member.full_name || member.email,
            role: member.role || 'user',
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setMembers(allowed);
      })
      .catch(() => setMembers([]));
    return () => {
      cancelled = true;
    };
  }, [channel?.id]);

  useEffect(() => {
    setOpen(false);
  }, [channel?.id]);

  // Where each member is posted today comes from the shared hook above, so the
  // roster can name the assignment beside the person before the leader calls.

  if (!channel) return null;

  // Presence comes from the radio server, so it covers everyone on the channel
  // (including this device) and knows who is on a different channel instead.
  const onChannelNow = (entry) =>
    entry.channel_id === channel.id ||
    (!!entry.channel_name && entry.channel_name === channel.name);
  const peopleOnChannel = presence.filter((entry) => !entry.standby && onChannelNow(entry));
  // Members whose app is closed stay listed on the channel they were last on.
  const standbyEntries = presence
    .filter((entry) => entry.standby && onChannelNow(entry))
    .map((entry) => ({
      email: String(entry.email || '').toLowerCase(),
      name: entry.name || entry.email,
    }))
    .filter((entry) => entry.email);
  const standbyHere = new Set(standbyEntries.map((entry) => entry.email));
  const onThisChannel = new Set(
    peopleOnChannel.map((entry) => String(entry.email || '').toLowerCase()).filter(Boolean)
  );
  const onOtherChannel = new Map(
    presence
      .filter((entry) => !entry.standby && !onThisChannel.has(String(entry.email || '').toLowerCase()) && entry.channel_name)
      .map((entry) => [String(entry.email || '').toLowerCase(), entry.channel_name])
  );
  // Anyone this device already hears on the channel, plus your own connection —
  // which the radio server picture never needs to be trusted for.
  const selfEmail = String(user?.email || '').toLowerCase();
  const selfOnChannel = !!selfEmail && radioReady;
  const liveEntries = peopleOnChannel.map((entry) => ({
    email: String(entry.email).toLowerCase(),
    name: entry.name || entry.email,
  }));
  if (selfOnChannel && !liveEntries.some((entry) => entry.email === selfEmail)) {
    liveEntries.push({ email: selfEmail, name: user?.full_name || user?.email });
  }
  liveEmails.forEach((email) => {
    // Participant identities carry a per-device suffix, e.g. email#abcd1234
    const key = String(email).split('#')[0].toLowerCase();
    if (liveEntries.some((entry) => entry.email === key)) return;
    liveEntries.push({ email: key, name: members.find((m) => String(m.email).toLowerCase() === key)?.name || key });
  });

  const isActive = (email) => {
    const key = String(email || '').toLowerCase();
    return !!key && liveEntries.some((entry) => entry.email === key);
  };

  // Anyone actually on the channel is listed even when the team directory is not
  // readable for this member, so the panel never claims the channel is empty.
  const roster = [...members];
  [...liveEntries, ...standbyEntries].forEach((entry) => {
    if (roster.some((member) => String(member.email).toLowerCase() === entry.email)) return;
    roster.push({ email: entry.email, name: entry.name });
  });
  // Live push-to-talk state, so the exact person holding the microphone open is
  // marked the instant they press their headset button.
  const speakingSet = new Set((speakingEmails || []).map((email) => String(email).toLowerCase()));

  // Everyone actually on the channel comes first, then the rest — alphabetical
  // inside each group, so the list never reshuffles as people come and go.
  const onAir = (member) => isActive(member.email) || speakingSet.has(String(member.email).toLowerCase());
  roster.sort((a, b) => {
    const rank = (member) => (onAir(member) ? 0 : standbyHere.has(String(member.email).toLowerCase()) ? 1 : 2);
    return rank(a) - rank(b) || String(a.name).localeCompare(String(b.name));
  });

  const isSpeaking = (email) => !!email && speakingSet.has(String(email).toLowerCase());
  const speakerNames = roster.filter((member) => isSpeaking(member.email)).map((member) => member.name);

  const activeCount = roster.filter((member) => isActive(member.email)).length;
  // Standby: their app is closed, but they are still on the channel and rejoin
  // it as soon as they open it again.
  const standbyCount = roster.filter((member) => {
    const key = String(member.email).toLowerCase();
    return !isActive(member.email) && standbyHere.has(key) && !onOtherChannel.has(key);
  }).length;

  const nameOf = (email) =>
    roster.find((member) => String(member.email).toLowerCase() === email)?.name || email;
  // The assignment a member is posted to today, if they have one.
  const assignmentsOf = (email) => assignments[String(email || '').toLowerCase()] || [];
  const assignmentOf = (email) => assignmentLabel(assignmentsOf(email));
  // The member's role in the team, shown beside their name.
  const roleOf = (email) =>
    roleLabel(
      members.find(
        (member) => String(member.email).toLowerCase() === String(email || '').toLowerCase()
      )?.role
    );
  const selectedNames = selected.map(nameOf);
  const selectedSummary =
    selectedNames.length === 0
      ? 'Everyone'
      : selectedNames.length === 1
      ? selectedNames[0]
      : `${selectedNames[0]} +${selectedNames.length - 1}`;

  // Adding or removing a person keeps the dropdown open so a small group can be
  // picked in one go.
  const apply = (list) => {
    onSelect(list, list.length === 0 ? null : list.map(nameOf).join(', '));
  };
  const toggle = (email) => {
    const key = String(email).toLowerCase();
    apply(selected.includes(key) ? selected.filter((entry) => entry !== key) : [...selected, key]);
  };
  const pickEveryone = () => {
    apply([]);
    setOpen(false);
  };

  // Resetting a member drops their radio off the channel and it rejoins by
  // itself, so a stuck or hot microphone is cleared without losing them. A
  // closed app is taken off the channel until it opens again.
  const resetMember = async (member) => {
    const key = String(member?.email || '').toLowerCase();
    if (!key) return;
    session.resetMember?.(key);
    try {
      await base44.functions.invoke('removeFromRadioChannel', {
        email: key,
        channel_name: channel.name,
      });
    } catch (_) {
      /* the standby record clears on its own when they rejoin */
    }
    toast(`Resetting ${member.name} — they rejoin ${channel.name} in a moment`);
  };

  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
          <Users className="h-3 w-3" /> Who to call
        </p>
        {speakerNames.length > 0 ? (
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-emerald-400">
            <Mic className="h-3 w-3 animate-pulse" />
            <span className="max-w-[10rem] truncate">
              {speakerNames[0]}
              {speakerNames.length > 1 ? ` +${speakerNames.length - 1}` : ''}
            </span>
            talking
          </span>
        ) : (
          <span className="text-[10px] font-semibold text-emerald-400">
            {activeCount} active on {channel.name}
            {standbyCount > 0 && (
              <span className="text-[#d4a843]"> · {standbyCount} standby</span>
            )}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/15 bg-[#0a1128] px-3 py-2 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              selected.length === 0
                ? 'bg-[#d4a843]'
                : selected.every((email) => isActive(email))
                ? 'bg-emerald-400'
                : 'bg-slate-600'
            }`}
          />
          <span className="truncate text-xs font-semibold text-white">{selectedSummary}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-white/10 bg-[#0a1128] p-1.5">
          <button
            type="button"
            onClick={pickEveryone}
            className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs ${
              selected.length === 0 ? 'bg-[#d4a843]/15 text-white' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <span className="font-semibold">Everyone on {channel.name}</span>
            {selected.length === 0 && <Check className="h-3.5 w-3.5 text-[#d4a843]" />}
          </button>

          {roster.map((member) => {
            const talking = isSpeaking(member.email);
            const onChannel = isActive(member.email) || talking;
            const elsewhere = onOtherChannel.get(String(member.email).toLowerCase()) || null;
            const standby = !onChannel && !elsewhere && standbyHere.has(String(member.email).toLowerCase());
            const picked = selected.includes(String(member.email).toLowerCase());
            return (
              <div
                key={member.email}
                className={`flex flex-col rounded-md transition-colors ${
                  talking
                    ? 'bg-emerald-500/15 text-white ring-1 ring-inset ring-emerald-400/50'
                    : picked
                    ? 'bg-[#d4a843]/15 text-white'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggle(member.email)}
                    className={`flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 pt-2 text-left text-xs ${
                      assignmentOf(member.email) ? 'pb-0.5' : 'pb-2'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          talking
                            ? 'animate-pulse bg-emerald-400'
                            : onChannel
                            ? 'bg-emerald-400'
                            : standby
                            ? 'bg-[#d4a843]'
                            : elsewhere
                            ? 'bg-amber-400'
                            : 'bg-slate-600'
                        }`}
                      />
                      {talking && <TransmitIndicator />}
                      <span className={`truncate ${talking ? 'font-semibold text-emerald-200' : ''}`}>
                        {member.name}
                      </span>
                      {roleOf(member.email) && (
                        <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-1.5 text-[8px] font-bold uppercase tracking-wide text-slate-400">
                          {roleOf(member.email)}
                        </span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {talking ? (
                        <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide text-emerald-300">
                          <Mic className="h-3 w-3 animate-pulse" /> Talking
                        </span>
                      ) : (
                        <span
                          className={`text-[9px] font-bold uppercase tracking-wide ${
                            onChannel
                              ? 'text-emerald-400'
                              : standby
                              ? 'text-[#d4a843]'
                              : elsewhere
                              ? 'text-amber-400'
                              : 'text-slate-600'
                          }`}
                        >
                          {onChannel ? 'Active' : standby ? 'Standby' : elsewhere ? elsewhere : 'Offline'}
                        </span>
                      )}
                      {picked && <Check className="h-3.5 w-3.5 text-[#d4a843]" />}
                    </span>
                  </button>
                  {canReset && (onChannel || standby) && (
                    <button
                      type="button"
                      onClick={() => resetMember(member)}
                      className="mr-1.5 shrink-0 rounded-full border border-white/15 bg-white/5 p-1 text-slate-400 transition-colors hover:border-[#d4a843] hover:text-[#d4a843]"
                      title={`Reset ${member.name} — they drop off and rejoin`}
                      aria-label="Reset radio"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {assignmentOf(member.email) && (
                  <button
                    type="button"
                    onClick={() =>
                      setViewing({ name: member.name, assignments: assignmentsOf(member.email) })
                    }
                    className="block w-full truncate px-2.5 pb-1.5 pl-6 text-left text-[9px] font-medium uppercase tracking-wide text-[#d4a843]/80 underline decoration-dotted underline-offset-2"
                  >
                    {assignmentOf(member.email)}
                  </button>
                )}
              </div>
            );
          })}

          {roster.length === 0 && (
            <p className="px-2.5 py-3 text-[11px] text-slate-500">No members can join this channel yet.</p>
          )}
        </div>
      )}

      <p className="mt-1 text-[10px] text-slate-500">
        {selected.length === 0
          ? `Holding talk reaches the whole channel. Pick one or more people for a private contact — you stay on ${channel.name}.`
          : `Only ${selectedNames.join(', ')} ${
          selectedNames.length === 1 ? 'hears' : 'hear'
          } you. You still hear the whole channel, and they can call you back.`}
          </p>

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