import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';

// Scheduled reminder: shortly before each service, nudges the members assigned to
// that service who have not checked in yet. The team radio only connects while a
// member is checked in, so without check-in they miss every radio alert.
//
// Service times are taken from that day's assignments (earliest start per service
// type) and evaluated in America/Los_Angeles, so conference days and shifted
// times are picked up without a hardcoded schedule.

const TZ = 'America/Los_Angeles';
const LEAD_MINUTES = 30;        // start nudging this far before the service
const LATE_WINDOW_MINUTES = 10; // keep nudging this long after it started

const pacificDateStr = (date: Date = new Date()): string =>
  date.toLocaleDateString('en-CA', { timeZone: TZ });

const pacificNowMinutes = (): number => {
  const pacificStr = new Date().toLocaleString('en-US', { timeZone: TZ });
  const pd = new Date(pacificStr);
  return pd.getHours() * 60 + pd.getMinutes();
};

const timeToMinutes = (value: string | undefined | null): number | null => {
  if (!value) return null;
  const parts = String(value).split(':').map(Number);
  if (!parts.length || isNaN(parts[0])) return null;
  return parts[0] * 60 + (parts[1] || 0);
};

const minutesToLabel = (minutes: number): string => {
  const hour24 = Math.floor(minutes / 60) % 24;
  const mins = minutes % 60;
  const suffix = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(mins).padStart(2, '0')} ${suffix}`;
};

export default async function (req: Request): Promise<Response> {
  let stage = 'auth';
  try {
    const base44 = createClientFromRequest(req);

    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'Forbidden' }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const dryRun = body?.dry_run === true;

    stage = 'assignments';
    const todayStr = pacificDateStr();
    const nowMinutes = pacificNowMinutes();

    const assignmentPage = await base44.asServiceRole.entities.Assignment.filter({ service_date: todayStr });
    const assignments: any[] = assignmentPage?.items || (Array.isArray(assignmentPage) ? assignmentPage : []);

    // Earliest start per service, plus who is on duty for it.
    const services = new Map<string, { label: string; start: number; emails: Set<string> }>();
    for (const assignment of assignments) {
      if (assignment.status === 'Declined') continue;
      const start = timeToMinutes(assignment.start_time);
      if (start == null) continue;
      const label = assignment.service_type && assignment.service_type !== 'Custom Date'
        ? assignment.service_type
        : "Today's service";
      const entry = services.get(label) || { label, start, emails: new Set<string>() };
      entry.start = Math.min(entry.start, start);
      if (assignment.assigned_to_email) entry.emails.add(String(assignment.assigned_to_email).toLowerCase());
      services.set(label, entry);
    }

    const allServices = Array.from(services.values());
    const due = dryRun
      ? allServices
      : allServices.filter((s) => nowMinutes >= s.start - LEAD_MINUTES && nowMinutes <= s.start + LATE_WINDOW_MINUTES);

    if (!due.length) {
      return Response.json({
        success: true,
        date: todayStr,
        services_today: allServices.map((s) => `${s.label} ${minutesToLabel(s.start)}`),
        reminders_sent: 0,
        note: 'No service is starting right now',
      });
    }

    stage = 'checkins';
    // Members already checked in keep their radio, so they are not nudged.
    const checkInPage = await base44.asServiceRole.entities.PersonalCheckIn.filter({ check_in_date: todayStr });
    const checkIns: any[] = checkInPage?.items || (Array.isArray(checkInPage) ? checkInPage : []);
    const checkedIn = new Set(
      checkIns.filter((c) => !c.check_out_time).map((c) => String(c.user_email || '').toLowerCase())
    );

    const sent: any[] = [];
    const planned: any[] = [];

    for (const service of due) {
      const title = `📻 Check In for ${service.label}`;
      const message = `${service.label} starts at ${minutesToLabel(service.start)}. Check in on the Dashboard so your radio connects and you hear radio alerts.`;

      stage = 'dedupe:' + service.label;
      // One reminder per member per service per day.
      const existingPage = await base44.asServiceRole.entities.Notification.filter({ title });
      const existing: any[] = existingPage?.items || (Array.isArray(existingPage) ? existingPage : []);
      const alreadySent = new Set(
        existing
          .filter((n) => pacificDateStr(new Date(n.created_date)) === todayStr)
          .map((n) => String(n.user_email || '').toLowerCase())
      );

      const recipients = Array.from(service.emails).filter(
        (email) => email && !checkedIn.has(email) && !alreadySent.has(email)
      );

      if (dryRun) {
        planned.push({ service: service.label, start: minutesToLabel(service.start), recipients });
        continue;
      }

      for (let i = 0; i < recipients.length; i += 6) {
        const batch = recipients.slice(i, i + 6);
        await Promise.allSettled(
          batch.map(async (email) => {
            await base44.asServiceRole.entities.Notification.create({
              user_email: email,
              title,
              message,
              type: 'general',
              read: false,
            }).catch(() => {});

            await base44.asServiceRole.functions.invoke('sendDualPush', {
              recipient_email: email,
              title,
              body: message,
              notification_type: 'assignment',
              click_url: '/Dashboard',
            }).catch(() => {});

            sent.push({ service: service.label, email });
          })
        );
      }
    }

    if (dryRun) {
      return Response.json({ success: true, dry_run: true, date: todayStr, planned });
    }

    console.log(`Service check-in reminders: ${sent.length} sent for ${todayStr}`, sent);
    return Response.json({ success: true, date: todayStr, reminders_sent: sent.length, sent });
  } catch (error) {
    console.error('remindServiceCheckIn error at ' + stage + ':', error);
    return Response.json({ error: (error as Error).message }, { status: 500 });
  }
}