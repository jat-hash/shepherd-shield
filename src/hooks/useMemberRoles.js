import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';

/** Display label for a member's app role. */
export const roleLabel = (role) => {
  const value = String(role || '').toLowerCase();
  if (value === 'admin') return 'Admin';
  if (value === 'nursery') return 'Nursery';
  if (value === 'user') return 'Member';
  return '';
};

/** Every member's app role, keyed by email, so rosters can show it. */
export default function useMemberRoles() {
  const [byEmail, setByEmail] = useState({});

  useEffect(() => {
    let cancelled = false;
    base44.entities.User.list()
      .then((users) => {
        if (cancelled) return;
        const map = {};
        (users || []).forEach((member) => {
          if (!member?.email) return;
          map[String(member.email).toLowerCase()] = member.role || 'user';
        });
        setByEmail(map);
      })
      .catch(() => setByEmail({}));
    return () => {
      cancelled = true;
    };
  }, []);

  return byEmail;
}