-- 022: second direct line of a conseiller (users."phoneNumber2").
-- Additive, with a default: the previous version of the app is not affected.
-- MUST be applied BEFORE the code that uses it is deployed: every read of `users`
-- (sign-in included) selects this column.
ALTER TABLE public."users" ADD COLUMN IF NOT EXISTS "phoneNumber2" TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS "users_phoneNumber2_idx" ON public."users"("phoneNumber2");
