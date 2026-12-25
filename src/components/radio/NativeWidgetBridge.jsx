import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useRadioSession } from '@/context/RadioSessionContext';
import { pushWidgetState } from '@/lib/nativeWidgetBridge';

/**
 * Feeds the Android home-screen widget (native shell only): current channel,
 * connection status, who is talking, and a scoped LiveKit token so the widget's
 * foreground service can transmit — and keep the radio live — while the app is
 * hidden or closed.
 */
export default function NativeWidgetBridge() {
  const { channelId, activeChannel, session, speakingEmails, radioReady, radioAllowed } =
    useRadioSession();
  const [hidden, setHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );

  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // The app is out of sight: the native service keeps the radio connected.
  const keepLive = hidden && radioAllowed && !!channelId;

  // Credentials for the native service, refreshed whenever the channel changes.
  useEffect(() => {
    if (!channelId) return;
    base44.functions
      .invoke('livekitToken', { channel_id: channelId, device_id: 'widget' })
      .then((res) => {
        const data = res?.data || {};
        if (!data.token || !data.url) return;
        pushWidgetState({ livekitUrl: data.url, livekitToken: data.token, room: data.room });
      })
      .catch(() => {});
  }, [channelId]);

  // A fresh token the moment the app is hidden, so the closed-app radio does not
  // expire while the app stays closed.
  useEffect(() => {
    if (!keepLive) return;
    base44.functions
      .invoke('livekitToken', { channel_id: channelId, device_id: 'widget' })
      .then((res) => {
        const data = res?.data || {};
        if (!data.token || !data.url) return;
        pushWidgetState({ livekitUrl: data.url, livekitToken: data.token, room: data.room });
      })
      .catch(() => {});
  }, [keepLive, channelId]);

  // What the widget shows on its face.
  useEffect(() => {
    pushWidgetState({
      channelId: channelId || '',
      channelName: activeChannel?.name || 'No channel',
      status: radioReady ? 'connected' : String(session.status || 'offline'),
      talking: !!session.transmitting,
      talkers: speakingEmails.slice(0, 2).join(', '),
      keepLive,
    });
  }, [
    channelId,
    activeChannel?.name,
    radioReady,
    session.status,
    session.transmitting,
    speakingEmails,
    keepLive,
  ]);

  return null;
}