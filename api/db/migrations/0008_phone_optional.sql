-- Members can sign up with only an email address (owner's request, 2026-12-13). The mobile number
-- becomes optional; it stays unique when present (PostgreSQL allows many NULLs under UNIQUE).
-- An account always keeps an email, so there is always somewhere to send a code.
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
