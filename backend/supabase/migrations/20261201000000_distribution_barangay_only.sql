-- A distribution is for one barangay's farmers (Dec 1, 2026).
--
-- Before, a farmer from another barangay could be tagged (the form showed
-- only a note). Now the database refuses it: a beneficiary must live in the
-- distribution's barangay, and a distribution's barangay can't be changed
-- while another barangay's farmers are tagged. Checked when the save is
-- finished (deferred), so a save that removes them and changes the barangay
-- together still works. Beneficiaries already saved are kept as they are
-- (none crossed barangays on Dec 1, 2026).

create or replace function public.claim_in_event_barangay()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_event_brgy bigint;
  v_event_name text;
  v_farmer_brgy bigint;
  v_name text;
begin
  select coalesce(e.barangay_id, public.barangay_id_for(e.barangay)) into v_event_brgy
  from public.distribution_events e where e.event_id = new.event_id;
  if not found then
    return null;
  end if;
  v_farmer_brgy := public.farmer_barangay_id(new.farmer_id);
  if v_event_brgy is distinct from v_farmer_brgy then
    select btrim(first_name || ' ' || surname) into v_name from public.farmers where farmer_id = new.farmer_id;
    select name into v_event_name from public.barangays where id = v_event_brgy;
    raise exception '% is from Barangay %, not %. Only the barangay''s own farmers can be tagged in a distribution.',
      coalesce(v_name, 'This farmer'),
      coalesce((select name from public.barangays where id = v_farmer_brgy), 'none on record'),
      coalesce(v_event_name, 'the distribution''s barangay');
  end if;
  return null;
end;
$function$;
revoke execute on function public.claim_in_event_barangay() from anon, public, authenticated;

drop trigger if exists distribution_claims_same_barangay on public.distribution_claims;
create constraint trigger distribution_claims_same_barangay
  after insert on public.distribution_claims
  deferrable initially deferred
  for each row execute function public.claim_in_event_barangay();

drop trigger if exists distribution_claims_same_barangay_moved on public.distribution_claims;
create constraint trigger distribution_claims_same_barangay_moved
  after update on public.distribution_claims
  deferrable initially deferred
  for each row
  when (old.farmer_id is distinct from new.farmer_id or old.event_id is distinct from new.event_id)
  execute function public.claim_in_event_barangay();

-- Changing a distribution's barangay: its tagged farmers must be from there.
create or replace function public.event_claims_in_barangay()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text;
  v_brgy bigint := coalesce(new.barangay_id, public.barangay_id_for(new.barangay));
begin
  if new.is_deleted then
    return null;
  end if;
  select btrim(f.first_name || ' ' || f.surname) into v_name
  from public.distribution_claims c
  join public.farmers f on f.farmer_id = c.farmer_id
  where c.event_id = new.event_id
    and public.farmer_barangay_id(c.farmer_id) is distinct from v_brgy
  limit 1;
  if found then
    raise exception '% isn''t from Barangay %. Remove the other barangay''s farmers before changing the barangay.', v_name, new.barangay;
  end if;
  return null;
end;
$function$;
revoke execute on function public.event_claims_in_barangay() from anon, public, authenticated;

drop trigger if exists distribution_events_claims_in_barangay on public.distribution_events;
create constraint trigger distribution_events_claims_in_barangay
  after update on public.distribution_events
  deferrable initially deferred
  for each row
  when (old.barangay_id is distinct from new.barangay_id or old.barangay is distinct from new.barangay)
  execute function public.event_claims_in_barangay();
