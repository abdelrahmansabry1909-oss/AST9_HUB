-- WARNING: deletes every transfer request and its history. Finished transfers stay finished.
begin;
create or replace function public.enforce_profile_protected_columns()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  -- Admins and trusted backend (service role, no JWT) may change anything.
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'profiles.role may only be changed by an admin';
  end if;

  if new.assigned_coach is distinct from old.assigned_coach then
    raise exception 'profiles.assigned_coach may only be changed by an admin';
  end if;

  if new.current_phase is distinct from old.current_phase
     and current_setting('neucore.allow_phase_change', true) is distinct from 'on' then
    raise exception 'profiles.current_phase may only be changed via set_client_phase()';
  end if;

  return new;
end; $function$;
drop trigger if exists tg_profile_coach_handover on public.profiles;
drop function if exists public.tg_profile_coach_handover();
drop function if exists public.finish_client_transfer(uuid);
drop function if exists public.cancel_client_transfer(uuid);
drop function if exists public.decide_client_transfer(uuid, boolean);
drop function if exists public.request_client_transfer(uuid, text);
drop function if exists public.list_my_transfers();
drop function if exists public.list_transfer_coaches();
drop function if exists public._notify_transfer(uuid, text, text);
drop table if exists public.client_transfer_requests;
commit;
