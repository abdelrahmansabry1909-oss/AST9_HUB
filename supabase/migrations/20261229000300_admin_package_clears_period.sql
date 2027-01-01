-- Assigning a package never cleared an expired paid period, so the coach stayed at
-- one client place. Admin-granted packages never expire (20260805000000).
begin;

create or replace function public.admin_set_coach_package(p_coach_id uuid, p_package_key text,
    p_custom_qty integer default null, p_notes text default null,
    p_billing_interval text default 'monthly')
  returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_actor uuid := auth.uid(); v_role text; v_limit int; v_id uuid;
begin
  if not public.is_admin() then raise exception 'permission denied: admin only'; end if;
  if p_billing_interval not in ('monthly','annual') then
    raise exception 'billing_interval must be monthly or annual'; end if;
  select role into v_role from profiles where id = p_coach_id;
  if v_role is null or v_role not in ('coach','admin') then
    raise exception 'target must be a coach or admin'; end if;
  if p_package_key = 'custom' then
    if p_custom_qty is null or p_custom_qty < 60 then
      raise exception 'custom package requires custom_qty >= 60'; end if;
    v_limit := p_custom_qty;
  else
    v_limit := case p_package_key
      when 'free' then 1 when 'starter' then 5 when 'growth' then 10
      when 'pro' then 20 when 'scale' then 50 else null end;
    if v_limit is null then raise exception 'unknown package_key: %', p_package_key; end if;
  end if;
  insert into coach_subscriptions
    (coach_id, package_key, client_limit, custom_qty, status, notes, created_by, billing_interval)
  values (p_coach_id, p_package_key, v_limit,
     case when p_package_key = 'custom' then p_custom_qty else null end,
     'active', p_notes, v_actor, p_billing_interval)
  on conflict (coach_id) do update
    set package_key = excluded.package_key, client_limit = excluded.client_limit,
        custom_qty = excluded.custom_qty, status = 'active',
        notes = excluded.notes, created_by = excluded.created_by,
        billing_interval = excluded.billing_interval,
        -- An admin grant has no paid period, so a lapsed end date must not survive it.
        current_period_end = null, updated_at = now()
  returning id into v_id;
  return v_id;
end; $function$;

commit;
