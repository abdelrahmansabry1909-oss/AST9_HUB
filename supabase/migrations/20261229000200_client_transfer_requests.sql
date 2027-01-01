-- Client transfer requests. The client asks; the current coach AND the new coach approve;
-- the current coach finishes. The admin is notified at every stage and approves nothing
-- (unless the admin is one of the two coaches). All writes go through the functions below.
begin;

create table public.client_transfer_requests (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.profiles(id) on delete cascade,
  from_coach_id   uuid not null references public.profiles(id) on delete cascade,
  to_coach_id     uuid not null references public.profiles(id) on delete cascade,
  recommended_by  text check (char_length(recommended_by) <= 80),
  from_approved_at timestamptz,
  to_approved_at   timestamptz,
  status          text not null default 'pending'
                  check (status in ('pending','approved','completed','declined','cancelled')),
  created_at      timestamptz not null default now(),
  closed_at       timestamptz,
  check (from_coach_id <> to_coach_id)
);
create unique index client_transfer_one_open on public.client_transfer_requests (client_id)
  where status in ('pending','approved');
create index client_transfer_from on public.client_transfer_requests (from_coach_id);
create index client_transfer_to on public.client_transfer_requests (to_coach_id);

alter table public.client_transfer_requests enable row level security;
revoke all on public.client_transfer_requests from anon, authenticated;

-- One notice per person. Actor = recipient satisfies notify()'s pairing check.
create or replace function public._notify_transfer(p_id uuid, p_title text, p_body text)
returns void
language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_who uuid;
begin
  select * into r from client_transfer_requests where id = p_id;
  for v_who in
    select r.client_id union select r.from_coach_id union select r.to_coach_id
    union select id from profiles where role = 'admin'
  loop
    perform public.notify(
      p_recipient_id => v_who, p_type => 'client_transfer',
      p_title => p_title, p_body => p_body,
      p_link_section => case when v_who = r.client_id then 'client-coach' else 'community' end,
      p_link_params => jsonb_build_object('transfer_id', p_id, 'tab', 'comm-referrals'),
      p_data => jsonb_build_object('transfer_id', p_id),
      p_actor_id => v_who);
  end loop;
end; $function$;

create or replace function public.list_transfer_coaches()
returns table (id uuid, full_name text)
language sql stable security definer set search_path to 'public' as $function$
  select p.id, coalesce(p.full_name, 'Coach') from profiles p
   where auth.uid() is not null and p.role in ('coach','admin')
     and p.id is distinct from (select assigned_coach from profiles where profiles.id = auth.uid())
   order by 2;
$function$;

