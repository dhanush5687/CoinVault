-- ====================================================================
-- SUPABASE SECURITY HARDENING, RLS GOVERNANCE & ATOMIC LEDGER RPCs
-- Run this idempotent migration in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/uwpnfnwqluxhzlnewcgp/sql
-- ====================================================================

-- 1. Schema Safety & Constraints on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'wallet_balance_non_negative'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT wallet_balance_non_negative CHECK (wallet_balance >= 0);
  END IF;
END $$;

-- 2. Block direct client modifications to wallet_balance and is_admin
-- Only trusted SECURITY DEFINER RPCs (setting app.server_mutation = 'true') or service_role may alter these columns.
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.server_mutation', true) = 'true'
     OR COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.wallet_balance := 0;
    NEW.is_admin := FALSE;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance THEN
      RAISE EXCEPTION 'Direct client modification of wallet_balance is forbidden.';
    END IF;
    IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
      RAISE EXCEPTION 'Direct client modification of is_admin is forbidden.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_sensitive_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_sensitive_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_sensitive_columns();

-- 3. Enable & Lock Down Row-Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    auth.uid() = id
    OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', FALSE)
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.is_admin = TRUE)
  );

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "wallet_transactions_select_own_or_admin" ON public.wallet_transactions;
CREATE POLICY "wallet_transactions_select_own_or_admin"
  ON public.wallet_transactions FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', FALSE)
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.is_admin = TRUE)
  );

-- Lock down admin_user_data & optional daily_bonuses tables if present
DO $$
BEGIN
  IF to_regclass('public.admin_user_data') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.admin_user_data ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "admin_user_data_insert_own" ON public.admin_user_data';
    EXECUTE 'CREATE POLICY "admin_user_data_insert_own" ON public.admin_user_data FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id)';
    EXECUTE 'DROP POLICY IF EXISTS "admin_user_data_admin_select" ON public.admin_user_data';
    EXECUTE 'CREATE POLICY "admin_user_data_admin_select" ON public.admin_user_data FOR SELECT TO authenticated USING (COALESCE((auth.jwt() -> ''app_metadata'' ->> ''role'') = ''admin'', FALSE) OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.is_admin = TRUE))';
  END IF;

  IF to_regclass('public.daily_bonuses') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.daily_bonuses ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "daily_bonuses_own" ON public.daily_bonuses';
    EXECUTE 'CREATE POLICY "daily_bonuses_own" ON public.daily_bonuses FOR SELECT TO authenticated USING (auth.uid() = user_id)';
  END IF;
END $$;

