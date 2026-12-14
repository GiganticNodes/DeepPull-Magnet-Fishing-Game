-- Custom SQL migration of @deeppull/backend (docs/adr/0024-hybrid-supabase.md). It runs before
-- the tables because their row level security policies call public.request_wallet().
--
-- public.request_wallet(): the lowercase Ethereum address of the signed in user, or null.
--
-- Supabase "Sign in with Web3" (https://supabase.com/docs/guides/auth/auth-web3) issues a
-- session whose JWT `sub` claim is the user id (auth.uid()). The wallet is the identity of that
-- user: Supabase Auth stores it in auth.identities with provider = 'web3' and
-- provider_id = 'web3:ethereum:<address as written in the signed EIP-4361 message>' (Supabase
-- Auth source: internal/api/web3.go builds the id from models.Web3Provider = "web3", the chain,
-- and the parsed address; internal/models/identity.go stores it as provider_id). The same
-- address is copied into the JWT's user_metadata.custom_claims.address, but this function does
-- not read user_metadata: a signed in user can rewrite it with supabase.auth.updateUser(), and
-- Supabase warns against using it in policies
-- (https://supabase.com/docs/guides/database/postgres/row-level-security#helper-functions).
-- The identity row can only be created by a verified wallet signature.
--
-- A user with more than one Ethereum identity (possible only with manual identity linking,
-- which config.toml leaves off) gets null, so a row is never shared between two wallets.
create or replace function public.request_wallet()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) = 1 then lower(substring(min(identity.provider_id) from 15)) end
  from auth.identities as identity
  where identity.user_id = auth.uid()
    and identity.provider = 'web3'
    and identity.provider_id ~ '^web3:ethereum:0x[0-9A-Fa-f]{40}$'
$$;
--> statement-breakpoint
comment on function public.request_wallet() is
  'Lowercase Ethereum address of the signed in Web3 user (auth.identities), or null. ADR 0024.';
--> statement-breakpoint
revoke all on function public.request_wallet() from public, anon, authenticated;
--> statement-breakpoint
grant execute on function public.request_wallet() to anon, authenticated, service_role;
