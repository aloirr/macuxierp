-- 0136 — Concede privilégio CONNECT no banco atual ao papel dedicado `macuxierp_mail` (ADR 0029).
-- Em produção (DBaaS), `REVOKE CONNECT ON DATABASE ... FROM PUBLIC` exige concessão explícita de CONNECT
-- para cada papel com LOGIN (como feito em `0001_base.sql` e `0126_plataforma_superadmin_totp.sql`).
-- Aditiva e reexecutável; serializada por advisory lock por banco para evitar corrida em pg_database.

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('macuxierp.0136.mail_grant_connect:' || current_database()));
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO macuxierp_mail', current_database());
END $$;
