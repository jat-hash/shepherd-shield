import { useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { useRadioSession } from '@/context/RadioSessionContext';
import { pushWidgetState } from '@/lib/nativeWidgetBridge';

/**
 * Feeds the Android home-screen widget (native shell only): current channel,
 * connection status, who is talking, and a scoped LiveKit token so the widget's
 * foreground service can transmit while the app is closed.
 */
export default function NativeWidgetBridge() {
  const { channelId, activeChannel, session, speakingEmails, radioReady } = useRadioSession();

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

  // What the widget shows on its face.
  useEffect(() => {
    pushWidgetState({
      channelId: channelId || '',
      channelName: activeChannel?.name || 'No channel',
      status: radioReady ? 'connected' : String(session.status || 'offline'),
      talking: !!session.transmitting,
      talkers: speakingEmails.slice(0, 2).join(', '),
    });
  }, [
    channelId,
    activeChannel?.name,
    radioReady,
    session.status,
    session.transmitting,
    speakingEmails,
  ]);

  return null;
}