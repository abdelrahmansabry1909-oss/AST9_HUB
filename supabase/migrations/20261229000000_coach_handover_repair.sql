-- Handover repair: notifications and coach_name follow the client's CURRENT coach.
-- Before this, any change of assigned_coach broke phase submissions and request replies,
-- because notify() refuses an actor or recipient who is no longer a coach/client pair.
begin;

create or replace function public.tg_phase_subm_notify_coach()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_coach uuid; v_client_name text;
begin
  -- An unassigned client has nobody to tell; the graph's author may be a previous coach.
  select assigned_coach into v_coach from profiles where id = new.client_id;
  if v_coach is null then return new; end if;
  if not public._profile_exists(v_coach) then return new; end if;
  select coalesce(full_name, email) into v_client_name from profiles where id = new.client_id;
  perform public.notify(
    p_recipient_id => v_coach, p_type => 'rpm_approval_pending',
    p_title => 'Phase submission awaiting review',
    p_body => coalesce(v_client_name,'A client') || ' submitted a phase for your approval.',
    p_link_section => 'rpm-approvals',
    p_link_params => jsonb_build_object('submission_id', new.id, 'client_id', new.client_id),
    p_severity => 'warning',
    p_data => jsonb_build_object('submission_id', new.id, 'graph_id', new.graph_id),
    p_actor_id => new.client_id);
  return new;
end; $function$;

create or replace function public.tg_phase_subm_notify_client()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_coach uuid;
begin
  if new.status = old.status then return new; end if;
  if new.status not in ('approved','rejected','modified') then return new; end if;
  if not public._profile_exists(new.client_id) then return new; end if;
  select coalesce(p.assigned_coach, g.coach_id) into v_coach
    from rpm_graphs g join profiles p on p.id = new.client_id
   where g.id = new.graph_id;
  perform public.notify(
    p_recipient_id => new.client_id, p_type => 'rpm_approval_decided',
    p_title => case new.status
                  when 'approved' then 'Phase approved — you can advance'
                  when 'modified' then 'Phase needs modification'
                  else 'Phase rejected — see notes' end,
    p_body => new.coach_note,
    p_link_section => 'my-graph',
    p_link_params => jsonb_build_object('submission_id', new.id, 'graph_id', new.graph_id),
    p_severity => case new.status when 'approved' then 'info' else 'warning' end,
    p_data => jsonb_build_object('submission_id', new.id, 'status', new.status),
    p_actor_id => v_coach);
  return new;
end; $function$;

create or replace function public.tg_aer_notify_client()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_sub_name text;
  v_body     text;
begin
  if new.status = old.status then return new; end if;
  if new.status not in ('addressed','declined') then return new; end if;
  if not public._profile_exists(new.client_id) then return new; end if;

  if new.status = 'addressed' and new.substitute_exercise_id is not null then
    select name into v_sub_name from exercises where id = new.substitute_exercise_id;
    v_body := 'Your coach replaced ' || new.exercise_name
              || ' with ' || coalesce(v_sub_name, 'a new exercise')
              || case when new.coach_response is not null and length(new.coach_response) > 0
                      then ' — ' || new.coach_response else '.' end;
  else
    v_body := coalesce(new.coach_response, 'See details for next steps.');
  end if;

  perform public.notify(
    p_recipient_id => new.client_id,
    p_type         => 'alt_exercise_decided',
    p_title        => case when new.status = 'addressed'
                           then 'Your alternative exercise was addressed'
                           else 'Your alternative request was declined' end,
    p_body         => v_body,
    p_link_section => 'my-program',
    p_link_params  => jsonb_build_object('request_id', new.id, 'substitute_exercise_id', new.substitute_exercise_id),
    p_severity     => case when new.status = 'addressed' then 'info' else 'warning' end,
    p_data         => jsonb_build_object('request_id', new.id, 'status', new.status, 'substitute_exercise_id', new.substitute_exercise_id),
    p_actor_id     => coalesce((select assigned_coach from profiles where id = new.client_id), new.coach_id));
  return new;
end; $function$;

create or replace function public.tg_profile_coach_name()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  new.coach_name := (select full_name from profiles where id = new.assigned_coach);
  return new;
end; $function$;
revoke all on function public.tg_profile_coach_name() from public, anon, authenticated, service_role;

drop trigger if exists tg_profile_coach_name on public.profiles;
create trigger tg_profile_coach_name before insert or update of assigned_coach on public.profiles
  for each row execute function public.tg_profile_coach_name();

update public.profiles c set coach_name = p.full_name
  from public.profiles p
 where p.id = c.assigned_coach and c.coach_name is distinct from p.full_name;

-- An app tab left open may still send the previous coach; the server decides.
create or replace function public.tg_aer_set_coach()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  new.coach_id := coalesce((select assigned_coach from profiles where id = new.client_id), new.coach_id);
  return new;
end; $function$;
revoke all on function public.tg_aer_set_coach() from public, anon, authenticated, service_role;
drop trigger if exists tg_aer_set_coach on public.exercise_alternative_requests;
create trigger tg_aer_set_coach before insert on public.exercise_alternative_requests
  for each row execute function public.tg_aer_set_coach();

commit;
