-- While sign-up codes go by email (OTP_CHANNEL=email, until the WhatsApp sender is set up), a new
-- member's mobile number is not yet proven. phone_verified_at stays NULL until their first sign-in
-- with a phone code, which sets it.
ALTER TABLE users ALTER COLUMN phone_verified_at DROP NOT NULL;
