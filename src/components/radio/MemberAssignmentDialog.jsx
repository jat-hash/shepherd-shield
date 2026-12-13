import React from 'react';
import { Clock, MapPin, Radio } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Today's assignment for one member, opened from their name on a roster. */
export default function MemberAssignmentDialog({ open, onOpenChange, memberName, assignments = [] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm border-white/10 bg-[#141f3d] text-white">
        <DialogHeader>
          <DialogTitle className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#d4a843]">
            {memberName || 'Member'} · Today
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-2">
          {assignments.length === 0 && (
            <p className="text-xs text-slate-400">No assignment posted for today.</p>
          )}
          {assignments.map((item) => (
            <div key={item.id} className="rounded-lg border border-white/10 bg-[#0a1128] p-2.5">
              <p className="text-xs font-semibold text-white">{item.position_name}</p>
              {(item.service_type || item.status) && (
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-[#d4a843]">
                  {[item.service_type, item.status].filter(Boolean).join(' · ')}
                </p>
              )}
              <div className="mt-1 space-y-0.5 text-[10px] text-slate-400">
                {(item.start_time || item.end_time) && (
                  <p className="flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {item.start_time || '—'} to {item.end_time || '—'}
                  </p>
                )}
                {item.radio_channel && (
                  <p className="flex items-center gap-1">
                    <Radio className="h-3 w-3" /> {item.radio_channel}
                  </p>
                )}
                {item.area_responsibilities && (
                  <p className="flex items-start gap-1">
                    <MapPin className="mt-0.5 h-3 w-3 shrink-0" /> {item.area_responsibilities}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}