create or replace function public.list_my_transfers()
returns table (id uuid, client_id uuid, client_name text, from_coach_id uuid, from_name text,
               to_coach_id uuid, to_name text, recommended_by text, status text,
               from_approved_at timestamptz, to_approved_at timestamptz,
               created_at timestamptz, closed_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select r.id, r.client_id, coalesce(c.full_name, c.email), r.from_coach_id, f.full_name,
         r.to_coach_id, t.full_name, r.recommended_by, r.status,
         r.from_approved_at, r.to_approved_at, r.created_at, r.closed_at
    from client_transfer_requests r
    join profiles c on c.id = r.client_id
    join profiles f on f.id = r.from_coach_id
    join profiles t on t.id = r.to_coach_id
   where auth.uid() in (r.client_id, r.from_coach_id, r.to_coach_id) or public.is_admin()
   order by r.created_at desc;
$function$;

create or replace function public.request_client_transfer(p_to_coach uuid, p_recommended_by text default null)
returns uuid
language plpgsql security definer set search_path to 'public' as $function$
declare v_uid uuid := auth.uid(); v_from uuid; v_name text; v_to_name text; v_id uuid;
begin
  select assigned_coach, coalesce(full_name, email) into v_from, v_name
    from profiles where id = v_uid and role = 'client';
  if not found then raise exception 'Only a client can request a transfer' using errcode = '42501'; end if;
  if v_from is null then raise exception 'You do not have a coach to transfer from'; end if;
  select full_name into v_to_name from profiles where id = p_to_coach and role in ('coach','admin');
  if not found then raise exception 'Choose a coach'; end if;
  if p_to_coach = v_from then raise exception 'That is already your coach'; end if;
  begin
    insert into client_transfer_requests (client_id, from_coach_id, to_coach_id, recommended_by)
    values (v_uid, v_from, p_to_coach, nullif(btrim(p_recommended_by), ''))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'You already have an open transfer request';
  end;
  perform public._notify_transfer(v_id, 'Transfer requested',
    coalesce(v_name,'A client') || ' asked to move to ' || coalesce(v_to_name,'another coach') || '.');
  return v_id;
end; $function$;

create or replace function public.decide_client_transfer(p_id uuid, p_approve boolean)
returns text
language plpgsql security definer set search_path to 'public' as $function$
declare v_uid uuid := auth.uid(); r client_transfer_requests; v_name text; v_status text;
begin
  select * into r from client_transfer_requests where id = p_id for update;
  if not found or v_uid not in (r.from_coach_id, r.to_coach_id) or not public.is_coach_or_admin() then
    raise exception 'Not your transfer request' using errcode = '42501';
  end if;
  if r.status not in ('pending','approved') then raise exception 'This request is already closed'; end if;
  select coalesce(full_name, 'A coach') into v_name from profiles where id = v_uid;

  if not p_approve then
    update client_transfer_requests set status = 'declined', closed_at = now() where id = p_id;
    perform public._notify_transfer(p_id, 'Transfer declined', v_name || ' declined the transfer.');
    return 'declined';
  end if;

  if (v_uid = r.from_coach_id and r.from_approved_at is not null)
     or (v_uid = r.to_coach_id and r.to_approved_at is not null) then
    return r.status;
  end if;
  -- coach_slot_status allows only the coach themselves or an admin, so check as the new coach.
  if v_uid = r.to_coach_id and (public.coach_slot_status(v_uid)->>'remaining') = '0' then
    raise exception 'Your plan has no free client place';
  end if;

  update client_transfer_requests set
    from_approved_at = case when v_uid = from_coach_id then now() else from_approved_at end,
    to_approved_at   = case when v_uid = to_coach_id then now() else to_approved_at end
   where id = p_id;
  update client_transfer_requests set status = 'approved'
   where id = p_id and from_approved_at is not null and to_approved_at is not null;
  select status into v_status from client_transfer_requests where id = p_id;
  perform public._notify_transfer(p_id,
    case v_status when 'approved' then 'Transfer approved by both coaches' else 'Transfer approved by one coach' end,
    case v_status when 'approved' then 'The current coach can now finish the transfer.'
                  else v_name || ' approved. Waiting for the other coach.' end);
  return v_status;
end; $function$;

create or replace function public.cancel_client_transfer(p_id uuid)
returns void
language plpgsql security definer set search_path to 'public' as $function$
begin
  update client_transfer_requests set status = 'cancelled', closed_at = now()
   where id = p_id and client_id = auth.uid() and status in ('pending','approved');
  if not found then raise exception 'No open request to cancel' using errcode = '42501'; end if;
  perform public._notify_transfer(p_id, 'Transfer cancelled', 'The client cancelled the request.');
end; $function$;

create or replace function public.finish_client_transfer(p_id uuid)
returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_uid uuid := auth.uid(); r client_transfer_requests; v_current uuid; v_used int; v_limit int;
begin
  select * into r from client_transfer_requests where id = p_id for update;
  if not found or v_uid is distinct from r.from_coach_id or not public.is_coach_or_admin() then
    raise exception 'Only the current coach can finish this transfer' using errcode = '42501';
  end if;
  if r.status <> 'approved' or r.from_approved_at is null or r.to_approved_at is null then
    raise exception 'Both coaches must approve first';
  end if;
  select assigned_coach into v_current from profiles where id = r.client_id and role = 'client' for update;
  if v_current is distinct from r.from_coach_id then
    raise exception 'The client''s coach changed since this request. Ask the client to send a new one.';
  end if;
  -- Serialise finishes into the same coach so the plan limit cannot be passed twice.
  perform 1 from profiles where id = r.to_coach_id and role in ('coach','admin') for update;
  if not found then raise exception 'The new coach is no longer a coach'; end if;
  if (select role from profiles where id = r.to_coach_id) <> 'admin' then
    select case when current_period_end < now() then 1 else client_limit end into v_limit
      from coach_subscriptions where coach_id = r.to_coach_id;
    if not found then v_limit := 1; end if;
    select count(*) into v_used from profiles where assigned_coach = r.to_coach_id and role = 'client';
    if v_limit is not null and v_used >= v_limit then
      raise exception 'The new coach''s plan has no free client place';
    end if;
  end if;

  perform set_config('neucore.allow_coach_transfer', 'on', true);
  update profiles set assigned_coach = r.to_coach_id where id = r.client_id;
  perform set_config('neucore.allow_coach_transfer', 'off', true);

  -- Live items moved in tg_profile_coach_handover. Past records keep their author.
  update client_transfer_requests set status = 'completed', closed_at = now() where id = p_id;
  perform public._notify_transfer(p_id, 'Transfer finished', 'The records are now with the new coach.');
end; $function$;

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

  if new.assigned_coach is distinct from old.assigned_coach
     and current_setting('neucore.allow_coach_transfer', true) is distinct from 'on' then
    raise exception 'profiles.assigned_coach may only be changed by an admin';
  end if;

  if new.current_phase is distinct from old.current_phase
     and current_setting('neucore.allow_phase_change', true) is distinct from 'on' then
    raise exception 'profiles.current_phase may only be changed via set_client_phase()';
  end if;

  return new;
end; $function$;

revoke all on function public._notify_transfer(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.list_transfer_coaches() from public, anon;
grant execute on function public.list_transfer_coaches() to authenticated;
revoke all on function public.list_my_transfers() from public, anon;
grant execute on function public.list_my_transfers() to authenticated;
revoke all on function public.request_client_transfer(uuid, text) from public, anon;
grant execute on function public.request_client_transfer(uuid, text) to authenticated;
revoke all on function public.decide_client_transfer(uuid, boolean) from public, anon;
grant execute on function public.decide_client_transfer(uuid, boolean) to authenticated;
revoke all on function public.cancel_client_transfer(uuid) from public, anon;
grant execute on function public.cancel_client_transfer(uuid) to authenticated;
revoke all on function public.finish_client_transfer(uuid) from public, anon;
grant execute on function public.finish_client_transfer(uuid) to authenticated;

-- Any change of coach (Finish, or the admin editing the client) hands over what is still live.
create or replace function public.tg_profile_coach_handover()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_id uuid;
begin
  if new.role <> 'client' or new.assigned_coach is not distinct from old.assigned_coach then
    return new;
  end if;

  -- A request made for a previous coach can no longer be finished.
  update client_transfer_requests set status = 'cancelled', closed_at = now()
   where client_id = new.id and status in ('pending','approved')
     and from_coach_id is distinct from new.assigned_coach
  returning id into v_id;
  if v_id is not null and current_setting('neucore.allow_coach_transfer', true) is distinct from 'on' then
    perform public._notify_transfer(v_id, 'Transfer cancelled', 'The client''s coach was changed.');
  end if;

  if new.assigned_coach is not null then
    update rpm_graphs set coach_id = new.assigned_coach where client_id = new.id;
    update exercise_alternative_requests set coach_id = new.assigned_coach
     where client_id = new.id and status = 'pending';
    update appointments set coach_id = new.assigned_coach, meeting_url = null
     where client_id = new.id and status = 'scheduled';
  end if;
  return new;
end; $function$;
revoke all on function public.tg_profile_coach_handover() from public, anon, authenticated, service_role;
drop trigger if exists tg_profile_coach_handover on public.profiles;
create trigger tg_profile_coach_handover after update of assigned_coach on public.profiles
  for each row execute function public.tg_profile_coach_handover();

commit;
