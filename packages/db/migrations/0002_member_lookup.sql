-- Session → tenant lookup. memberships is under RLS, so before app.account_id is known the
-- API cannot read it. This definer function returns only the account ids (and our user id)
-- of active memberships for one Better Auth user; the API then opens a tenant transaction.
CREATE FUNCTION member_accounts(p_auth_user_id text)
  RETURNS TABLE (account_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT m.account_id, u.id
    FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.auth_user_id = p_auth_user_id AND m.active
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION member_accounts(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION member_accounts(text) TO app_user;
