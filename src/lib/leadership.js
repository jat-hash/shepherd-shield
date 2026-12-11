// Users authorized to broadcast church-wide notifications (altar call, church out,
// emergency alerts, team notifications). Admins always allowed.
const LEADERSHIP_EMAILS = [
  "wilbert.ryan@gmail.com",
  "pachecosmailbox@gmail.com",
];

// Users authorized to access the Nursery module (admins always allowed).
const NURSERY_ACCESS_EMAILS = [
  "wilbert.ryan@gmail.com",
  "pachecosmailbox@gmail.com",
  "wintersnorma@yahoo.com",
  "wintersjamesg@hotmail.com",
  "lilskey311@gmail.com",
  "christinescls@gmail.com",
  "rivera2981@gmail.com",
  "ramirezmarisol839@gmail.com",
];

// Users restricted to the Nursery module ONLY — no main app access.
const NURSERY_ONLY_EMAILS = [
  "christinescls@gmail.com",
  "rivera2981@gmail.com",
  "ramirezmarisol839@gmail.com",
];

export function isNurseryOnly(user) {
  if (!user) return false;
  return NURSERY_ONLY_EMAILS.includes((user.email || "").toLowerCase());
}

export function canAccessMainApp(user) {
  if (!user) return false;
  return !isNurseryOnly(user);
}

export function canAccessNursery(user) {
  if (!user) return false;
  if (user.role === "admin") return true;
  return NURSERY_ACCESS_EMAILS.includes((user.email || "").toLowerCase());
}

export function canBroadcastNotifications(user) {
  if (!user) return false;
  if (user.role === "admin") return true;
  return LEADERSHIP_EMAILS.includes((user.email || "").toLowerCase());
}

// Users authorized to mute or unmute another member's radio microphone
// (admins always allowed).
export function canControlRadioMics(user) {
  if (!user) return false;
  if (user.role === "admin") return true;
  return LEADERSHIP_EMAILS.includes((user.email || "").toLowerCase());
}

// Users authorized to view the Property Monitor page (admins always allowed).
export function canAccessPropertyMonitor(user) {
  if (!user) return false;
  if (user.role === "admin") return true;
  return LEADERSHIP_EMAILS.includes((user.email || "").toLowerCase());
}