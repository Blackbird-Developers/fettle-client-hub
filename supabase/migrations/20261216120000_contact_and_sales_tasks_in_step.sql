-- One contact record for the whole admin area.
--
-- Staff mark a client contacted, or log an outcome, from many pages (Not
-- booked back, Progression, Hot leads, Bundles, Assessments, Psychiatry,
-- Churn, Live sessions, No answer, Follow-ups). Until now none of that
-- reached Sales Tasks, which is a saved list, and completing a task there
-- didn't mark the client contacted anywhere else. From here the database
-- keeps them in step in the same save, whichever page it came from:
--
--   Marked contacted, or Booked / Not continuing / Continue later logged
--     -> the client's open sales tasks close, with who and why
--     -> "contacted" also ends an open no-answer sequence (they were reached)
--   No answer logged
--     -> their other open tasks give way to the no-answer sequence, as the
--        daily run already does
--   Undone ("Mark as not contacted", "Clear outcome")
--     -> tasks and sequences closed by that mark come back
--   Task completed on Sales Tasks as "Completed"
--     -> the client is marked contacted, so every other list shows it;
--        reopening the task takes that mark off again
--
-- Contact only counts for a task if it happened since the event behind the
-- task (the same rule as Hot leads and Live sessions). A task staff moved to
-- a later date, and a psychiatry follow-up call, only count contact from the
-- day they're due, so a planned call is never lost. The sales-tasks function
-- applies the same rules (contactClosure in logic.ts): change both together.
--
-- admin_contact_pings tells open admin pages that something changed, so they
-- reload. It holds no client data on purpose: a row is just a time.
--
-- Changes no existing contact records or tasks. Run before deploying the
-- sales-tasks function. Safe to re-run.

-- ---------------------------------------------------------------------------
-- Sales tasks: which were closed by a contact made elsewhere
-- ---------------------------------------------------------------------------
ALTER TABLE public.sales_tasks
  -- What closed it, so undoing that brings it back. Null for tasks completed
  -- on Sales Tasks or closed by the daily run because the client booked.
  ADD COLUMN IF NOT EXISTS closed_by_contact TEXT
    CHECK (closed_by_contact IN ('contacted', 'outcome', 'no_answer')),
  -- Reopened by hand: contact before this no longer counts for the task.
  ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMP WITH TIME ZONE;

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------
-- From when a plain "contacted" counts for a task.
CREATE OR REPLACE FUNCTION public.sales_task_contact_from(
  p_kind TEXT,
  p_trigger_at TIMESTAMPTZ,
  p_reopened_at TIMESTAMPTZ,
  p_original_due_on DATE,
  p_due_on DATE
)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT GREATEST(
    p_trigger_at,
    p_reopened_at,
    CASE WHEN p_kind = 'psychiatry' OR p_due_on > p_original_due_on
      THEN p_due_on::timestamp AT TIME ZONE 'Europe/Dublin'
    END
  );
$$;

