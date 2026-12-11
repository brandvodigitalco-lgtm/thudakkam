-- Single-use values that the Django backend kept in Redis (e.g. admin authenticator challenges).
CREATE TABLE public.api_nonces (
    nonce character varying(64) PRIMARY KEY,
    purpose character varying(40) NOT NULL,
    subject character varying(64) NOT NULL,
    expires_at timestamp with time zone NOT NULL
);
CREATE INDEX api_nonces_expires_at_idx ON public.api_nonces (expires_at);
REVOKE ALL ON public.api_nonces FROM PUBLIC;
