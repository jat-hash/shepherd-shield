import { useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const BEAT_MS = 45000;

/**
 * Marks this member as standing by on their channel only while the radio has
 * lost its connection — no reception, so the team knows they are out there but
 * off the air. The moment the radio is live again, or the app is closed, the
 * standby record is removed: closing the app never leaves someone standing by.
 */
export default function useRadioStandby({ user, channelId, channelName, connected }) {
  // Standby means "lost the channel", so it only starts once the radio has
  // actually been connected on this device at least once.
  const wasConnectedRef = useRef(false);

  useEffect(() => {
    const email = String(user?.email || '').toLowerCase();
    if (!email || !channelId) return undefined;

    let cancelled = false;
    let recordId = null;

    const drop = () => {
      const id = recordId;
      recordId = null;
      if (id) base44.entities.RadioStandby.delete(id).catch(() => {});
    };

    // No standby of any kind for this member — they are live, or gone.
    const dropAll = () => {
      recordId = null;
      base44.entities.RadioStandby.deleteMany({ user_email: email }).catch(() => {});
    };

    // The radio is connected: the team sees the real connection, not standby.
    if (connected) {
      wasConnectedRef.current = true;
      dropAll();
      return undefined;
    }

    // Still connecting for the first time — that is not lost reception.
    if (!wasConnectedRef.current) return undefined;

    const beat = async () => {
      // Standing by only while the app is open on their phone.
      if (document.visibilityState === 'hidden') {
        drop();
        return;
      }
      try {
        const page = await base44.entities.RadioStandby.filter(
          { user_email: email },
          { limit: 20 }
        );
        if (cancelled) return;
        const records = page?.items || [];
        // Only one channel per member: leaving the others behind would keep
        // them listed on a channel they already left.
        const stale = records.filter((record) => record.channel_id !== channelId);
        if (stale.length) {
          await Promise.all(
            stale.map((record) =>
              base44.entities.RadioStandby.delete(record.id).catch(() => {})
            )
          );
        }
        const data = {
          user_email: email,
          user_name: user.full_name || user.email || email,
          channel_id: channelId,
          channel_name: channelName || null,
          last_seen: new Date().toISOString(),
        };
        const current = records.find((record) => record.channel_id === channelId);
        if (current) {
          await base44.entities.RadioStandby.update(current.id, data);
          recordId = current.id;
        } else {
          const created = await base44.entities.RadioStandby.create(data);
          recordId = created?.id || null;
        }
      } catch (_) {
        /* presence is best effort */
      }
    };

    beat();
    const id = setInterval(() => beat(), BEAT_MS);

    // Coming back to the foreground puts them on standby again if the radio is
    // still without a connection.
    const onVisible = () => {
      if (document.visibilityState === 'visible') beat();
    };
    // Leaving or closing the app takes the member off standby.
    const onHidden = () => {
      if (document.visibilityState === 'hidden') drop();
    };
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', drop);
    window.addEventListener('app:refresh', beat);

    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', drop);
      window.removeEventListener('app:refresh', beat);
      drop();
    };
  }, [user?.email, user?.full_name, channelId, channelName, connected]);
}