-- 4. Atomic Reward Function (Rate-Limited & Capped)
CREATE OR REPLACE FUNCTION public.reward_user_coins(p_amount INT, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_current_balance INT;
  v_new_balance INT;
  v_recent_count INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_amount <= 0 OR p_amount > 100 THEN
    RAISE EXCEPTION 'Invalid reward amount. Maximum allowed per event is 100 coins.';
  END IF;

  -- Basic burst rate-limit: max 20 reward credits per 60 seconds per user
  SELECT COUNT(*) INTO v_recent_count
  FROM public.wallet_transactions
  WHERE user_id = v_user_id
    AND transaction_type = 'Reward'
    AND created_at > NOW() - INTERVAL '60 seconds';

  IF v_recent_count >= 20 THEN
    RAISE EXCEPTION 'Reward rate limit exceeded. Please wait a moment.';
  END IF;

  SELECT COALESCE(wallet_balance, 0) INTO v_current_balance
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  v_new_balance := v_current_balance + p_amount;

  PERFORM set_config('app.server_mutation', 'true', TRUE);

  UPDATE public.profiles
  SET wallet_balance = v_new_balance,
      updated_at = NOW()
  WHERE id = v_user_id;

  INSERT INTO public.wallet_transactions (
    user_id,
    transaction_type,
    amount,
    balance_after,
    description,
    created_at
  ) VALUES (
    v_user_id,
    'Reward',
    p_amount,
    v_new_balance,
    LEFT(COALESCE(p_reason, 'Reward'), 140),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'new_balance', v_new_balance,
    'added', p_amount
  );
END;
$$;

-- 5. Atomic Quiz Penalty Function
CREATE OR REPLACE FUNCTION public.apply_quiz_penalty(p_amount INT, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_current_balance INT;
  v_new_balance INT;
  v_deduct INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_amount <= 0 OR p_amount > 10 THEN
    RAISE EXCEPTION 'Invalid quiz penalty amount.';
  END IF;

  SELECT COALESCE(wallet_balance, 0) INTO v_current_balance
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  v_new_balance := GREATEST(0, v_current_balance - p_amount);
  v_deduct := v_current_balance - v_new_balance;

  PERFORM set_config('app.server_mutation', 'true', TRUE);

  UPDATE public.profiles
  SET wallet_balance = v_new_balance,
      updated_at = NOW()
  WHERE id = v_user_id;

  INSERT INTO public.wallet_transactions (
    user_id,
    transaction_type,
    amount,
    balance_after,
    description,
    created_at
  ) VALUES (
    v_user_id,
    'Quiz Penalty',
    -v_deduct,
    v_new_balance,
    LEFT(COALESCE(p_reason, 'Quiz Penalty'), 140),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'new_balance', v_new_balance,
    'deducted', v_deduct
  );
END;
$$;

-- 6. Atomic Withdrawal Function (Row Lock FOR UPDATE)
CREATE OR REPLACE FUNCTION public.process_withdrawal(
  p_amount INT,
  p_description TEXT,
  p_metadata JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_current_balance INT;
  v_new_balance INT;
  v_trans_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_amount < 500 THEN
    RAISE EXCEPTION 'Minimum withdrawal is 500 coins.';
  END IF;

  SELECT COALESCE(wallet_balance, 0) INTO v_current_balance
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  IF v_current_balance < p_amount THEN
    RAISE EXCEPTION 'Insufficient balance: Available % coins, requested % coins.', v_current_balance, p_amount;
  END IF;

  v_new_balance := v_current_balance - p_amount;

  PERFORM set_config('app.server_mutation', 'true', TRUE);

  UPDATE public.profiles
  SET wallet_balance = v_new_balance,
      updated_at = NOW()
  WHERE id = v_user_id;

  INSERT INTO public.wallet_transactions (
    user_id,
    transaction_type,
    amount,
    balance_after,
    description,
    metadata,
    created_at
  ) VALUES (
    v_user_id,
    'Withdrawal',
    -p_amount,
    v_new_balance,
    LEFT(COALESCE(p_description, 'Withdrawal'), 200),
    p_metadata,
    NOW()
  )
  RETURNING id INTO v_trans_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'transaction_id', v_trans_id,
    'new_balance', v_new_balance,
    'deducted', p_amount
  );
END;
$$;

-- 7. Server-Verified Admin Balance Adjustment RPC
CREATE OR REPLACE FUNCTION public.admin_adjust_user_balance(
  p_target_user_id UUID,
  p_new_balance INT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_is_admin BOOLEAN := FALSE;
  v_old_balance INT;
  v_delta INT;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  v_is_admin := COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', FALSE);
  IF NOT v_is_admin THEN
    SELECT COALESCE(is_admin, FALSE) INTO v_is_admin
    FROM public.profiles
    WHERE id = v_caller_id;
  END IF;

  IF NOT COALESCE(v_is_admin, FALSE) THEN
    RAISE EXCEPTION 'Forbidden: Admin privileges required.';
  END IF;

  IF p_new_balance < 0 THEN
    RAISE EXCEPTION 'Balance cannot be negative.';
  END IF;

  SELECT COALESCE(wallet_balance, 0) INTO v_old_balance
  FROM public.profiles
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user profile not found.';
  END IF;

  v_delta := p_new_balance - v_old_balance;

  PERFORM set_config('app.server_mutation', 'true', TRUE);

  UPDATE public.profiles
  SET wallet_balance = p_new_balance,
      updated_at = NOW()
  WHERE id = p_target_user_id;

  IF v_delta <> 0 THEN
    INSERT INTO public.wallet_transactions (
      user_id,
      transaction_type,
      amount,
      balance_after,
      description,
      created_at
    ) VALUES (
      p_target_user_id,
      CASE WHEN v_delta > 0 THEN 'Admin Added' ELSE 'Admin Adjusted' END,
      v_delta,
      p_new_balance,
      LEFT(COALESCE(p_reason, 'Admin Adjustment'), 140),
      NOW()
    );
  END IF;

  RETURN jsonb_build_object(
    'success', TRUE,
    'new_balance', p_new_balance,
    'delta', v_delta
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reward_user_coins(INT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_quiz_penalty(INT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_withdrawal(INT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_adjust_user_balance(UUID, INT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.reward_user_coins(INT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_quiz_penalty(INT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_withdrawal(INT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_user_balance(UUID, INT, TEXT) TO authenticated;
