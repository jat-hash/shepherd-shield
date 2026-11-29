import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';

/**
 * Alerts the whole team the moment a new incident is reported, whichever way it
 * came in: the incident form, a property check, the panic button or the bot.
 * Called by the Incident create automation, so it runs without a user session.
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const payload = await req.json().catch(() => ({}));

    // Entity automations send { event, data }; direct calls send { incident }.
    if (payload.event?.type && payload.event.type !== 'create') {
      return Response.json({ success: false, message: 'Not a create event' });
    }

    const incident = payload.incident || payload.data || payload;
    if (!incident?.title) {
      return Response.json({ error: 'incident data required', success: false }, { status: 400 });
    }

    // A panic already raises its own dedicated alert with its own push, so
    // alerting again here would double-notify the whole team.
    if (incident.is_panic) {
      return Response.json({ success: true, skipped: 'panic alerts send their own push' });
    }

    const title = `🚨 New Incident: ${incident.severity || 'Report'}`;
    const body = `${incident.title}${incident.location ? ' — ' + incident.location : ''}`;

    const allUsers = await base44.asServiceRole.entities.User.list();

    let pushSent = 0;

    for (const u of allUsers) {
      // In-app notification (works on all platforms including iOS)
      await base44.asServiceRole.entities.Notification.create({
        user_email: u.email,
        title,
        message: body,
        type: 'incident',
        read: false,
      }).catch(() => {});

      // Dual push (FCM + Web Push) — delivers background alert when app is closed
      const pushRes = await base44.asServiceRole.functions.invoke('sendDualPush', {
        recipient_email: u.email,
        title,
        body,
        notification_type: 'incident',
        incident_id: incident.id || '',
        click_url: '/Incidents',
      }).catch(() => null);
      if (pushRes?.data?.success) pushSent++;
    }

    console.log(`Incident "${incident.title}": ${allUsers.length} in-app notifications, ${pushSent} dual pushes (FCM+WebPush)`);

    return Response.json({ success: true, notif_created: allUsers.length, push_sent: pushSent });
  } catch (error) {
    console.error('Error in notifyIncidentReported:', error);
    return Response.json({ error: error.message, success: false }, { status: 500 });
  }
});