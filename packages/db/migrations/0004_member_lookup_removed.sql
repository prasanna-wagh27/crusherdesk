-- Scenario 52: a removed member (memberships.active = false) must hear `device_revoked`, so the
-- app wipes its local data, instead of an anonymous 403. The lookup now also reports removed
-- memberships, flagged `active`; callers decide. Still only ids and a flag leave the function.
DROP FUNCTION member_accounts(text);
--> statement-breakpoint
CREATE FUNCTION member_accounts(p_auth_user_id text)
  RETURNS TABLE (account_id uuid, user_id uuid, active boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT m.account_id, u.id, m.active
    FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.auth_user_id = p_auth_user_id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION member_accounts(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION member_accounts(text) TO app_user;
