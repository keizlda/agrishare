-- Choose the unit (bags, kg, or a new one) for commodities and distributions (Dec 11, 2026).
--
-- * units: the Units list (Settings → Lists → Units), each with a "whole
--   numbers only" switch. Seeded: kg, bags, pieces, sets, heads, sacks,
--   liters. MAO users add a unit from the commodity form ("+ Add new unit");
--   only the Super Admin renames or deletes (in Settings), and a unit a
--   commodity or a distribution uses can't be deleted.
-- * commodities.unit_id: the commodity's unit (the text `unit` follows its
--   name, for older readers). Existing commodities keep their unit (kg →
--   kg, pc → pieces, set → sets, head → heads).
-- * distribution_event_items.unit_id / distribution_claims.unit_id: the unit
--   a distribution is given in (default: the commodity's), e.g. Urea in bags
--   or in kg. The per-hectare rate is in that unit ("2 bags / ha"); a unit
--   other than the commodity's needs the rate typed for that distribution
--   (no conversion), or an equal split.
-- * Whole-numbers-only units round each farmer's computed quantity to the
--   nearest whole number (halves up), and any farmer with a farm size gets
--   at least 1. Equal splits give whole shares (the rest one by one).
-- * Notifications and the Activity Log say the unit actually used.

create table if not exists public.units (
  id bigint generated always as identity primary key,
  name text not null check (btrim(name) <> '' and length(name) <= 30),
  whole_numbers boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists units_name_key on public.units (lower(btrim(name)));
alter table public.units enable row level security;
grant select, insert, update, delete on public.units to authenticated;
drop policy if exists "units: signed-in users read" on public.units;
create policy "units: signed-in users read" on public.units for select using (auth.uid() is not null);
-- A new unit from the commodity form (any MAO user); renaming and deleting
-- in Settings → Lists (the Super Admin).
drop policy if exists "units: MAO adds" on public.units;
create policy "units: MAO adds" on public.units for insert with check (public.current_role() = 'mao_admin' and is_active);
drop policy if exists "units: Super Admin edits" on public.units;
create policy "units: Super Admin edits" on public.units for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "units: Super Admin deletes" on public.units;
create policy "units: Super Admin deletes" on public.units for delete using (public.is_super_admin());

insert into public.units (name, whole_numbers) values
  ('kg', false), ('bags', true), ('pieces', true), ('sets', true), ('heads', true), ('sacks', true), ('liters', false)
on conflict do nothing;

-- The unit an older text unit stands for (kg, pc → pieces, set → sets …);
-- one that isn't on the list yet is added.
create or replace function public.unit_id_for(p_text text)
returns bigint
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_key text := lower(regexp_replace(btrim(coalesce(p_text, '')), '\.$', ''));
  v_name text;
  v_id bigint;
begin
  v_name := case
    when v_key in ('', 'kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms') then 'kg'
    when v_key in ('pc', 'pcs', 'piece', 'pieces') then 'pieces'
    when v_key in ('set', 'sets') then 'sets'
    when v_key in ('head', 'heads') then 'heads'
    when v_key in ('bag', 'bags') then 'bags'
    when v_key in ('sack', 'sacks') then 'sacks'
    when v_key in ('l', 'liter', 'liters', 'litre', 'litres') then 'liters'
    else btrim(p_text)
  end;
  select id into v_id from public.units where lower(btrim(name)) = lower(v_name);
  if v_id is null then
    -- Only the MAO (or the server itself) adds a unit this way.
    if auth.uid() is not null and public.current_role() is distinct from 'mao_admin' then
      raise exception 'Choose the unit from the list.';
    end if;
    insert into public.units (name, whole_numbers)
    values (v_name, v_key = any (array['unit', 'units', 'pack', 'packs']))
    returning id into v_id;
  end if;
  return v_id;
end;
$function$;
revoke execute on function public.unit_id_for(text) from anon, public;
grant execute on function public.unit_id_for(text) to authenticated;

-- Whole numbers only? The Units list decides (older text units still work).
create or replace function public.is_whole_unit(p_unit text)
returns boolean
language sql
stable
set search_path = public
as $function$
  select coalesce(
    (select u.whole_numbers from public.units u where lower(btrim(u.name)) = lower(regexp_replace(btrim(coalesce(p_unit, '')), '\.$', ''))),
    lower(regexp_replace(btrim(coalesce(p_unit, '')), '\.$', '')) = any (array[
      'set', 'sets', 'pc', 'pcs', 'piece', 'pieces', 'head', 'heads',
      'bag', 'bags', 'sack', 'sacks', 'unit', 'units', 'pack', 'packs'
    ])
  )
$function$;

-- A unit's whole-number rule applied to a computed quantity: nearest whole
-- number (halves up), at least 1 for a farmer with a farm size.
create or replace function public.unit_quantity(p_size numeric, p_rate numeric, p_whole boolean)
returns numeric
language sql
immutable
as $$
  select case
    when p_rate is null then null
    when p_whole then greatest(case when coalesce(p_size, 0) > 0 then 1 else 0 end, round(coalesce(p_size, 0) * p_rate, 0))
    else round(coalesce(p_size, 0) * p_rate, 2)
  end
$$;

alter table public.commodities add column if not exists unit_id bigint references public.units(id);
alter table public.distribution_event_items add column if not exists unit_id bigint references public.units(id);
alter table public.distribution_claims add column if not exists unit_id bigint references public.units(id);
create index if not exists commodities_unit_id_idx on public.commodities (unit_id);
create index if not exists distribution_event_items_unit_id_idx on public.distribution_event_items (unit_id);
create index if not exists distribution_claims_unit_id_idx on public.distribution_claims (unit_id);
comment on column public.distribution_claims.rate_kg_per_ha is 'The per-hectare rate this quantity was computed with, in the claim''s unit (unit_id), not always kg.';

-- Existing records keep their unit.
alter table public.commodities disable trigger commodity_rate_guard;
alter table public.commodities disable trigger audit_commodities;
alter table public.commodities disable trigger log_commodity_rate_change;
update public.commodities set unit_id = public.unit_id_for(unit) where unit_id is null;
update public.commodities c set unit = u.name from public.units u where u.id = c.unit_id and c.unit is distinct from u.name;
alter table public.commodities enable trigger commodity_rate_guard;
alter table public.commodities enable trigger audit_commodities;
alter table public.commodities enable trigger log_commodity_rate_change;

-- A data fill, not an edit: no Activity Log entry per row either.
alter table public.distribution_event_items disable trigger check_whole_unit_quantity;
alter table public.distribution_event_items disable trigger audit_distribution_event_items;
update public.distribution_event_items i set unit_id = c.unit_id from public.commodities c where c.commodity_id = i.commodity_id and i.unit_id is null;
alter table public.distribution_event_items enable trigger check_whole_unit_quantity;
alter table public.distribution_event_items enable trigger audit_distribution_event_items;
alter table public.distribution_claims disable trigger check_whole_unit_quantity;
alter table public.distribution_claims disable trigger audit_distribution_claims;
update public.distribution_claims d set unit_id = coalesce(
  (select i.unit_id from public.distribution_event_items i where i.event_id = d.event_id and i.commodity_id = d.commodity_id limit 1),
  (select c.unit_id from public.commodities c where c.commodity_id = d.commodity_id))
where d.unit_id is null;
alter table public.distribution_claims enable trigger check_whole_unit_quantity;
alter table public.distribution_claims enable trigger audit_distribution_claims;

-- "5 bags of Urea" — the claim's own unit.
create or replace function public.distribution_claim_item_text(p_quantity numeric, p_commodity_id bigint, p_unit_id bigint)
returns text
language sql
stable security definer
set search_path = public
as $function$
  select trim_scale(p_quantity)::text || ' ' || coalesce(u.name, m.unit, 'kg') || ' of ' || coalesce(m.name, 'items')
  from (select 1) one
  left join public.commodities m on m.commodity_id = p_commodity_id
  left join public.units u on u.id = p_unit_id
$function$;

-- Commodities: any unit from the list; a rate per hectare in that unit.
create or replace function public.commodity_rate_guard()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  v_unit text;
begin
  if new.unit_id is null then
    new.unit_id := public.unit_id_for(coalesce(nullif(btrim(coalesce(new.unit, '')), ''), 'kg'));
  end if;
  select name into v_unit from public.units u
  where u.id = new.unit_id and (u.is_active or (tg_op = 'UPDATE' and u.id = old.unit_id));
  if v_unit is null then
    raise exception 'Choose the unit from the list.';
  end if;
  new.unit := v_unit;
  new.name := btrim(coalesce(new.name, ''));
  if new.name = '' then
    raise exception 'Enter the commodity name.';
  end if;
  if new.allocation_per_hectare is not null then
    if new.allocation_per_hectare <= 0 or new.allocation_per_hectare > 1000 then
      raise exception 'Enter an allocation above 0 and up to 1,000 % per hectare, or leave it blank.', v_unit;
    end if;
  end if;
  if tg_op = 'INSERT' and new.allocation_per_hectare is not null
     or tg_op = 'UPDATE' and (new.allocation_per_hectare is distinct from old.allocation_per_hectare or new.unit_id is distinct from old.unit_id) then
    new.rate_updated_at := now();
    new.rate_updated_by := auth.uid();
  elsif tg_op = 'UPDATE' then
    new.rate_updated_at := old.rate_updated_at;
    new.rate_updated_by := old.rate_updated_by;
  end if;
  return new;
end;
$function$;

create or replace function public.log_commodity_rate_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_role public.user_role;
  v_summary text;
  v_actor text;
  fmt text := 'FM999,990.00';
begin
  if new.allocation_per_hectare is not distinct from old.allocation_per_hectare and new.unit_id is not distinct from old.unit_id then
    return new;
  end if;
  select role, full_name into v_role, v_actor from public.profiles where id = auth.uid();
  v_summary := new.name || ': allocation '
    || coalesce(to_char(old.allocation_per_hectare, fmt) || ' ' || old.unit || '/ha', 'not set') || ' → '
    || coalesce(to_char(new.allocation_per_hectare, fmt) || ' ' || new.unit || '/ha', 'not set')
    || coalesce(' (by ' || v_actor || ')', '');
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details)
  values (auth.uid(), v_role, 'commodities', 'update', new.commodity_id::text, v_summary,
          jsonb_build_object('old', jsonb_build_object('allocation_per_hectare', old.allocation_per_hectare, 'unit', old.unit),
                             'new', jsonb_build_object('allocation_per_hectare', new.allocation_per_hectare, 'unit', new.unit)),
          to_jsonb(new));
  return new;
end;
$function$;

-- Whole numbers for a whole-numbers-only unit: the claim's / item's own unit.
create or replace function public.check_whole_unit_quantity()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  v_qty numeric := (to_jsonb(new) ->> tg_argv[0])::numeric;
  v_unit text;
begin
  if v_qty is null or v_qty = trunc(v_qty) then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and v_qty = (to_jsonb(old) ->> tg_argv[0])::numeric
     and new.commodity_id is not distinct from old.commodity_id
     and (to_jsonb(new) ->> 'unit_id') is not distinct from (to_jsonb(old) ->> 'unit_id') then
    return new;
  end if;
  -- Saving a distribution re-writes every tagged farmer with INSERT … ON
  -- CONFLICT, which runs this as an insert even for a farmer whose saved
  -- quantity isn't changing: that one is left alone too.
  if tg_op = 'INSERT' and tg_table_name = 'distribution_claims' then
    if exists (
      select 1 from public.distribution_claims c
      where c.event_id = (to_jsonb(new) ->> 'event_id')::bigint
        and c.commodity_id = new.commodity_id
        and c.farmer_id = (to_jsonb(new) ->> 'farmer_id')::bigint
        and c.quantity_received = v_qty
        and c.unit_id is not distinct from nullif(to_jsonb(new) ->> 'unit_id', '')::bigint
    ) then
      return new;
    end if;
  end if;
  v_unit := coalesce(
    (select u.name from public.units u where u.id = nullif(to_jsonb(new) ->> 'unit_id', '')::bigint),
    (select unit from public.commodities where commodity_id = new.commodity_id));
  if public.is_whole_unit(v_unit) then
    raise exception 'Enter whole numbers for %: it can''t be split.', v_unit;
  end if;
  return new;
end;
$function$;

-- The suggested quantity for a request (the commodity's unit and rate).
create or replace function public.commodity_allocation(p_commodity_id bigint, p_farm_size numeric)
returns numeric
language sql
stable
set search_path = public
as $function$
  select case
    when c.allocation_per_hectare is null or p_farm_size is null then null
    when public.is_whole_unit(c.unit) then
      least(public.unit_quantity(p_farm_size, c.allocation_per_hectare, true),
            coalesce(floor(c.max_per_farmer), public.unit_quantity(p_farm_size, c.allocation_per_hectare, true)))
    else round(least(p_farm_size * c.allocation_per_hectare, coalesce(c.max_per_farmer, p_farm_size * c.allocation_per_hectare)), 2)
  end
  from public.commodities c
  where c.commodity_id = p_commodity_id
$function$;

drop trigger if exists audit_units on public.units;
create trigger audit_units after insert or update or delete on public.units for each row execute function public.log_audit_event();

-- ---- Notifications: the unit actually used ----
CREATE OR REPLACE FUNCTION public.notify_distribution_claim_tagged()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  farmer_profile uuid;
  ev record;
begin
  if new.notified_at is not null then
    return new;
  end if;

  select status, program_name, event_date, venue into ev
    from public.distribution_events where event_id = new.event_id;

  select profile_id into farmer_profile from public.farmers where farmer_id = new.farmer_id;

  if ev.status = 'completed' then
    perform public.notify_user(
      farmer_profile, 'distribution', 'You received a distribution',
      'You received ' || public.distribution_claim_item_text(new.quantity_received, new.commodity_id, new.unit_id)
        || ' from ' || coalesce(ev.program_name, 'a distribution') || '.',
      '/my-distributions'
    );
    update public.distribution_claims set received_notified_at = now() where claim_id = new.claim_id;
  elsif ev.status = 'ongoing' then
    perform public.notify_user(
      farmer_profile, 'distribution', 'You''re listed in an upcoming distribution',
      'You''re included in the upcoming ' || coalesce(nullif(trim(ev.program_name), ''), 'distribution')
        || coalesce(' on ' || to_char(ev.event_date, 'FMMonth FMDD, YYYY'), '')
        || coalesce(' at ' || nullif(trim(ev.venue), ''), '') || '.',
      '/my-distributions'
    );
  end if;

  update public.distribution_claims set notified_at = now() where claim_id = new.claim_id;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_distribution_received()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    insert into public.user_notifications (user_id, type, title, message, link)
    select f.profile_id, 'distribution', 'You received a distribution',
           'You received '
             || string_agg(public.distribution_claim_item_text(c.quantity_received, c.commodity_id, c.unit_id), ', ' order by c.claim_id)
             || ' from ' || coalesce(new.program_name, 'a distribution') || '.',
           '/my-distributions'
    from public.distribution_claims c
    join public.farmers f on f.farmer_id = c.farmer_id
    where c.event_id = new.event_id and c.received_notified_at is null and f.profile_id is not null
    group by f.profile_id;

    update public.distribution_claims
    set received_notified_at = now()
    where event_id = new.event_id and received_notified_at is null;
  end if;
  return new;
end;
$function$;

-- ---- save_distribution: the distribution's unit (default the commodity's) ----
CREATE OR REPLACE FUNCTION public.save_distribution(p_event_id bigint, p_event jsonb, p_item_id bigint, p_commodity_id bigint, p_quantity numeric, p_beneficiaries jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id bigint;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_date date := nullif(p_event ->> 'event_date', '')::date;
  v_status public.distribution_status := nullif(p_event ->> 'status', '')::public.distribution_status;
  v_tagged int := coalesce(jsonb_array_length(p_beneficiaries), 0);
  v_total numeric;
  v_alloc numeric := nullif(p_event ->> 'allocation_kg', '')::numeric;
  v_old public.distribution_events%rowtype;
  v_old_commodity bigint;
  v_unit_id bigint;
  v_unit text;
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can record distributions.';
  end if;
  -- A new distribution always starts Ongoing; the MAO Admin marks it
  -- Completed afterwards (status badge or Edit).
  if p_event_id is null then
    v_status := 'ongoing';
  end if;
  if btrim(coalesce(p_event ->> 'program_name', '')) = '' then
    raise exception 'Program name is required.';
  end if;
  if not exists (select 1 from public.commodities where commodity_id = p_commodity_id) then
    raise exception 'Choose a commodity for this distribution.';
  end if;
  -- The unit the distribution is given in: chosen in the form, else the
  -- saved one, else the commodity's.
  v_unit_id := coalesce(nullif(p_event ->> 'unit_id', '')::bigint,
    (select i.unit_id from public.distribution_event_items i where i.event_item_id = p_item_id),
    (select c.unit_id from public.commodities c where c.commodity_id = p_commodity_id));
  select u.name into v_unit from public.units u
  where u.id = v_unit_id
    and (u.is_active
         or u.id = (select i.unit_id from public.distribution_event_items i where i.event_item_id = p_item_id)
         or u.id = (select c.unit_id from public.commodities c where c.commodity_id = p_commodity_id));
  if v_unit is null then
    raise exception 'Choose the unit from the list.';
  end if;
  if v_alloc is not null and v_alloc <= 0 then
    raise exception 'Enter a barangay allocation greater than 0, or leave it blank.';
  end if;
  if p_event_id is not null then
    select * into v_old from public.distribution_events where event_id = p_event_id and not is_deleted;
    if not found then
      raise exception 'That distribution no longer exists — refresh and try again.';
    end if;
  end if;
  if coalesce(v_status, v_old.status) = 'completed' then
    if v_tagged = 0 and (p_beneficiaries is not null
        or not exists (select 1 from public.distribution_claims where event_id = p_event_id)) then
      raise exception 'Tag at least one beneficiary before marking a distribution Completed.';
    end if;
    if coalesce(v_date, v_old.event_date, v_today) > v_today then
      raise exception 'A completed distribution can''t have a future date.';
    end if;
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_beneficiaries, '[]'::jsonb)) b
             where coalesce((b ->> 'quantity_received')::numeric, 0) <= 0) then
    raise exception 'Each farmer''s quantity must be greater than 0.';
  end if;
  if v_tagged = 0 and coalesce(p_quantity, 0) <= 0 then
    raise exception 'Enter a total quantity greater than 0.';
  end if;

  v_total := case when v_tagged > 0
    then (select sum((b ->> 'quantity_received')::numeric) from jsonb_array_elements(p_beneficiaries) b)
    else p_quantity end;
  if v_alloc is not null and v_total > v_alloc then
    raise exception 'The farmers'' quantities (% %) are more than the barangay allocation (% %). Raise the allocation or lower the quantities.',
      to_char(v_total, 'FM999,999,990.##'), v_unit, to_char(v_alloc, 'FM999,999,990.##'), v_unit;
  end if;

  if p_event_id is null then
    insert into public.distribution_events (program_name, event_date, venue, funding_source, status, beneficiaries_count, barangay, allocation_kg)
    values (
      btrim(p_event ->> 'program_name'), coalesce(v_date, v_today), nullif(btrim(p_event ->> 'venue'), ''),
      nullif(btrim(p_event ->> 'funding_source'), ''), 'ongoing',
      case when v_tagged > 0 then v_tagged else coalesce((p_event ->> 'beneficiaries_count')::int, 0) end,
      public.require_barangay_name(p_event ->> 'barangay'), v_alloc
    )
    returning event_id into v_id;
  else
    update public.distribution_events set
      program_name = btrim(p_event ->> 'program_name'),
      event_date = coalesce(v_date, event_date),
      venue = nullif(btrim(p_event ->> 'venue'), ''),
      barangay = public.require_barangay_name(p_event ->> 'barangay', barangay),
      funding_source = nullif(btrim(p_event ->> 'funding_source'), ''),
      beneficiaries_count = case when v_tagged > 0 then v_tagged else coalesce((p_event ->> 'beneficiaries_count')::int, beneficiaries_count) end,
      allocation_kg = v_alloc,
      status = coalesce(v_status, status),
      status_updated_by = case when v_status is not null and v_status <> status then auth.uid() else status_updated_by end,
      status_updated_at = case when v_status is not null and v_status <> status then now() else status_updated_at end
    where event_id = p_event_id
    returning event_id into v_id;
  end if;

  if p_item_id is not null then
    select commodity_id into v_old_commodity from public.distribution_event_items
    where event_item_id = p_item_id and event_id = v_id;
    update public.distribution_event_items set commodity_id = p_commodity_id, quantity_allocated = v_total, unit_id = v_unit_id
    where event_item_id = p_item_id and event_id = v_id;
    if not found then
      raise exception 'That distribution item no longer exists — refresh and try again.';
    end if;
    if v_old_commodity is distinct from p_commodity_id then
      delete from public.distribution_claims c
      where c.event_id = v_id and c.commodity_id = v_old_commodity
        and exists (select 1 from public.distribution_claims d
                    where d.event_id = v_id and d.commodity_id = p_commodity_id and d.farmer_id = c.farmer_id);
      update public.distribution_claims set commodity_id = p_commodity_id, rate_kg_per_ha = null
      where event_id = v_id and commodity_id = v_old_commodity;
    end if;
  else
    insert into public.distribution_event_items (event_id, commodity_id, quantity_allocated, unit_id)
    values (v_id, p_commodity_id, v_total, v_unit_id)
    on conflict (event_id, commodity_id) do update set quantity_allocated = excluded.quantity_allocated, unit_id = excluded.unit_id;
  end if;

  if p_beneficiaries is not null then
    perform public.save_distribution_beneficiaries(v_id, p_commodity_id, p_beneficiaries);
  end if;
  return v_id;