-- Closes the client's open tasks that their contact record now covers. With
-- p_undone (what was just undone) it also reopens tasks closed for that
-- reason since p_undone_since, unless something else still covers them.
CREATE OR REPLACE FUNCTION public.sync_sales_tasks_with_contact(
  p_customer_key TEXT,
  p_undone TEXT[] DEFAULT NULL,
  p_undone_since TIMESTAMPTZ DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  f public.customer_followups%ROWTYPE;
  seq public.no_answer_sequences%ROWTYPE;
  t public.sales_tasks%ROWTYPE;
  today DATE := (now() AT TIME ZONE 'Europe/Dublin')::date;
  source TEXT;
  why TEXT;
  by_id UUID;
  by_email TEXT;
BEGIN
  SELECT * INTO f FROM public.customer_followups WHERE customer_key = p_customer_key;
  -- The open sequence, or else the one that ended last.
  SELECT * INTO seq FROM public.no_answer_sequences
  WHERE customer_key = p_customer_key
  ORDER BY (status = 'active') DESC, closed_at DESC NULLS LAST
  LIMIT 1;

  FOR t IN
    SELECT * FROM public.sales_tasks
    WHERE customer_key = p_customer_key
      AND (
        status = 'pending'
        OR (status = 'auto_closed' AND closed_by_contact = ANY (p_undone) AND completed_at >= p_undone_since)
      )
    ORDER BY created_at DESC, id
    FOR UPDATE
  LOOP
    source := NULL;
    why := NULL;
    by_id := NULL;
    by_email := NULL;

    IF f.outcome IN ('booked', 'not_continuing', 'follow_up_later')
       AND f.outcome_at >= GREATEST(t.trigger_at, t.reopened_at) THEN
      source := 'outcome';
      why := CASE f.outcome
        WHEN 'booked' THEN 'Booked'
        WHEN 'not_continuing' THEN 'Not continuing'
        ELSE 'Continue later'
      END || ' recorded by staff';
      by_id := f.outcome_by;
      by_email := f.outcome_by_email;
    ELSIF t.kind = 'no_answer' AND seq.status = 'active' THEN
      IF seq.next_due_on > today THEN
        source := 'no_answer';
        why := 'Attempt logged; attempt ' || LEAST(seq.attempts_done + 1, 6)
          || ' due ' || to_char(seq.next_due_on, 'FMDD Mon');
        by_email := seq.last_attempt_by_email;
      END IF;
    ELSIF t.kind = 'no_answer' AND seq.id IS NOT NULL THEN
      source := CASE WHEN seq.closed_reason = 'Marked as contacted' THEN 'contacted' ELSE 'no_answer' END;
      why := COALESCE(seq.closed_reason, 'Sequence ended');
      by_id := seq.closed_by;
      by_email := COALESCE(seq.closed_by_email, seq.last_attempt_by_email);
    ELSIF t.kind <> 'no_answer' AND seq.status = 'active' AND seq.attempts_done > 0 THEN
      source := 'no_answer';
      why := 'In the no-answer call sequence';
      by_email := seq.last_attempt_by_email;
    END IF;

    IF source IS NULL AND f.contacted AND f.contacted_at >= public.sales_task_contact_from(
      t.kind, t.trigger_at, t.reopened_at, t.original_due_on, t.due_on
    ) THEN
      source := 'contacted';
      why := 'Marked as contacted';
      by_id := f.contacted_by;
      by_email := f.contacted_by_email;
    END IF;

    IF t.status = 'pending' AND source IS NOT NULL THEN
      UPDATE public.sales_tasks SET
        status = 'auto_closed',
        completed_at = now(),
        completed_by = by_id,
        completed_by_email = by_email,
        closed_reason = why,
        closed_by_contact = source,
        priority_at_completion = t.priority,
        score_at_completion = t.score,
        updated_at = now()
      WHERE id = t.id;
      INSERT INTO public.sales_task_events (task_id, event, details, created_by, created_by_email)
      VALUES (
        t.id, 'auto_closed',
        jsonb_build_object('reason', why, 'priority', t.priority, 'by_contact', source),
        by_id, by_email
      );
    ELSIF t.status = 'auto_closed' AND source IS NULL
      -- A newer task for the same client and kind has taken over.
      AND NOT EXISTS (
        SELECT 1 FROM public.sales_tasks newer
        WHERE newer.customer_key = t.customer_key AND newer.kind = t.kind AND newer.id <> t.id
          AND (newer.status = 'pending' OR newer.created_at > t.created_at)
      ) THEN
      UPDATE public.sales_tasks SET
        status = 'pending',
        completed_at = NULL,
        completed_by = NULL,
        completed_by_email = NULL,
        closed_reason = NULL,
        closed_by_contact = NULL,
        priority_at_completion = NULL,
        score_at_completion = NULL,
        updated_at = now()
      WHERE id = t.id;
      -- No created_by: the undo itself is what the activity log shows.
      INSERT INTO public.sales_task_events (task_id, event, details)
      VALUES (t.id, 'reopened', jsonb_build_object('reason', 'Contact undone', 'was', t.closed_by_contact));
    END IF;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- Contact record -> no-answer sequence and sales tasks
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_contact_record()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  marked BOOLEAN := NEW.contacted;
  unmarked BOOLEAN := false;
  outcome_changed BOOLEAN := NEW.outcome IS NOT NULL;
  outcome_cleared BOOLEAN := false;
  today DATE := (now() AT TIME ZONE 'Europe/Dublin')::date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    marked := NEW.contacted AND NEW.contacted_at IS DISTINCT FROM OLD.contacted_at;
    unmarked := OLD.contacted AND NOT NEW.contacted;
    outcome_changed := NEW.outcome IS DISTINCT FROM OLD.outcome OR NEW.outcome_at IS DISTINCT FROM OLD.outcome_at;
    outcome_cleared := OLD.outcome IS NOT NULL AND NEW.outcome IS NULL;
  END IF;
  IF NOT (marked OR unmarked OR outcome_changed) THEN
    RETURN NULL;
  END IF;

  IF marked THEN
    -- They've been reached, so there's nothing left to chase.
    UPDATE public.no_answer_sequences SET
      status = 'closed',
      next_due_on = NULL,
      closed_at = NEW.contacted_at,
      closed_by = NEW.contacted_by,
      closed_by_email = NEW.contacted_by_email,
      closed_reason = 'Marked as contacted'
    WHERE customer_key = NEW.customer_key AND status = 'active';
  ELSIF unmarked THEN
    UPDATE public.no_answer_sequences q SET
      status = 'active',
      next_due_on = public.no_answer_next_due(
        COALESCE((q.last_attempt_at AT TIME ZONE 'Europe/Dublin')::date, today), q.attempts_done
      ),
      closed_at = NULL,
      closed_by = NULL,
      closed_by_email = NULL,
      closed_reason = NULL
    WHERE q.customer_key = NEW.customer_key
      AND q.status = 'closed'
      AND q.closed_reason = 'Marked as contacted'
      AND q.closed_at = OLD.contacted_at
      AND NOT EXISTS (
        SELECT 1 FROM public.no_answer_sequences a
        WHERE a.customer_key = q.customer_key AND a.status = 'active'
      );
  END IF;

  IF unmarked THEN
    PERFORM public.sync_sales_tasks_with_contact(NEW.customer_key, ARRAY['contacted', 'outcome'], OLD.contacted_at);
  ELSIF outcome_cleared THEN
    PERFORM public.sync_sales_tasks_with_contact(NEW.customer_key, ARRAY['outcome', 'no_answer'], OLD.outcome_at);
  ELSE
    PERFORM public.sync_sales_tasks_with_contact(NEW.customer_key);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sync_contact_record ON public.customer_followups;
CREATE TRIGGER sync_contact_record
  AFTER INSERT OR UPDATE ON public.customer_followups
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_contact_record();

-- A sequence that starts, moves on or ends. One restarted by hand (no
-- attempts yet) is left to the daily run, which lists its first call.
CREATE OR REPLACE FUNCTION public.sync_no_answer_sequence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.attempts_done = 0 THEN
      RETURN NULL;
    END IF;
  ELSIF (NEW.status, NEW.attempts_done, NEW.next_due_on) IS NOT DISTINCT FROM (OLD.status, OLD.attempts_done, OLD.next_due_on) THEN
    RETURN NULL;
  END IF;
  PERFORM public.sync_sales_tasks_with_contact(NEW.customer_key);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sync_no_answer_sequence ON public.no_answer_sequences;
CREATE TRIGGER sync_no_answer_sequence
  AFTER INSERT OR UPDATE ON public.no_answer_sequences
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_no_answer_sequence();

-- ---------------------------------------------------------------------------
-- Marking a client contacted again (they were already marked, for an earlier
-- session). The stamp trigger only dates a change, so these saves say so with
-- a setting that lasts for the transaction.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stamp_customer_followup()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  contacted_changed BOOLEAN;
  note_changed BOOLEAN;
BEGIN
  NEW.note := NULLIF(btrim(NEW.note), '');
  NEW.updated_at := now();

  IF TG_OP = 'INSERT' THEN
    contacted_changed := NEW.contacted;
    note_changed := NEW.note IS NOT NULL;
  ELSE
    contacted_changed := NEW.contacted IS DISTINCT FROM OLD.contacted
      OR (NEW.contacted AND current_setting('fettle.contacted_again', true) = 'on');
    note_changed := NEW.note IS DISTINCT FROM OLD.note;
  END IF;

  IF contacted_changed AND NEW.contacted THEN
    NEW.contacted_at := now();
    NEW.contacted_by := auth.uid();
    NEW.contacted_by_email := auth.jwt() ->> 'email';
  ELSIF contacted_changed OR TG_OP = 'INSERT' THEN
    NEW.contacted_at := NULL;
    NEW.contacted_by := NULL;
    NEW.contacted_by_email := NULL;
  ELSE
    NEW.contacted_at := OLD.contacted_at;
    NEW.contacted_by := OLD.contacted_by;
    NEW.contacted_by_email := OLD.contacted_by_email;
  END IF;

  IF note_changed THEN
    NEW.note_updated_at := now();
    NEW.note_updated_by := auth.uid();
    NEW.note_updated_by_email := auth.jwt() ->> 'email';
  ELSIF TG_OP = 'INSERT' THEN
    NEW.note_updated_at := NULL;
    NEW.note_updated_by := NULL;
    NEW.note_updated_by_email := NULL;
  ELSE
    NEW.note_updated_at := OLD.note_updated_at;
    NEW.note_updated_by := OLD.note_updated_by;
    NEW.note_updated_by_email := OLD.note_updated_by_email;
  END IF;

  RETURN NEW;
END;
$$;

-- Activity log: as before, plus "contacted" marked again. A mark made by
-- completing or reopening a sales task is already in the log as the task.
CREATE OR REPLACE FUNCTION public.log_customer_followup_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  old_note TEXT := CASE WHEN TG_OP = 'UPDATE' THEN OLD.note END;
  old_contacted BOOLEAN := CASE WHEN TG_OP = 'UPDATE' THEN OLD.contacted ELSE false END;
  old_contacted_at TIMESTAMPTZ := CASE WHEN TG_OP = 'UPDATE' THEN OLD.contacted_at END;
BEGIN
  IF pg_trigger_depth() > 1 OR auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  IF NEW.note IS DISTINCT FROM old_note THEN
    PERFORM public.log_admin_activity(
      'customer.note_edited', NEW.customer_key, NEW.customer_name, NULL,
      jsonb_build_object('from', old_note, 'to', NEW.note), NULL
    );
  END IF;
  IF (NEW.contacted IS DISTINCT FROM old_contacted OR NEW.contacted_at IS DISTINCT FROM old_contacted_at)
     AND current_setting('fettle.contact_from_task', true) IS DISTINCT FROM 'on' THEN
    PERFORM public.log_admin_activity(
      'customer.contacted_changed', NEW.customer_key, NEW.customer_name, NULL,
      jsonb_build_object('from', old_contacted, 'to', NEW.contacted), NULL
    );
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_customer_contacted(p_customer_key TEXT, p_customer_name TEXT DEFAULT NULL)
RETURNS public.customer_followups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result public.customer_followups%ROWTYPE;
BEGIN
  IF NOT public.has_role('admin') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('fettle.contacted_again', 'on', true);
  INSERT INTO public.customer_followups AS f (customer_key, contacted, customer_name)
  VALUES (p_customer_key, true, NULLIF(btrim(p_customer_name), ''))
  ON CONFLICT (customer_key) DO UPDATE SET
    contacted = true,
    customer_name = COALESCE(f.customer_name, EXCLUDED.customer_name)
  RETURNING * INTO result;
  PERFORM set_config('fettle.contacted_again', '', true);
  RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Sales tasks -> contact record
-- ---------------------------------------------------------------------------
-- As before, and "Completed" now marks the client contacted.
CREATE OR REPLACE FUNCTION public.complete_sales_task(
  p_task_id UUID,
  p_outcome TEXT DEFAULT 'completed',
  p_emailed BOOLEAN DEFAULT false,
  p_whatsapped BOOLEAN DEFAULT false
)
RETURNS public.sales_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result public.sales_tasks%ROWTYPE;
  no_answer BOOLEAN := p_outcome = 'no_answer';
  emailed BOOLEAN := no_answer AND COALESCE(p_emailed, false);
  whatsapped BOOLEAN := no_answer AND COALESCE(p_whatsapped, false);
BEGIN
  IF NOT public.has_role('admin') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('completed', 'no_answer') THEN
    RAISE EXCEPTION 'Unknown outcome' USING ERRCODE = '22023';
  END IF;
  IF no_answer AND NOT (emailed OR whatsapped) THEN
    RAISE EXCEPTION 'Choose Email, WhatsApp or both' USING ERRCODE = '22023';
  END IF;

  UPDATE public.sales_tasks SET
    status = 'completed',
    completed_at = now(),
    completed_by = auth.uid(),
    completed_by_email = auth.jwt() ->> 'email',
    priority_at_completion = priority,
    score_at_completion = score,
    completion_outcome = p_outcome,
    contacted_by_email = emailed,
    contacted_by_whatsapp = whatsapped,
    updated_at = now()
  WHERE id = p_task_id AND status = 'pending'
  RETURNING * INTO result;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This task is no longer open' USING ERRCODE = 'P0002';
  END IF;

  IF no_answer THEN
    -- Stamped and summarised by the contact-attempt triggers, like any other log.
    INSERT INTO public.customer_contact_attempts (
      customer_key, customer_name, customer_phone, outcome, method, note, source
    ) VALUES (
      result.customer_key, result.customer_name, result.customer_phone, 'no_answer', 'call',
      CASE
        WHEN emailed AND whatsapped THEN 'No answer from Sales Tasks; also emailed and sent a WhatsApp'
        WHEN emailed THEN 'No answer from Sales Tasks; also emailed'
        ELSE 'No answer from Sales Tasks; also sent a WhatsApp'
      END,
      'sales_tasks'
    );
  ELSE
    PERFORM set_config('fettle.contact_from_task', 'on', true);
    PERFORM public.mark_customer_contacted(result.customer_key, result.customer_name);
    PERFORM set_config('fettle.contact_from_task', '', true);
  END IF;

  INSERT INTO public.sales_task_events (task_id, event, details, created_by, created_by_email)
  VALUES (
    result.id, 'completed',
    jsonb_build_object(
      'outcome', p_outcome,
      'emailed', emailed,
      'whatsapped', whatsapped,
      'kind', result.kind,
      'priority', result.priority,
      'score', result.score,
      'carried_over_count', result.carried_over_count,
      'days_overdue', GREATEST((now() AT TIME ZONE 'Europe/Dublin')::date - result.due_on, 0)
    ),
    auth.uid(), auth.jwt() ->> 'email'
  );
  RETURN result;
END;
$$;

-- As before, and takes off the contacted mark that completing it made.
-- Contact from before now no longer counts for the task, or the next daily
-- run would close it again.
CREATE OR REPLACE FUNCTION public.reopen_sales_task(p_task_id UUID)
RETURNS public.sales_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result public.sales_tasks%ROWTYPE;
  previous public.sales_tasks%ROWTYPE;
BEGIN
  IF NOT public.has_role('admin') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO previous FROM public.sales_tasks WHERE id = p_task_id FOR UPDATE;

  BEGIN
    UPDATE public.sales_tasks SET
      status = 'pending',
      completed_at = NULL,
      completed_by = NULL,
      completed_by_email = NULL,
      priority_at_completion = NULL,
      score_at_completion = NULL,
      completion_outcome = NULL,
      contacted_by_email = false,
      contacted_by_whatsapp = false,
      reopened_at = now(),
      updated_at = now()
    WHERE id = p_task_id AND status = 'completed'
    RETURNING * INTO result;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'There is already an open task for this customer' USING ERRCODE = '23505';
  END;

  IF result.id IS NULL THEN
    RAISE EXCEPTION 'Only completed tasks can be reopened' USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('fettle.contact_from_task', 'on', true);
  UPDATE public.customer_followups SET contacted = false
  WHERE customer_key = previous.customer_key AND contacted AND contacted_at = previous.completed_at;
  PERFORM set_config('fettle.contact_from_task', '', true);

  INSERT INTO public.sales_task_events (task_id, event, created_by, created_by_email)
  VALUES (result.id, 'reopened', auth.uid(), auth.jwt() ->> 'email');
  RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Telling open admin pages to reload
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_contact_pings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_contact_pings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can see contact pings" ON public.admin_contact_pings;
CREATE POLICY "Admins can see contact pings"
ON public.admin_contact_pings
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

REVOKE ALL ON public.admin_contact_pings FROM anon, authenticated;
GRANT SELECT ON public.admin_contact_pings TO authenticated;
GRANT ALL ON public.admin_contact_pings TO service_role;

-- One ping per save, however many tables it touched. Rows are only added, so
-- saves never wait for each other here; ones over an hour old are cleared.
CREATE OR REPLACE FUNCTION public.ping_contact_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('fettle.contact_pinged', true) = txid_current()::text THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('fettle.contact_pinged', txid_current()::text, true);
  INSERT INTO public.admin_contact_pings DEFAULT VALUES;
  DELETE FROM public.admin_contact_pings WHERE id IN (
    SELECT id FROM public.admin_contact_pings
    WHERE at < now() - INTERVAL '1 hour'
    ORDER BY id LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ping_contact_change ON public.customer_followups;
CREATE TRIGGER ping_contact_change AFTER INSERT OR UPDATE OR DELETE ON public.customer_followups
  FOR EACH STATEMENT EXECUTE FUNCTION public.ping_contact_change();
DROP TRIGGER IF EXISTS ping_contact_change ON public.customer_contact_attempts;
CREATE TRIGGER ping_contact_change AFTER INSERT OR UPDATE OR DELETE ON public.customer_contact_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION public.ping_contact_change();
DROP TRIGGER IF EXISTS ping_contact_change ON public.no_answer_sequences;
CREATE TRIGGER ping_contact_change AFTER INSERT OR UPDATE OR DELETE ON public.no_answer_sequences
  FOR EACH STATEMENT EXECUTE FUNCTION public.ping_contact_change();
DROP TRIGGER IF EXISTS ping_contact_change ON public.sales_tasks;
CREATE TRIGGER ping_contact_change AFTER INSERT OR UPDATE OR DELETE ON public.sales_tasks
  FOR EACH STATEMENT EXECUTE FUNCTION public.ping_contact_change();

-- Only the pings go over Realtime, never the client rows themselves.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'admin_contact_pings'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_contact_pings;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.sales_task_contact_from(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, DATE, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_sales_tasks_with_contact(TEXT, TEXT[], TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_contact_record() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_no_answer_sequence() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ping_contact_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_customer_contacted(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_customer_contacted(TEXT, TEXT) TO authenticated;

-- Make the API see the new columns, table and function straight away.
NOTIFY pgrst, 'reload schema';
