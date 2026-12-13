import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

/**
 * Resets a member's radio on a talk channel.
 *
 * Their device is taken off the channel by the leader's phone over the radio
 * itself and rejoins on its own; this clears the standby record a closed app
 * leaves behind and tells the member they were reset.
 */

const LEADERSHIP_EMAILS = ['wilbert.ryan@gmail.com', 'pachecosmailbox@gmail.com'];

export default async function (req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((error: any) =>
      error?.status === 401 ? null : Promise.reject(error)
    );
    if (!user?.email) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const leader =
      user.role === 'admin' ||
      LEADERSHIP_EMAILS.includes(String(user.email).trim().toLowerCase());
    if (!leader) {
      return Response.json(
        { error: 'Only team leaders can remove members from a channel' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const email = String(body?.email || '').trim().toLowerCase();
    if (!email) return Response.json({ error: 'email is required' }, { status: 400 });
    const channelName = String(body?.channel_name || '').trim() || 'the radio channel';

    const page = await base44.asServiceRole.entities.RadioStandby.filter(
      { user_email: email },
      { limit: 50 }
    );
    const records: any[] = page?.items || [];
    await Promise.allSettled(
      records.map((record: any) => base44.asServiceRole.entities.RadioStandby.delete(record.id))
    );

    // Tell the member they were reset: in-app, plus a push so it reaches a
    // closed app as well.
    const title = 'Radio reset';
    const message = `${user.full_name || 'A team leader'} reset your radio on ${channelName}. You were taken off the channel and rejoined automatically.`;
    try {
      await base44.asServiceRole.entities.Notification.create({
        user_email: email,
        title,
        message,
        type: 'general',
        read: false,
      });
      await base44.asServiceRole.functions.invoke('sendDualPush', {
        recipient_email: email,
        title,
        body: message,
        notification_type: 'general',
        click_url: '/Radio',
      });
    } catch (notifyError: any) {
      console.error('Reset notification failed:', notifyError?.message);
    }

    return Response.json({ removed: records.length, notified: true });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}