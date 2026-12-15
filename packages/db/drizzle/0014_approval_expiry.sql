-- Approvals expire, and spending one is bound to who asked and to the branch.
-- A granted approval carries `expires_at`, stamped when it is granted. A row
-- granted before this migration has none, so the function below counts it from
-- `decided_at`, the same 24 hours the application uses. Every statement is safe
-- to run twice.
ALTER TABLE "approvals" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
--> statement-breakpoint
-- The old three-argument function is replaced, not overloaded: leaving it
-- callable would keep the unbound way of spending an approval.
DROP FUNCTION IF EXISTS graft_consume_approval(uuid, text, text);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION graft_consume_approval(
  p_id uuid,
  p_function_name text,
  p_input_canonical text,
  p_requested_by_id text,
  p_branch_id text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row approvals%ROWTYPE;
  v_expires timestamptz;
BEGIN
  UPDATE approvals
     SET status = 'consumed'
   WHERE id = p_id
     AND status = 'approved'
     AND function_name = p_function_name
     AND input_canonical = p_input_canonical
     AND requested_by_id = p_requested_by_id
     AND branch_id = p_branch_id
     AND COALESCE(expires_at, decided_at + interval '24 hours') > now();
  IF FOUND THEN
    RETURN 'ok';
  END IF;
  -- Refused: report why (diagnostics only; the UPDATE above is the sole
  -- authority on whether execution proceeds).
  SELECT * INTO v_row FROM approvals WHERE id = p_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_row.status = 'pending' THEN RETURN 'pending'; END IF;
  IF v_row.status = 'denied' THEN RETURN 'denied'; END IF;
  IF v_row.status = 'consumed' THEN RETURN 'already_consumed'; END IF;
  v_expires := COALESCE(v_row.expires_at, v_row.decided_at + interval '24 hours');
  IF v_expires IS NULL OR v_expires <= now() THEN RETURN 'expired'; END IF;
  RETURN 'mismatch';
END;
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION graft_consume_approval(uuid, text, text, text, text) TO PUBLIC;