end;
$function$;

-- ---- Beneficiaries: quantities in the distribution's unit ----
CREATE OR REPLACE FUNCTION public.save_distribution_beneficiaries(p_event_id bigint, p_commodity_id bigint, p_beneficiaries jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b jsonb;
  f jsonb;
  incoming_farmer_ids bigint[];
  v_farmer bigint;
  v_qty numeric;
  v_reason text;
  v_rate numeric;
  v_size numeric;
  v_computed numeric;
  v_adjusted boolean;
  v_unchanged boolean;
  v_found boolean;
  v_name text;
  v_old public.distribution_claims%rowtype;
  v_commodity_rate numeric;
  v_unit text;
  v_step numeric;
  v_spread numeric;
  v_files jsonb;
  v_obj record;
  v_claim bigint;
  v_program text;
  v_event_brgy bigint;
  v_unit_id bigint;
  v_item_unit_id bigint;
  v_item_unit text;
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only MAO Admin can tag distribution beneficiaries.';
  end if;
  select c.allocation_per_hectare, c.unit, c.unit_id into v_commodity_rate, v_unit, v_unit_id from public.commodities c where c.commodity_id = p_commodity_id;
  -- The distribution's own unit; the commodity's rate only applies in the
  -- commodity's unit (another unit needs the rate typed for it).
  select u.id, u.name into v_item_unit_id, v_item_unit
  from public.distribution_event_items i join public.units u on u.id = i.unit_id
  where i.event_id = p_event_id and i.commodity_id = p_commodity_id;
  if v_item_unit_id is not null and v_item_unit_id is distinct from v_unit_id then
    v_commodity_rate := null;
  end if;
  v_unit_id := coalesce(v_item_unit_id, v_unit_id);
  v_unit := coalesce(v_item_unit, v_unit);
  select program_name, barangay_id into v_program, v_event_brgy from public.distribution_events where event_id = p_event_id;

  select coalesce(array_agg((elem ->> 'farmer_id')::bigint), '{}')
    into incoming_farmer_ids
    from jsonb_array_elements(p_beneficiaries) elem;

  -- No rate: the quantities not marked as adjustments are an equal split of
  -- the rest (they differ by at most one unit, or 0.01). Rows saved before
  -- with the same quantity are left as they are.
  if v_commodity_rate is null and not exists (select 1 from jsonb_array_elements(p_beneficiaries) e where nullif(e ->> 'rate', '') is not null) then
    v_step := case when public.is_whole_unit(v_unit) then 1 else 0.01 end;
    select max(q) - min(q) into v_spread
    from (
      select (elem ->> 'quantity_received')::numeric q
      from jsonb_array_elements(p_beneficiaries) elem
      where (elem ->> 'adjusted') is distinct from 'true'
        and not exists (
          select 1 from public.distribution_claims c
          where c.event_id = p_event_id and c.commodity_id = p_commodity_id
            and c.farmer_id = (elem ->> 'farmer_id')::bigint and c.quantity_received = (elem ->> 'quantity_received')::numeric)
    ) x;
    if coalesce(v_spread, 0) > v_step then
      raise exception 'The quantities must be an equal split of the total. Use Adjust quantity, with a reason and a document, to give a farmer a different quantity.';
    end if;
  end if;

  delete from public.distribution_claims
  where event_id = p_event_id
    and commodity_id = p_commodity_id
    and not (farmer_id = any (incoming_farmer_ids));

  for b in select * from jsonb_array_elements(p_beneficiaries) loop
    v_farmer := (b ->> 'farmer_id')::bigint;
    v_qty := (b ->> 'quantity_received')::numeric;
    v_reason := nullif(btrim(coalesce(b ->> 'adjustment_reason', '')), '');
    v_files := null;

    select * into v_old from public.distribution_claims
    where event_id = p_event_id and commodity_id = p_commodity_id and farmer_id = v_farmer;
    v_found := found;

    -- A row saved before with the same quantity (and, when the admin chose
    -- "Keep current", the old rate) keeps its farm size, rate and adjustment.
    v_unchanged := v_found and v_old.quantity_received = v_qty
      and (b ->> 'recompute') is distinct from 'true';
    if v_unchanged then
      v_size := coalesce(v_old.farm_size_hectares, public.farmer_farm_size_in(v_farmer, v_event_brgy));
      v_rate := v_old.rate_kg_per_ha;
      v_adjusted := v_old.quantity_adjusted;
      v_reason := coalesce(v_old.adjustment_reason, v_reason);
    else
      v_size := public.farmer_farm_size_in(v_farmer, v_event_brgy);
      -- A rate chosen for this distribution only (the commodity's own rate
      -- unchanged), else the commodity's rate.
      v_rate := coalesce(nullif(b ->> 'rate', '')::numeric, v_commodity_rate);
      if v_rate is not null and (v_rate <= 0 or v_rate > 1000) then
        raise exception 'Enter a rate above 0 and up to 1,000 % per hectare.', v_unit;
      end if;
      -- No farm size on record: the computed quantity is 0.
      -- Whole-numbers-only units: nearest whole number, at least 1 with a farm size.
      v_computed := public.unit_quantity(v_size, v_rate, public.is_whole_unit(v_unit));
      v_adjusted := case when v_computed is null then coalesce((b ->> 'adjusted') = 'true', false) else v_qty <> v_computed end;
      if v_adjusted then
        select first_name || ' ' || surname into v_name from public.farmers where farmer_id = v_farmer;
        if v_reason is null or length(v_reason) < 10 then
          raise exception 'Adjusting the quantity of % needs a reason of at least 10 characters.', coalesce(v_name, 'a farmer');
        end if;
        if length(v_reason) > 500 then
          raise exception 'Keep the reason for % to 500 characters or fewer.', coalesce(v_name, 'a farmer');
        end if;
        if jsonb_typeof(b -> 'attachments') is distinct from 'array' or jsonb_array_length(b -> 'attachments') = 0 then
          raise exception 'Adjusting the quantity of % needs at least one supporting document (photo or PDF).', coalesce(v_name, 'a farmer');
        end if;
        v_files := '[]'::jsonb;
        for f in select * from jsonb_array_elements(b -> 'attachments') loop
          select o.name, (o.metadata ->> 'size')::bigint size, o.metadata ->> 'mimetype' mimetype into v_obj
          from storage.objects o
          where o.bucket_id = 'distribution-adjustments' and o.name = f ->> 'path';
          if not found then
            raise exception 'A supporting document for % wasn''t uploaded. Attach it again.', coalesce(v_name, 'a farmer');
          end if;
          if v_obj.size > 10485760 then
            raise exception 'Each supporting document must be 10 MB or smaller.';
          end if;
          if not (v_obj.mimetype like 'image/%' or v_obj.mimetype = 'application/pdf') then
            raise exception 'Supporting documents must be photos or PDF files.';
          end if;
          v_files := v_files || jsonb_build_array(jsonb_build_object(
            'path', v_obj.name, 'name', coalesce(nullif(f ->> 'name', ''), regexp_replace(v_obj.name, '^.*/', '')),
            'size', v_obj.size, 'type', v_obj.mimetype));
        end loop;
      else
        v_reason := null;
      end if;
    end if;

    insert into public.distribution_claims (
      event_id, commodity_id, farmer_id, quantity_received,
      acknowledgement_status, acknowledged_at, duplicate_override_reason, released_by,
      farm_size_hectares, quantity_adjusted, adjustment_reason, rate_kg_per_ha, unit_id
    ) values (
      p_event_id, p_commodity_id, v_farmer, v_qty,
      coalesce((b ->> 'acknowledgement_status')::public.beneficiary_acknowledgement_status, 'pending'),
      case when (b ->> 'acknowledgement_status') = 'received' then now() else null end,
      nullif(b ->> 'duplicate_override_reason', ''), auth.uid(),
      v_size, v_adjusted, v_reason, v_rate, v_unit_id
    )
    on conflict (event_id, commodity_id, farmer_id) do update set
      quantity_received = excluded.quantity_received,
      acknowledgement_status = excluded.acknowledgement_status,
      acknowledged_at = case
        when excluded.acknowledgement_status = 'received' and distribution_claims.acknowledgement_status <> 'received'
          then now()
        when excluded.acknowledgement_status = 'received'
          then distribution_claims.acknowledged_at
        else null
      end,
      duplicate_override_reason = excluded.duplicate_override_reason,
      released_by = excluded.released_by,
      farm_size_hectares = excluded.farm_size_hectares,
      quantity_adjusted = excluded.quantity_adjusted,
      adjustment_reason = excluded.adjustment_reason,
      rate_kg_per_ha = excluded.rate_kg_per_ha,
      unit_id = excluded.unit_id
    returning claim_id into v_claim;

    -- A new adjustment: its history, and a line in the Activity Log.
    if v_files is not null then
      insert into public.distribution_claim_adjustments (event_id, claim_id, farmer_id, commodity_id, old_quantity, new_quantity, reason, attachments, adjusted_by)
      values (p_event_id, v_claim, v_farmer, p_commodity_id,
              case when v_found then v_old.quantity_received else v_computed end,
              v_qty, v_reason, v_files, auth.uid());
      insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
      values (auth.uid(), 'mao_admin', 'distribution_claims', 'update', v_claim::text,
              format('Quantity adjusted by %s for %s in %s: %s → %s %s. Reason: %s (%s document%s)',
                     coalesce((select full_name from public.profiles where id = auth.uid()), 'the MAO'), coalesce(v_name, 'a farmer'), coalesce(v_program, 'a distribution'),
                     coalesce(trim_scale(case when v_found then v_old.quantity_received else v_computed end)::text, '—'),
                     trim_scale(v_qty), coalesce(v_unit, ''), v_reason,
                     jsonb_array_length(v_files), case when jsonb_array_length(v_files) = 1 then '' else 's' end),
              jsonb_build_object('old', jsonb_build_object('quantity_received', case when v_found then v_old.quantity_received else v_computed end),
                                 'new', jsonb_build_object('quantity_received', v_qty, 'reason', v_reason, 'attachments', v_files)),
              jsonb_build_object('event_id', p_event_id, 'farmer_id', v_farmer),
              public.farmer_barangay_id(v_farmer));
    end if;
  end loop;
end;
$function$;

-- ---- Settings → Lists → Units: what uses a unit; deleting an unused one ----
CREATE OR REPLACE FUNCTION public.list_entry_uses(p_list text, p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
  v_name text;
  v_brgy bigint;
begin
  if p_list = 'sitios' then
    select name, barangay_id into v_name, v_brgy from public.sitios where id = p_id;
    if not (public.current_role() = 'mao_admin' or (public.current_role() = 'fa_president' and v_brgy = public.my_barangay_id())) then
      raise exception 'Only the MAO Admin can manage the lists.';
    end if;
    select jsonb_build_object('farmers', count(distinct u.farmer_id)) into v
    from (
      select a.farmer_id from public.addresses a
      where a.sitio_id = p_id
         or (a.sitio_id is null and coalesce(a.barangay_id, public.barangay_id_for(a.barangay)) = v_brgy
             and public.list_name_key(a.street) = public.list_name_key(v_name))
      union all
      select p.farmer_id from public.farm_parcels p where p.sitio_id = p_id
    ) u;
    return v;
  end if;
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only the MAO Admin can manage the lists.';
  end if;
  if p_list = 'associations' then
    select name into v_name from public.associations where id = p_id;
    select jsonb_build_object('farmers', count(*)) into v from public.farmers f
    where f.association_id = p_id
       or (f.association_id is null and f.deleted_at is null and public.list_name_key(f.org_affiliation) = public.list_name_key(v_name));
  elsif p_list = 'farmer_types' then
    select jsonb_build_object('farmers', count(*)) into v from public.farmer_farmer_types where farmer_type_id = p_id;
  elsif p_list = 'barangays' then
    select jsonb_build_object(
      'farmers', (select count(distinct u.farmer_id) from (select a.farmer_id from public.addresses a where a.barangay_id = p_id union all select p.farmer_id from public.farm_parcels p where p.barangay_id = p_id) u),
      'sitios', (select count(*) from public.sitios where barangay_id = p_id),
      'associations', (select count(*) from public.associations where barangay_id = p_id),
      'distributions', (select count(*) from public.distribution_events where barangay_id = p_id),
      'posts', (select count(*) from public.announcements where p_id = any (barangay_ids)),
      'presidents', (select count(*) from public.profiles where barangay_id = p_id)
    ) into v;
  elsif p_list = 'units' then
    select jsonb_build_object(
      'commodities', (select count(*) from public.commodities c where c.unit_id = p_id),
      'distributions', (select count(distinct x.event_id) from (
        select i.event_id from public.distribution_event_items i where i.unit_id = p_id
        union select d.event_id from public.distribution_claims d where d.unit_id = p_id) x)
    ) into v;
  else
    raise exception 'Unknown list.';
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_list_entry(p_list text, p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uses jsonb := public.list_entry_uses(p_list, p_id);
  v_text text := public.list_uses_text(v_uses);
  v_found boolean;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can delete list entries.';
  end if;
  if v_text is not null then
    raise exception 'Can''t delete: % use this. Move them to another entry first.', v_text;
  end if;
  if p_list = 'sitios' then delete from public.sitios where id = p_id;
  elsif p_list = 'associations' then delete from public.associations where id = p_id;
  elsif p_list = 'farmer_types' then delete from public.farmer_types where id = p_id;
  elsif p_list = 'barangays' then delete from public.barangays where id = p_id;
  elsif p_list = 'units' then delete from public.units where id = p_id;
  else raise exception 'Unknown list.';
  end if;
  v_found := found;
  if not v_found then
    raise exception 'That entry is no longer on the list. Refresh to see the current list.';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_usage()
 RETURNS TABLE(list text, id bigint, uses bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select 'sitios', s.id, (
    select count(distinct u.farmer_id) from (
      select a.farmer_id from public.addresses a
        where a.sitio_id = s.id or (a.sitio_id is null and public.list_name_key(a.street) = public.list_name_key(s.name))
      union all
      select p.farmer_id from public.farm_parcels p
        where p.sitio_id = s.id or (p.sitio_id is null and public.list_name_key(p.farm_location) = public.list_name_key(s.name))
    ) u)
  from public.sitios s
  where public.current_role() = 'mao_admin'
  union all
  select 'associations', x.id, (
    select count(*) from public.farmers f
    where f.association_id = x.id or (f.association_id is null and public.list_name_key(f.org_affiliation) = public.list_name_key(x.name)))
  from public.associations x
  where public.current_role() = 'mao_admin'
  union all
  select 'crop_types', t.id, (
    select count(distinct p.farmer_id) from public.crops c join public.farm_parcels p on p.parcel_id = c.parcel_id
    where c.crop_type_id = t.id or (c.crop_type_id is null and public.list_name_key(c.crop_type) = public.list_name_key(t.name)))
  from public.crop_types t
  where public.current_role() = 'mao_admin'
  union all
  select 'barangays', b.id, (
    select count(distinct u.farmer_id) from (
      select a.farmer_id from public.addresses a where a.barangay_id = b.id or (a.barangay_id is null and public.barangay_id_for(a.barangay) = b.id)
      union all
      select p.farmer_id from public.farm_parcels p where p.barangay_id = b.id
    ) u join public.farmers f on f.farmer_id = u.farmer_id and f.deleted_at is null)
  from public.barangays b
  where public.current_role() = 'mao_admin'
  union all
  select 'farmer_types', t.id, (
    select count(*) from public.farmer_farmer_types x join public.farmers f on f.farmer_id = x.farmer_id and f.deleted_at is null
    where x.farmer_type_id = t.id)
  from public.farmer_types t
  where public.current_role() = 'mao_admin'
  union all
  select 'units', u.id, (select count(*) from public.commodities c where c.unit_id = u.id)
  from public.units u
  where public.current_role() = 'mao_admin';
$function$;

CREATE OR REPLACE FUNCTION public.list_uses_text(p_uses jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  with parts as (
    select n, ord, case key
             when 'farmers' then case when n = 1 then '1 farmer' else n || ' farmers' end
             when 'sitios' then n || case when n = 1 then ' sitio/purok' else ' sitios/puroks' end
             when 'associations' then n || case when n = 1 then ' farmers'' association' else ' farmers'' associations' end
             when 'distributions' then n || case when n = 1 then ' distribution' else ' distributions' end
             when 'posts' then n || case when n = 1 then ' post' else ' posts' end
             when 'presidents' then n || case when n = 1 then ' Farmers'' Association President' else ' Farmers'' Association Presidents' end
             when 'commodities' then n || case when n = 1 then ' commodity' else ' commodities' end
           end as label
    from jsonb_each_text(p_uses) e(key, val)
    cross join lateral (select e.val::int as n) c
    join (values ('farmers', 1), ('sitios', 2), ('associations', 3), ('distributions', 4), ('posts', 5), ('presidents', 6), ('commodities', 7)) o(k, ord) on o.k = e.key
    where e.val::int > 0
  ), ordered as (select label, row_number() over (order by ord) rn, count(*) over () total from parts)
  select case
           when max(total) is null then null
           when max(total) = 1 then max(label)
           else string_agg(label, ', ' order by rn) filter (where rn < total) || ' and ' || max(label) filter (where rn = total)
         end
  from ordered
$function$;

-- ---- Activity Log: units (and types of farmer) by name ----
CREATE OR REPLACE FUNCTION public.log_audit_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  rec_id text;
  old_data jsonb;
  new_data jsonb;
  actor_role public.user_role;
  v_actor text;
  v_summary text;
  v_farmer text;
  v_filer text;
  v_item text;
  v_label text;
  v_decision text;
begin
  old_data := case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(old) else null end;
  new_data := case when TG_OP in ('INSERT', 'UPDATE') then to_jsonb(new) else null end;
  rec_id := coalesce(
    (new_data ->> 'harvest_report_id'), (old_data ->> 'harvest_report_id'),
    (new_data ->> 'validation_id'), (old_data ->> 'validation_id'),
    (new_data ->> 'association_request_id'), (old_data ->> 'association_request_id'),
    (new_data ->> 'item_id'), (old_data ->> 'item_id'),
    (new_data ->> 'claim_id'), (old_data ->> 'claim_id'),
    (new_data ->> 'event_id'), (old_data ->> 'event_id'),
    (new_data ->> 'event_item_id'), (old_data ->> 'event_item_id'),
    (new_data ->> 'request_id'), (old_data ->> 'request_id'),
    (new_data ->> 'commodity_id'), (old_data ->> 'commodity_id'),
    (new_data ->> 'announcement_id'), (old_data ->> 'announcement_id'),
    (new_data ->> 'farmer_id'), (old_data ->> 'farmer_id'),
    (new_data ->> 'id'), (old_data ->> 'id')
  );
  select role, full_name into actor_role, v_actor from public.profiles where id = auth.uid();
  v_summary := initcap(TG_OP) || ' on ' || TG_TABLE_NAME || coalesce(' (id ' || rec_id || ')', '');

  -- A new farmer request says who filed it and for whom: the farmer
  -- themselves, or the Farmers' Association President for the farmer.
  if TG_TABLE_NAME = 'requests' and TG_OP = 'INSERT' then
    select btrim(f.first_name || ' ' || f.surname) into v_farmer from public.farmers f where f.farmer_id = (new_data ->> 'farmer_id')::bigint;
    select rtrim(rtrim(to_char((new_data ->> 'quantity_requested')::numeric, 'FM999,999,990.00'), '0'), '.') || ' ' || coalesce(c.unit, '') || ' of ' || c.name
      into v_item from public.commodities c where c.commodity_id = (new_data ->> 'commodity_id')::bigint;
    if new_data ->> 'filed_by' is not null then
      select full_name into v_filer from public.profiles where id = (new_data ->> 'filed_by')::uuid;
      v_summary := 'Request filed by ' || coalesce(v_filer, 'the Farmers'' Association President') || ' (Farmers'' Association President) for '
        || coalesce(v_farmer, 'a farmer') || coalesce(': ' || v_item, '');
    else
      v_summary := 'Request submitted by ' || coalesce(v_farmer, 'a farmer') || coalesce(': ' || v_item, '');
    end if;
  end if;

  -- A decision: "Request approved by Ana Cruz: 5 kg of Corn Seeds for Juan Dela Cruz".
  if TG_OP = 'UPDATE' and TG_TABLE_NAME in ('requests', 'crop_validations', 'harvest_reports')
     and (new_data ->> 'status') is distinct from (old_data ->> 'status')
     and (new_data ->> 'status') in ('approved', 'rejected') then
    v_decision := new_data ->> 'status';
    select btrim(f.first_name || ' ' || f.surname) into v_farmer from public.farmers f where f.farmer_id = (new_data ->> 'farmer_id')::bigint;
    if TG_TABLE_NAME = 'requests' then
      select rtrim(rtrim(to_char((new_data ->> 'quantity_requested')::numeric, 'FM999,999,990.00'), '0'), '.') || ' ' || coalesce(c.unit, '') || ' of ' || c.name
        into v_item from public.commodities c where c.commodity_id = (new_data ->> 'commodity_id')::bigint;
      v_summary := 'Request ' || v_decision || ' by ' || coalesce(v_actor, 'the MAO') || coalesce(': ' || v_item, '') || ' for ' || coalesce(v_farmer, 'a farmer');
    else
      v_summary := (case TG_TABLE_NAME when 'crop_validations' then 'Proof of planting ' else 'Harvest report ' end)
        || v_decision || ' by ' || coalesce(v_actor, 'the MAO') || ' for ' || coalesce(v_farmer, 'a farmer');
    end if;
  end if;

  -- The managed lists: "Sitio/Purok added: Purok 6", "Farmers' association
  -- renamed: A → B", "Crop deactivated: Vegetables", "Barangay added: …".
  if TG_TABLE_NAME in ('sitios', 'associations', 'crop_types', 'barangays', 'units', 'farmer_types') then
    v_label := case TG_TABLE_NAME when 'sitios' then 'Sitio/Purok' when 'associations' then 'Farmers'' association' when 'barangays' then 'Barangay'
      when 'units' then 'Unit' when 'farmer_types' then 'Type of farmer' else 'Crop' end;
    if TG_OP = 'INSERT' then
      v_summary := v_label || ' added: ' || (new_data ->> 'name');
    elsif TG_OP = 'DELETE' then
      v_summary := v_label || ' deleted: ' || (old_data ->> 'name');
    elsif (old_data ->> 'name') is distinct from (new_data ->> 'name') then
      v_summary := v_label || ' renamed: ' || (old_data ->> 'name') || ' → ' || (new_data ->> 'name');
    elsif (old_data ->> 'is_active') is distinct from (new_data ->> 'is_active') then
      v_summary := v_label || case when (new_data ->> 'is_active')::boolean then ' reactivated: ' else ' deactivated: ' end || (new_data ->> 'name');
    end if;
  end if;

  -- Farmer records, distributions and posts say who did it.
  if TG_TABLE_NAME = 'farmers' then
    v_farmer := btrim(coalesce(new_data ->> 'first_name', old_data ->> 'first_name', '') || ' ' || coalesce(new_data ->> 'surname', old_data ->> 'surname', ''));
    v_summary := case
      when TG_OP = 'INSERT' then 'Farmer added by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer || coalesce(' (RSBSA ' || (new_data ->> 'rsbsa_no') || ')', '')
      when TG_OP = 'DELETE' then 'Farmer record removed by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
      when (old_data ->> 'deleted_at') is null and (new_data ->> 'deleted_at') is not null then 'Farmer deleted by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
      when (old_data ->> 'status') is distinct from (new_data ->> 'status') and (old_data - 'status' - 'updated_at' - 'updated_by') = (new_data - 'status' - 'updated_at' - 'updated_by')
        then 'Farmer marked ' || initcap(new_data ->> 'status') || ' by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
      else 'Farmer record edited by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
    end;
  elsif TG_TABLE_NAME = 'distribution_events' then
    v_item := coalesce(new_data ->> 'program_name', old_data ->> 'program_name', 'a distribution');
    v_summary := case
      when TG_OP = 'INSERT' then 'Distribution created by ' || coalesce(v_actor, 'the system') || ': ' || v_item || coalesce(' (' || to_char((new_data ->> 'event_date')::date, 'Mon FMDD, YYYY') || ')', '')
      when TG_OP = 'DELETE' then 'Distribution removed by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when coalesce((old_data ->> 'is_deleted')::boolean, false) = false and coalesce((new_data ->> 'is_deleted')::boolean, false) then 'Distribution deleted by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'status') is distinct from (new_data ->> 'status') and (new_data ->> 'status') = 'completed' then 'Distribution marked completed by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      else 'Distribution edited by ' || coalesce(v_actor, 'the system') || ': ' || v_item
    end;
  elsif TG_TABLE_NAME = 'announcements' then
    v_item := '"' || left(split_part(coalesce(new_data ->> 'title', old_data ->> 'title', ''), E'\n', 1), 80) || '"';
    v_summary := case
      when TG_OP = 'INSERT' then 'Post published by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when TG_OP = 'DELETE' then 'Post removed by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'deleted_at') is null and (new_data ->> 'deleted_at') is not null then 'Post deleted by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'forwarded_at') is distinct from (new_data ->> 'forwarded_at') and (new_data ->> 'forwarded_at') is not null then 'Post forwarded to farmers by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'is_pinned') is distinct from (new_data ->> 'is_pinned') then 'Post ' || case when (new_data ->> 'is_pinned')::boolean then 'pinned' else 'unpinned' end || ' by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      else 'Post edited by ' || coalesce(v_actor, 'the system') || ': ' || v_item
    end;
  end if;

  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
  values (
    auth.uid(), actor_role, TG_TABLE_NAME, lower(TG_OP), rec_id,
    v_summary,
    jsonb_build_object('old', old_data, 'new', new_data),
    coalesce(new_data, old_data),
    public.audit_barangay(TG_TABLE_NAME, coalesce(new_data, old_data))
  );
  return coalesce(new, old);
end;
$function$;
