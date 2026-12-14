-- Insurance receipts sent from the hub (Admin > Receipts, stage 2): one
-- receipt per session, numbered by the database, so the Netlify receipt tool
-- can be retired.
--
--   receipt_series   the number series: prefix, running number, suffix.
--                    Staff set it once from the last number the Netlify tool
--                    used (e.g. FE6015T gives FE + 6016 + T next).
--   receipts         one row per Acuity appointment, never two. What the
--                    receipt said is kept as issued, so a resend or a PDF
--                    download shows the same receipt.
--   issue_receipt()  returns the appointment's receipt, issuing the next
--                    number only when it has none yet.
--
-- Read and written only by the admin-receipts function (service role), which
-- checks the admin role. Holds client names, emails and amounts: no access for
-- anon or authenticated users. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.receipt_series (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  prefix TEXT NOT NULL DEFAULT '' CHECK (prefix ~ '^[A-Za-z-]{0,12}$'),
  next_number INTEGER NOT NULL CHECK (next_number > 0),
  width SMALLINT NOT NULL CHECK (width BETWEEN 1 AND 9),
  suffix TEXT NOT NULL DEFAULT '' CHECK (suffix ~ '^[A-Za-z-]{0,12}$'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL UNIQUE CHECK (char_length(receipt_number) BETWEEN 1 AND 40),
  appointment_id BIGINT NOT NULL UNIQUE CHECK (appointment_id > 0),
  client_name TEXT NOT NULL CHECK (char_length(client_name) BETWEEN 1 AND 200),
  client_email TEXT NOT NULL CHECK (char_length(client_email) BETWEEN 3 AND 320),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 300),
  quantity SMALLINT NOT NULL DEFAULT 1 CHECK (quantity > 0),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0 AND amount < 10000),
  therapist_name TEXT NOT NULL CHECK (char_length(therapist_name) BETWEEN 1 AND 200),
  accreditation TEXT CHECK (char_length(accreditation) <= 200),
  session_start TIMESTAMPTZ NOT NULL,
  -- How the amount was found (AmountSource in admin-receipts/logic.ts), or
  -- 'staff' when someone typed it.
  amount_source TEXT NOT NULL CHECK (amount_source ~ '^[a-z_]{1,40}$'),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  issued_by UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  send_count SMALLINT NOT NULL DEFAULT 0 CHECK (send_count >= 0),
  last_resend_id TEXT CHECK (char_length(last_resend_id) <= 100),
  -- A short code, never Resend's message text.
  last_error TEXT CHECK (last_error ~ '^[a-z0-9_]{1,40}$')
);

CREATE INDEX IF NOT EXISTS receipts_session_start_idx ON public.receipts (session_start);

ALTER TABLE public.receipt_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.receipt_series FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.receipts FROM PUBLIC, anon, authenticated;

-- The appointment's receipt: the one already issued, or a new one with the
-- next number. One at a time (advisory lock), so two staff pressing Send
-- together can't issue two numbers for one session or one number twice.
CREATE OR REPLACE FUNCTION public.issue_receipt(
  p_appointment_id BIGINT,
  p_client_name TEXT,
  p_client_email TEXT,
  p_description TEXT,
  p_amount NUMERIC,
  p_therapist_name TEXT,
  p_accreditation TEXT,
  p_session_start TIMESTAMPTZ,
  p_amount_source TEXT,
  p_issued_by UUID
)
RETURNS public.receipts
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  existing public.receipts;
  series public.receipt_series;
  digits TEXT;
  issued public.receipts;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('public.issue_receipt'));

  SELECT * INTO existing FROM public.receipts WHERE appointment_id = p_appointment_id;
  IF FOUND THEN
    RETURN existing;
  END IF;

  SELECT * INTO series FROM public.receipt_series WHERE id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receipt_series_not_set' USING ERRCODE = 'P0001';
  END IF;

  digits := series.next_number::TEXT;
  IF char_length(digits) < series.width THEN
    digits := lpad(digits, series.width, '0');
  END IF;

  UPDATE public.receipt_series SET next_number = next_number + 1 WHERE id;

  INSERT INTO public.receipts (
    receipt_number, appointment_id, client_name, client_email, description,
    amount, therapist_name, accreditation, session_start, amount_source, issued_by
  ) VALUES (
    series.prefix || digits || series.suffix, p_appointment_id, p_client_name, p_client_email, p_description,
    p_amount, p_therapist_name, p_accreditation, p_session_start, p_amount_source, p_issued_by
  )
  RETURNING * INTO issued;

  RETURN issued;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.issue_receipt(BIGINT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_receipt(BIGINT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TIMESTAMPTZ, TEXT, UUID)
  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.receipt_series TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.receipts TO service_role;
