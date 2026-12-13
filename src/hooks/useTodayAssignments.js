import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';

const todayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
};

/**
 * Today's postings, keyed by member email, so a roster can name the assignment
 * beside each person and open its details.
 */
export default function useTodayAssignments() {
  const [byEmail, setByEmail] = useState({});

  useEffect(() => {
    let cancelled = false;
    base44.entities.Assignment.filter({ service_date: todayKey() }, { limit: 300 })
      .then((page) => {
        if (cancelled) return;
        const map = {};
        (page?.items || []).forEach((item) => {
          const key = String(item.assigned_to_email || '').toLowerCase();
          if (!key || !item.position_name) return;
          if (!map[key]) map[key] = [];
          if (!map[key].some((entry) => entry.id === item.id)) map[key].push(item);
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

export const assignmentLabel = (list) =>
  (list || [])
    .map((item) => item.position_name)
    .filter(Boolean)
    .join(' · ');