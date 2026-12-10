-- Notify the Farmers' Association President about distributions (Dec 11, 2026).
--
-- * A distribution scheduled for a barangay: its Farmers' Association
--   President gets "<Program> on <date> at <venue>: <N> farmers tagged —
--   <totals per commodity>."
-- * Again when farmers are added or removed or the date or venue changes
--   (what changed, with the new counts), and when it is marked completed
--   (how many farmers received it). Each notice opens the distribution.

-- "Corn Seeds: 25 kg · Urea Fertilizer: 40 bags" (each commodity in its unit).
create or replace function public.distribution_totals_text(p_event_id bigint)
returns text
language sql
stable security definer
set search_path = public
as $$
  select coalesce(string_agg(x.name || ': ' || trim_scale(x.qty)::text || ' ' || x.unit, ' · ' order by x.name, x.unit), 'no quantity yet')
  from (
    select coalesce(m.name, 'Items') as name, coalesce(u.name, m.unit, 'kg') as unit, sum(i.quantity_allocated) as qty
    from public.distribution_event_items i
    left join public.commodities m on m.commodity_id = i.commodity_id
    left join public.units u on u.id = i.unit_id
    where i.event_id = p_event_id
    group by 1, 2
  ) x
$$;
revoke execute on function public.distribution_totals_text(bigint) from anon, public;

-- kind: 'scheduled' | 'updated' | 'completed'; p_changes: what changed (updated).
create or replace function public.notify_fa_distribution(p_event_id bigint, p_kind text, p_changes text[] default null)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  ev record;
  v_count int;
  v_when text;
  v_title text;
  v_message text;
begin
  select e.event_id, e.program_name, e.event_date, e.venue, e.barangay_id, e.is_deleted into ev
  from public.distribution_events e where e.event_id = p_event_id;
  if ev.event_id is null or coalesce(ev.is_deleted, false) or ev.barangay_id is null then
    return;
  end if;
  select count(distinct c.farmer_id) into v_count from public.distribution_claims c where c.event_id = p_event_id;
  v_when := coalesce(nullif(btrim(ev.program_name), ''), 'A distribution')
    || coalesce(' on ' || to_char(ev.event_date, 'Mon FMDD, YYYY'), '')
    || coalesce(' at ' || nullif(btrim(ev.venue), ''), '');
  if p_kind = 'completed' then
    v_title := 'Distribution completed';
    v_message := v_when || ' was completed: ' || v_count || case when v_count = 1 then ' farmer' else ' farmers' end
      || ' received — ' || public.distribution_totals_text(p_event_id) || '.';
  elsif p_kind = 'updated' then
    v_title := 'Distribution updated';
    v_message := v_when || ': ' || v_count || case when v_count = 1 then ' farmer' else ' farmers' end
      || ' tagged — ' || public.distribution_totals_text(p_event_id) || '.'
      || coalesce(' (' || nullif(array_to_string(p_changes, ', '), '') || ')', '');
  else
    v_title := 'New distribution for your barangay';
    v_message := v_when || ': ' || v_count || case when v_count = 1 then ' farmer' else ' farmers' end
      || ' tagged — ' || public.distribution_totals_text(p_event_id) || '.';
  end if;
  insert into public.user_notifications (user_id, type, title, message, link)
  select p.id, 'distribution', v_title, v_message, '/distributions/' || p_event_id
  from public.profiles p
  where p.role = 'fa_president' and p.barangay_id = ev.barangay_id and p.is_active and p.deleted_at is null;
end;
$function$;
revoke execute on function public.notify_fa_distribution(bigint, text, text[]) from anon, public, authenticated;

-- Completed (from the form, the status badge or anywhere else).
create or replace function public.notify_fa_distribution_completed()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' and not coalesce(new.is_deleted, false) then
    perform public.notify_fa_distribution(new.event_id, 'completed');
  end if;
  return null;
end;
$function$;
drop trigger if exists notify_fa_distribution_completed on public.distribution_events;
create trigger notify_fa_distribution_completed
  after update of status on public.distribution_events
  for each row execute function public.notify_fa_distribution_completed();

-- save_distribution: the scheduled / updated notices.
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
  -- For the Farmers' Association President's notice: who was tagged before.
  v_before_farmers bigint[] := '{}';
  v_after_farmers bigint[];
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
    select coalesce(array_agg(distinct c.farmer_id order by c.farmer_id), '{}') into v_before_farmers
    from public.distribution_claims c where c.event_id = p_event_id;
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

  -- The barangay's Farmers' Association President hears about a new
  -- distribution, and again when farmers are added or removed or the date
  -- or venue changes (completion: the trigger on distribution_events).
  select coalesce(array_agg(distinct c.farmer_id order by c.farmer_id), '{}') into v_after_farmers
  from public.distribution_claims c where c.event_id = v_id;
  if p_event_id is null then
    perform public.notify_fa_distribution(v_id, 'scheduled');
  elsif v_after_farmers is distinct from v_before_farmers
        or (select d.event_date from public.distribution_events d where d.event_id = v_id) is distinct from v_old.event_date
        or (select d.venue from public.distribution_events d where d.event_id = v_id) is distinct from v_old.venue then
    perform public.notify_fa_distribution(v_id, 'updated',
      array_remove(array[
        case when cardinality(array(select unnest(v_after_farmers) except select unnest(v_before_farmers))) > 0
             then cardinality(array(select unnest(v_after_farmers) except select unnest(v_before_farmers))) || ' added' end,
        case when cardinality(array(select unnest(v_before_farmers) except select unnest(v_after_farmers))) > 0
             then cardinality(array(select unnest(v_before_farmers) except select unnest(v_after_farmers))) || ' removed' end,
        case when (select d.event_date from public.distribution_events d where d.event_id = v_id) is distinct from v_old.event_date then 'new date' end,
        case when (select d.venue from public.distribution_events d where d.event_id = v_id) is distinct from v_old.venue then 'new venue' end
      ], null));
  end if;
  return v_id;
end;
$function$;
