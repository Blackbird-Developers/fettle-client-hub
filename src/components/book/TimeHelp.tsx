import { useId, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { ChevronDown, PhoneCall } from 'lucide-react';
import { track } from '@/lib/booking/analytics';
import { findEarlierSlot } from '@/lib/booking/availability';
import { freeCallLink } from '@/lib/booking/links';
import { rankTherapists } from '@/lib/booking/matching';
import { type TherapyService, calendarIdOf, sessionTypeId } from '@/lib/booking/therapists';
import { dublinDateKey, formatSlot } from '@/lib/booking/time';
import { useWizard } from './context';
import { WizardAvatar } from './parts';

// Each therapist checked costs several Acuity calls, so only the best few are.
const CHECKED = 6;
const SHOWN = 3;

/**
 * "Can't find a time that suits?" on the Date & time step: other therapists
 * with an earlier time than `before` (null when this one has none), or a free
 * call. Clients already seeing this therapist, and psychology consultations,
 * only get the call. Nothing is looked up until it's opened.
 */
export function TimeHelp({ before }: { before: string | null }) {
  const w = useWizard();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const service: TherapyService | null =
    w.service && w.service !== 'psychologist' && !w.seesTherapist ? w.service : null;
  const tod = w.state.timeOfDay;

  const candidates = service
    ? rankTherapists(w.therapists, service, w.state.topics, {}, dublinDateKey(new Date()), w.publicTypeIds)
        .map((r) => r.therapist)
        .filter((t) => t.id !== w.therapist?.id)
        .slice(0, CHECKED)
    : [];

  const results = useQueries({
    queries: candidates.map((t) => {
      const typeId = sessionTypeId(t, service!);
      const calendarId = calendarIdOf(t);
      return {
        queryKey: ['book-earlier', typeId, calendarId, before, tod],
        queryFn: () => findEarlierSlot({ typeId: typeId!, calendarId }, before, tod),
        enabled: open && !!typeId,
        staleTime: 2 * 60_000,
        retry: 0,
      };
    }),
  });
  const loading = open && results.some((r) => r.isLoading);
  const found = candidates
    .flatMap((therapist, i) => {
      const slot = results[i].data;
      return slot ? [{ therapist, time: slot.time }] : [];
    })
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(0, SHOWN);

  const toggle = () => {
    if (!open) track('booking_time_help_opened', w.therapistName || null, { step_name: 'slot' });
    setOpen(!open);
  };
  const choose = (id: string, name: string, time: string) => {
    track('booking_time_help_therapist', name, { step_name: 'slot' });
    track('booking_time_selected', name, { step_name: 'slot' });
    w.switchTherapist(id, time);
  };

  return (
    <div className="bw-time-help">
      <button type="button" className="bw-time-help-toggle" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        Can’t find a time that suits?
        <ChevronDown className={`h-4 w-4${open ? ' rotate-180' : ''}`} aria-hidden="true" />
      </button>
      <div id={panelId} hidden={!open}>
        {open && (
          <>
            {service && (
              <>
                <p className="bw-times-label" role="status">
                  {loading
                    ? 'Looking for earlier times…'
                    : found.length
                      ? 'Earlier times with other therapists'
                      : 'We didn’t find an earlier time with another therapist just now.'}
                </p>
                <div className="bw-options">
                  {loading && <div className="bw-skeleton" style={{ height: 76 }} />}
                  {!loading &&
                    found.map(({ therapist, time }) => {
                      const name = therapist.name.trim();
                      return (
                        <button
                          key={String(therapist.id)}
                          type="button"
                          className="bw-option"
                          onClick={() => choose(String(therapist.id), name, time)}
                        >
                          <WizardAvatar name={name} imageUrl={therapist.imageurl} size={44} />
                          <span className="bw-option-text">
                            <span className="bw-option-title">{name}</span>
                            <span className="bw-option-desc">{formatSlot(time)}</span>
                          </span>
                        </button>
                      );
                    })}
                </div>
              </>
            )}
            <a
              className="bw-option mt-3"
              href={freeCallLink()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track('booking_time_help_call', w.therapistName || null, { step_name: 'slot' })}
            >
              <span className="bw-option-icon">
                <PhoneCall className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="bw-option-text">
                <span className="bw-option-title">Book a free call instead</span>
                <span className="bw-option-desc">Talk to our team about finding a time. Opens fettle.ie in a new tab.</span>
              </span>
            </a>
          </>
        )}
      </div>
    </div>
  );
}
