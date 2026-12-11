import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

/**
 * Removes a member from a talk channel's roster.
 *
 * Their device is taken off the channel by the leader's phone over the radio
 * itself; this clears the standby record a closed app leaves behind, so the
 * member stops being listed on the channel once they are gone.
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

    const page = await base44.asServiceRole.entities.RadioStandby.filter(
      { user_email: email },
      { limit: 50 }
    );
    const records: any[] = page?.items || [];
    await Promise.allSettled(
      records.map((record: any) => base44.asServiceRole.entities.RadioStandby.delete(record.id))
    );

    return Response.json({ removed: records.length });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}