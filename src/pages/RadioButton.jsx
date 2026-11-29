import { useEffect } from 'react';
import { useRadioSession } from '@/context/RadioSessionContext';
import { TALK_STATUS } from '@/hooks/useTalkSession';
import PTTButton from '@/components/walkie/PTTButton';

/**
 * The radio reduced to one button: this is what the home-screen shortcut opens,
 * so a member can press and talk without the rest of the app around it.
 */
export default function RadioButton() {
  const { channelId, activeChannel, session, checkInRequired } = useRadioSession();

  const canTalk =
    !checkInRequired &&
    !!channelId &&
    (session.status === TALK_STATUS.ONLINE || session.status === TALK_STATUS.OFFLINE);

  // Keep the microphone warm so the first press transmits straight away.
  const warmMicrophone = session.warmMicrophone;
  useEffect(() => {
    if (!canTalk || !warmMicrophone) return undefined;
    warmMicrophone();
    const onVisible = () => {
      if (document.visibilityState === 'visible') warmMicrophone();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('app:refresh', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('app:refresh', onVisible);
    };
  }, [canTalk, warmMicrophone]);

  const status = session.transmitting
    ? 'Transmitting'
    : checkInRequired
      ? 'Check in to talk'
      : !channelId
        ? 'No channel'
        : session.status === TALK_STATUS.ONLINE
          ? activeChannel?.name || 'Connected'
          : session.status === TALK_STATUS.SEARCHING
            ? 'Connecting…'
            : 'Offline';

  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center bg-[#0a1128] px-6"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <PTTButton
        active={!!session.transmitting}
        disabled={!canTalk}
        onStart={session.startTransmitting}
        onEnd={session.stopTransmitting}
      />
      <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
        {status}
      </p>
    </div>
  );
}