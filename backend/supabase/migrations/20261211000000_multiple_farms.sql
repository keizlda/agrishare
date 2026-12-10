-- More than one farm per farmer, in any barangay (Dec 11, 2026).
--
-- * farm_parcels.barangay_id: each farm's own barangay (any of the 25).
--   Existing farms get the farmer's home barangay; every farmer's current
--   farm is Farm 1 (parcel_no 1). The farmer's home barangay (addresses)
--   still decides which Farmers' Association President manages them.
-- * save_farmer takes `farms`: [{ parcel_id?, barangay_id, sitio_id,
--   farm_location?, farm_size_hectares, ownership_type, is_pcic_insured,
--   farm_latitude?, farm_longitude? }], Farm 1 first. Each farm is checked
--   like Farm 1 was (size > 0, ownership, its sitio/purok from its own
--   barangay, a point in the Philippines). Farms left out are removed. The
--   older single-farm payload still works.
-- * farmer_farm_size_in(farmer, barangay): the size of the farmer's farms in
--   that barangay, or — when they have none there — all their farms. Used
--   for the per-hectare allocation of a distribution (its barangay) and the
--   farm size shown when tagging.
-- * Duplicate farm check: every farm is compared with the other Active
--   farmers' farms in the same barangay (one result per other farmer, its
--   highest score; "farm_no" says which of the form's farms matched).
-- * crop_validations.parcel_id: the farm a proof of planting is for (the
--   farmer picks it in the app when they have more than one; Farm 1 when
--   not sent). An approved one's GPS point goes to that farm.

alter table public.farm_parcels add column if not exists barangay_id bigint references public.barangays(id);
create index if not exists farm_parcels_barangay_id_idx on public.farm_parcels (barangay_id);

update public.farm_parcels p
set barangay_id = x.brgy
from (
  select distinct on (a.farmer_id) a.farmer_id, coalesce(a.barangay_id, public.barangay_id_for(a.barangay)) as brgy
  from public.addresses a
  order by a.farmer_id, a.address_id
) x
where x.farmer_id = p.farmer_id and p.barangay_id is null;

with n as (
  select parcel_id, row_number() over (partition by farmer_id order by parcel_no nulls last, parcel_id) as rn
  from public.farm_parcels
)
update public.farm_parcels p set parcel_no = n.rn
from n where n.parcel_id = p.parcel_id and p.parcel_no is distinct from n.rn;

alter table public.crop_validations add column if not exists parcel_id bigint references public.farm_parcels(parcel_id) on delete set null;
create index if not exists crop_validations_parcel_id_idx on public.crop_validations (parcel_id);
-- A data fill, not an edit: no Activity Log entry or notification per row.
alter table public.crop_validations disable trigger audit_crop_validations;
alter table public.crop_validations disable trigger notify_crop_validation_change;
update public.crop_validations v
set parcel_id = (select p.parcel_id from public.farm_parcels p where p.farmer_id = v.farmer_id order by p.parcel_no, p.parcel_id limit 1)
where v.parcel_id is null;
alter table public.crop_validations enable trigger audit_crop_validations;
alter table public.crop_validations enable trigger notify_crop_validation_change;

-- The size of a farmer's farms in one barangay; all their farms when they
-- have none there (or no barangay is given).
create or replace function public.farmer_farm_size_in(p_farmer_id bigint, p_barangay_id bigint)
returns numeric
language sql
stable
set search_path = public
as $$
  select case
    when p_barangay_id is not null and exists (select 1 from public.farm_parcels where farmer_id = p_farmer_id and barangay_id = p_barangay_id)
      then (select coalesce(sum(farm_size_hectares), 0) from public.farm_parcels where farmer_id = p_farmer_id and barangay_id = p_barangay_id)
    else public.farmer_farm_size(p_farmer_id)
  end
$$;
grant execute on function public.farmer_farm_size_in(bigint, bigint) to authenticated;

-- A new proof of planting is for one of the farmer's own farms (Farm 1 when
-- the app doesn't say).
create or replace function public.crop_validation_insert_defaults()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if public.current_role() = 'farmer' then
    new.status := 'pending';
    new.reviewed_by := null;
    new.reviewed_at := null;
    if new.photo_url is not null and split_part(new.photo_url, '/', 1) <> new.farmer_id::text then
      raise exception 'The photo must be one you uploaded for this submission.';
    end if;
  end if;
  if new.parcel_id is null then
    new.parcel_id := (select p.parcel_id from public.farm_parcels p where p.farmer_id = new.farmer_id order by p.parcel_no, p.parcel_id limit 1);
  elsif not exists (select 1 from public.farm_parcels p where p.parcel_id = new.parcel_id and p.farmer_id = new.farmer_id) then
    raise exception 'Choose one of your own farms.';
  end if;
  return new;
end;
$function$;

-- An approved proof of planting gives its farm a GPS point (when it has none).
create or replace function public.farm_point_from_planting()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.status = 'approved' and old.status is distinct from 'approved'
     and new.latitude is not null and new.longitude is not null then
    update public.farm_parcels p set
      farm_latitude = new.latitude,
      farm_longitude = new.longitude,
      farm_location_source = 'proof_of_planting',
      farm_location_set_at = now()
    where p.parcel_id = coalesce(new.parcel_id,
            (select y.parcel_id from public.farm_parcels y where y.farmer_id = new.farmer_id order by y.parcel_no, y.parcel_id limit 1))
      and p.farm_latitude is null;
  end if;
  return null;
end;
$function$;

-- ---- Duplicate farm check: one fact per farm ----
alter type public.farm_fact add attribute parcel_no integer;

create or replace function public.farm_facts(p_farmer bigint default null::bigint)
returns setof public.farm_fact
language sql
stable security definer
set search_path = public
as $function$
  select f.farmer_id,
         btrim(f.first_name || ' ' || f.surname),
         f.rsbsa_no,
         coalesce(p.barangay_id, a.barangay_id, public.barangay_id_for(a.barangay)),
         a.sitio_id,
         coalesce(s.name, a.street),
         public.norm_text(concat_ws(' ', a.house_no, a.street)),
         p.farm_size_hectares,
         coalesce(fs.name, p.farm_location),
         nullif(regexp_replace(coalesce(f.contact_no, ''), '\D', '', 'g'), ''),
         p.farm_latitude,
         p.farm_longitude,
         f.first_name,
         f.surname,
         f.birth_date,
         p.parcel_no
  from public.farmers f
  left join lateral (select * from public.addresses x where x.farmer_id = f.farmer_id order by x.address_id limit 1) a on true
  left join public.sitios s on s.id = a.sitio_id
  join public.farm_parcels p on p.farmer_id = f.farmer_id
  left join public.sitios fs on fs.id = p.sitio_id
  where f.deleted_at is null and f.status = 'active'
    and (p_farmer is null or f.farmer_id = p_farmer)
$function$;

-- Matches for one farm: the other Active farmers with a farm in the same
-- barangay, each once (their best-matching farm).
create or replace function public.farm_land_matches(p_fact public.farm_fact)
returns table(farmer_id bigint, full_name text, rsbsa_no text, farm_size numeric, score integer, level text, reasons text[], reviewed boolean)
language sql
stable security definer
set search_path = public
as $function$
  select * from (
    select distinct on (o.farmer_id)
           o.farmer_id, o.full_name, o.rsbsa_no, o.farm_size, sc.score, public.farm_land_level(sc.score), sc.reasons,
           exists (
             select 1 from public.farm_duplicate_reviews r
             where r.farmer_a = least(o.farmer_id, p_fact.farmer_id) and r.farmer_b = greatest(o.farmer_id, p_fact.farmer_id)
               and r.score >= sc.score
           ) as reviewed
    from public.farm_facts() o
    cross join lateral public.farm_land_score(p_fact, o, public.duplicate_radius_m()) sc
    where o.barangay_id = p_fact.barangay_id
      and o.farmer_id is distinct from p_fact.farmer_id
      and sc.score >= 45
    order by o.farmer_id, sc.score desc
  ) m
  order by m.score desc, m.full_name
$function$;

-- Saving: every farm of the farmer is checked.
create or replace function public.farm_land_check_on_save(p_farmer bigint, p_confirmed boolean)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_fact public.farm_fact;
  v_first record;
  v_match record;
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can register or edit farmers.';
  end if;
  for v_fact in select * from public.farm_facts(p_farmer) order by parcel_no loop
    select * into v_first from public.farm_land_matches(v_fact) m where not m.reviewed limit 1;
    if found and not coalesce(p_confirmed, false) then
      raise exception 'Possible duplicate farm: % looks like the land of % (%). Check the details, or save anyway.',
        'Farm ' || coalesce(v_fact.parcel_no, 1), v_first.full_name, array_to_string(v_first.reasons, ', ');
    end if;
    if found then
      for v_match in select * from public.farm_land_matches(v_fact) m where not m.reviewed loop
        perform public.record_farm_duplicate_review(p_farmer, v_match.farmer_id, 'kept', null, v_match.score, v_match.reasons);
      end loop;
    end if;
  end loop;
end;
$function$;

-- The form's farms as facts (one per farm block, Farm 1 first).
drop function if exists public.check_farm_duplicates(bigint, jsonb);
drop function if exists public.farm_fact_from_form(bigint, jsonb);
create function public.farm_fact_from_form(p_farmer_id bigint, p_farmer jsonb)
returns setof public.farm_fact
language plpgsql
stable security definer
set search_path = public
as $function$
declare
  v public.farm_fact;
  v_house text;
  v_home_brgy bigint;
  v_farms jsonb := p_farmer -> 'farms';
  fm jsonb;
  i integer := 0;
  v_cur record;
begin
  if p_farmer_id is not null then
    select a.house_no, coalesce(a.barangay_id, public.barangay_id_for(a.barangay)) into v_house, v_home_brgy
    from public.addresses a where a.farmer_id = p_farmer_id order by a.address_id limit 1;
  end if;
  v_home_brgy := coalesce(nullif(p_farmer ->> 'barangay_id', '')::bigint, v_home_brgy);
  if v_farms is null or jsonb_typeof(v_farms) <> 'array' then
    v_farms := jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'sitio_id', p_farmer -> 'farm_sitio_id', 'farm_location', p_farmer -> 'farm_location',
      'farm_size_hectares', p_farmer -> 'farm_size_hectares',
      'farm_latitude', p_farmer -> 'farm_latitude', 'farm_longitude', p_farmer -> 'farm_longitude')));
  end if;
  v.farmer_id := p_farmer_id;
  v.first_name := btrim(coalesce(p_farmer ->> 'first_name', ''));
  v.surname := btrim(coalesce(p_farmer ->> 'surname', ''));
  v.full_name := btrim(v.first_name || ' ' || v.surname);
  begin
    v.birth_date := nullif(p_farmer ->> 'birth_date', '')::date;
  exception when others then
    v.birth_date := null;
  end;
  v.rsbsa_no := btrim(coalesce(p_farmer ->> 'rsbsa_no', ''));
  v.sitio_id := nullif(p_farmer ->> 'sitio_id', '')::bigint;
  select name into v.sitio_name from public.sitios where id = v.sitio_id;
  -- Saved as the sitio/purok name (and an older house no., when there is one).
  v.address_key := public.norm_text(concat_ws(' ', v_house, v.sitio_name));
  v.contact_no := nullif(regexp_replace(coalesce(p_farmer ->> 'contact_no', ''), '\D', '', 'g'), '');
  for fm in select * from jsonb_array_elements(v_farms) loop
    i := i + 1;
    v.parcel_no := i;
    v.barangay_id := coalesce(nullif(fm ->> 'barangay_id', '')::bigint, v_home_brgy);
    begin
      v.farm_size := nullif(fm ->> 'farm_size_hectares', '')::numeric;
    exception when others then
      v.farm_size := null;
    end;
    v.farm_location := null;
    if nullif(fm ->> 'sitio_id', '') is not null then
      select name into v.farm_location from public.sitios where id = (fm ->> 'sitio_id')::bigint;
    else
      v.farm_location := nullif(btrim(coalesce(fm ->> 'farm_location', '')), '');
    end if;
    -- The point typed in the form, else the saved farm's.
    select p.farm_latitude, p.farm_longitude into v_cur from public.farm_parcels p
    where p_farmer_id is not null and p.farmer_id = p_farmer_id and p.parcel_id = nullif(fm ->> 'parcel_id', '')::bigint;
    if fm ? 'farm_latitude' then
      begin
        v.lat := nullif(fm ->> 'farm_latitude', '')::numeric;
        v.lng := nullif(fm ->> 'farm_longitude', '')::numeric;
      exception when others then
        v.lat := null;
        v.lng := null;
      end;
    else
      v.lat := v_cur.farm_latitude;
      v.lng := v_cur.farm_longitude;
    end if;
    return next v;
  end loop;
end;
$function$;

create function public.check_farm_duplicates(p_farmer_id bigint, p_farmer jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $function$
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can check farmers for duplicates.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'farmer_id', m.farmer_id, 'full_name', m.full_name, 'rsbsa_no', m.rsbsa_no, 'farm_size', m.farm_size,
      'score', m.score, 'level', m.level, 'reasons', to_jsonb(m.reasons), 'reviewed', m.reviewed, 'farm_no', m.farm_no
    ) order by m.score desc, m.full_name)
    from (
      select distinct on (x.farmer_id) x.*, fct.parcel_no as farm_no
      from public.farm_fact_from_form(p_farmer_id, p_farmer) fct
      cross join lateral public.farm_land_matches(fct) x
      where fct.barangay_id is not null
      order by x.farmer_id, x.score desc, fct.parcel_no
    ) m
  ), '[]'::jsonb);
end;
$function$;
revoke execute on function public.check_farm_duplicates(bigint, jsonb) from anon, public;
grant execute on function public.check_farm_duplicates(bigint, jsonb) to authenticated;
revoke execute on function public.farm_fact_from_form(bigint, jsonb) from anon, public;

-- The duplicate list: each pair of farmers once (their best-matching farms).
create or replace function public.list_possible_duplicate_farms()
returns table(farmer_a bigint, name_a text, rsbsa_a text, farmer_b bigint, name_b text, rsbsa_b text, barangay_id bigint, barangay text, score integer, level text, reasons text[])
language plpgsql
stable security definer
set search_path = public
as $function$
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can see possible duplicate farms.';
  end if;
  return query
  select x.fa, x.na, x.ra, x.fb, x.nb, x.rb, x.bid, x.bname, x.sc, x.lvl, x.rs from (
    select distinct on (a.farmer_id, b.farmer_id)
           a.farmer_id as fa, a.full_name as na, a.rsbsa_no as ra, b.farmer_id as fb, b.full_name as nb, b.rsbsa_no as rb,
           a.barangay_id as bid, br.name::text as bname, s.score as sc, public.farm_land_level(s.score) as lvl, s.reasons as rs
    from public.farm_facts() a
    join public.farm_facts() b on b.barangay_id = a.barangay_id and b.farmer_id > a.farmer_id
    left join public.barangays br on br.id = a.barangay_id
    cross join lateral public.farm_land_score(a, b, public.duplicate_radius_m()) s
    where s.score >= 45
      and not exists (
        select 1 from public.farm_duplicate_reviews r
        where r.farmer_a = a.farmer_id and r.farmer_b = b.farmer_id and r.score >= s.score
      )
    order by a.farmer_id, b.farmer_id, s.score desc
  ) x
  order by x.sc desc, x.bname, x.na;
end;
$function$;

-- ---- save_farmer: the farmer, their home address and their farms ----
create or replace function public.save_farmer(p_farmer_id bigint, p_farmer jsonb)
returns bigint
language plpgsql
set search_path = public
as $function$
declare
  v_id bigint;
  v_birth date;
  v_sitio bigint := nullif(p_farmer ->> 'sitio_id', '')::bigint;
  v_assoc bigint := nullif(p_farmer ->> 'association_id', '')::bigint;
  v_brgy bigint := nullif(p_farmer ->> 'barangay_id', '')::bigint;
  v_sex text := nullif(p_farmer ->> 'sex', '');
  v_status text := nullif(p_farmer ->> 'status', '');
  v_contact text := regexp_replace(coalesce(p_farmer ->> 'contact_no', ''), '\s', '', 'g');
  v_types bigint[];
  v_cur_types bigint[] := '{}';
  v_cur_sitio bigint;
  v_cur_assoc bigint;
  v_cur_org text;
  v_cur_brgy bigint;
  v_street text;
  v_org text;
  v_brgy_name text;
  -- Farms: what the form sent, checked, then written.
  v_farms jsonb := p_farmer -> 'farms';
  fm jsonb;
  v_checked jsonb := '[]'::jsonb;
  v_keep bigint[] := '{}';
  i integer := 0;
  v_label text;
  v_parcel bigint;
  v_cur_pid bigint;
  v_cur_pbrgy bigint;
  v_cur_psitio bigint;
  v_cur_ploc text;
  v_cur_plat numeric;
  v_cur_plng numeric;
  v_fsize numeric;
  v_fbrgy bigint;
  v_fsitio bigint;
  v_floc text;
  v_fown text;
  v_fpcic boolean;
  v_set_point boolean;
  v_lat numeric;
  v_lng numeric;
  -- "Save anyway" on the possible duplicate farm warning.
  v_confirmed boolean := coalesce(nullif(p_farmer ->> 'land_duplicate_confirmed', '')::boolean, false);
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can register or edit farmers.';
  end if;
  if btrim(coalesce(p_farmer ->> 'first_name', '')) = '' or btrim(coalesce(p_farmer ->> 'surname', '')) = '' then
    raise exception 'First name and last name are required.';
  end if;
  if v_sex is null or v_sex not in ('male', 'female') then
    raise exception 'Choose the sex.';
  end if;
  v_birth := nullif(p_farmer ->> 'birth_date', '')::date;
  if v_birth is null or v_birth > current_date then
    raise exception 'Enter a realistic birth date — not in the future.';
  end if;
  if v_contact !~ '^09[0-9]{9}$' then
    raise exception 'Enter an 11-digit mobile number starting with 09.';
  end if;
  if p_farmer_id is null then
    v_status := 'active';
  elsif v_status is null or v_status not in ('active', 'inactive') then
    raise exception 'Choose a status (Active or Inactive).';
  end if;

  if p_farmer_id is not null then
    select f.association_id, f.org_affiliation into v_cur_assoc, v_cur_org
    from public.farmers f where f.farmer_id = p_farmer_id and f.deleted_at is null;
    select a.sitio_id, coalesce(a.barangay_id, public.barangay_id_for(a.barangay))
      into v_cur_sitio, v_cur_brgy
    from public.addresses a where a.farmer_id = p_farmer_id order by a.address_id limit 1;
    select coalesce(array_agg(farmer_type_id), '{}') into v_cur_types
    from public.farmer_farmer_types where farmer_id = p_farmer_id;
  end if;

  begin
    select coalesce(array_agg(distinct x::bigint), '{}') into v_types
    from jsonb_array_elements_text(coalesce(p_farmer -> 'farmer_type_ids', '[]'::jsonb)) as x;
  exception when others then
    raise exception 'Choose the types of farmer from the list.';
  end;
  if cardinality(v_types) = 0 then
    raise exception 'Choose at least one type of farmer.';
  end if;
  if exists (
    select 1 from unnest(v_types) as t(id)
    where not exists (select 1 from public.farmer_types ft where ft.id = t.id and (ft.is_active or ft.id = any (v_cur_types)))
  ) then
    raise exception 'Choose the types of farmer from the list.';
  end if;

  if not (p_farmer ? 'barangay_id') then
    v_brgy := v_cur_brgy;
  end if;
  if v_brgy is not null then
    select name into v_brgy_name from public.barangays where id = v_brgy and (is_active or id = v_cur_brgy);
  end if;
  if v_brgy_name is null then
    raise exception 'Choose the barangay from the list.';
  end if;

  if v_sitio is not null then
    select name into v_street from public.sitios where id = v_sitio and ((is_active and barangay_id = v_brgy) or id = v_cur_sitio);
  end if;
  if v_street is null then
    raise exception 'Choose the sitio/purok from the barangay''s list.';
  end if;
  if v_assoc is not null then
    select name into v_org from public.associations where id = v_assoc and ((is_active and barangay_id = v_brgy) or id = v_cur_assoc);
    if v_org is null then
      raise exception 'Choose the farmers'' association from the barangay''s list.';
    end if;
  elsif v_cur_assoc is null and v_cur_org is not null
        and btrim(coalesce(p_farmer ->> 'org_affiliation', '')) = v_cur_org then
    v_org := v_cur_org;
  end if;

  -- The older single-farm payload: one farm in the home barangay, kept as
  -- the farmer's Farm 1.
  if v_farms is null or jsonb_typeof(v_farms) <> 'array' then
    v_farms := jsonb_build_array(
      jsonb_build_object(
        'parcel_id', (select p.parcel_id from public.farm_parcels p where p_farmer_id is not null and p.farmer_id = p_farmer_id order by p.parcel_no, p.parcel_id limit 1),
        'barangay_id', v_brgy, 'sitio_id', p_farmer -> 'farm_sitio_id', 'farm_location', p_farmer -> 'farm_location',
        'farm_size_hectares', p_farmer -> 'farm_size_hectares', 'ownership_type', p_farmer -> 'ownership_type',
        'is_pcic_insured', p_farmer -> 'is_pcic_insured')
      || case when p_farmer ? 'farm_latitude'
           then jsonb_build_object('farm_latitude', p_farmer -> 'farm_latitude', 'farm_longitude', p_farmer -> 'farm_longitude')
           else '{}'::jsonb end);
  end if;
  if jsonb_array_length(v_farms) = 0 then
    raise exception 'Add at least one farm.';
  end if;
  if jsonb_array_length(v_farms) > 20 then
    raise exception 'A farmer can have up to 20 farms.';
  end if;

  -- Each farm is checked like Farm 1 always was, before anything is written.
  for fm in select * from jsonb_array_elements(v_farms) loop
    i := i + 1;
    v_label := 'Farm ' || i;
    v_parcel := nullif(fm ->> 'parcel_id', '')::bigint;
    v_cur_pid := null; v_cur_pbrgy := null; v_cur_psitio := null; v_cur_ploc := null; v_cur_plat := null; v_cur_plng := null;
    if v_parcel is not null then
      select p.parcel_id, p.barangay_id, p.sitio_id, p.farm_location, p.farm_latitude, p.farm_longitude
        into v_cur_pid, v_cur_pbrgy, v_cur_psitio, v_cur_ploc, v_cur_plat, v_cur_plng
      from public.farm_parcels p where p.parcel_id = v_parcel and p.farmer_id = p_farmer_id;
      if v_cur_pid is null then
        raise exception '% is no longer on this farmer''s record — refresh and try again.', v_label;
      end if;
    end if;
    begin
      v_fsize := nullif(fm ->> 'farm_size_hectares', '')::numeric;
    exception when others then
      raise exception '%: enter the farm size as a number.', v_label;
    end;
    if v_fsize is null or v_fsize <= 0 then
      raise exception '%: farm size must be greater than 0.', v_label;
    end if;
    v_fown := nullif(btrim(coalesce(fm ->> 'ownership_type', '')), '');
    if v_fown is null then
      raise exception '%: choose the ownership / tenurial status.', v_label;
    end if;
    v_fbrgy := coalesce(nullif(fm ->> 'barangay_id', '')::bigint, v_brgy);
    if not exists (select 1 from public.barangays where id = v_fbrgy and (is_active or id = v_cur_pbrgy)) then
      raise exception '%: choose the barangay from the list.', v_label;
    end if;
    v_fsitio := nullif(fm ->> 'sitio_id', '')::bigint;
    v_floc := null;
    if v_fsitio is not null then
      select name into v_floc from public.sitios
      where id = v_fsitio and ((is_active and barangay_id = v_fbrgy) or id = v_cur_psitio);
      if v_floc is null then
        raise exception '%: choose the sitio/purok from that barangay''s list.', v_label;
      end if;
    elsif v_cur_psitio is null and v_cur_ploc is not null
          and btrim(coalesce(fm ->> 'farm_location', '')) = v_cur_ploc then
      -- An older farm location that isn't on the list, sent back unchanged.
      v_floc := v_cur_ploc;
    end if;
    v_fpcic := case lower(coalesce(fm ->> 'is_pcic_insured', '')) when 'true' then true when 'false' then false else null end;
    v_set_point := fm ? 'farm_latitude';
    v_lat := null;
    v_lng := null;
    if v_set_point then
      begin
        v_lat := nullif(btrim(coalesce(fm ->> 'farm_latitude', '')), '')::numeric;
        v_lng := nullif(btrim(coalesce(fm ->> 'farm_longitude', '')), '')::numeric;
      exception when others then
        raise exception '%: enter the latitude and longitude as numbers (e.g. 7.8650 and 123.5170).', v_label;
      end;
      if (v_lat is null) <> (v_lng is null) then
        raise exception '%: enter both the latitude and longitude, or leave both blank.', v_label;
      end if;
      if v_lat is not null and not (v_lat between 4 and 22 and v_lng between 116 and 127) then
        raise exception '%: enter a location in the Philippines (latitude 4 to 22, longitude 116 to 127).', v_label;
      end if;
    end if;
    if v_parcel is not null then
      v_keep := v_keep || v_parcel;
    end if;
    v_checked := v_checked || jsonb_build_array(jsonb_build_object(
      'no', i, 'parcel_id', v_parcel, 'size', v_fsize, 'ownership', v_fown, 'barangay_id', v_fbrgy,
      'sitio_id', v_fsitio, 'location', v_floc, 'pcic', v_fpcic, 'set_point', v_set_point,
      'lat', v_lat, 'lng', v_lng,
      'point_changed', v_set_point and (v_lat is distinct from v_cur_plat or v_lng is distinct from v_cur_plng)));
  end loop;

  if p_farmer_id is null then
    insert into public.farmers (
      rsbsa_no, surname, first_name, middle_name, sex, birth_date, contact_no, org_affiliation, association_id, status, created_by
    ) values (
      btrim(p_farmer ->> 'rsbsa_no'), btrim(p_farmer ->> 'surname'), btrim(p_farmer ->> 'first_name'),
      nullif(btrim(p_farmer ->> 'middle_name'), ''), v_sex::public.sex_type, v_birth,
      v_contact, v_org, v_assoc, v_status::public.farmer_status, auth.uid()
    )
    returning farmer_id into v_id;

    insert into public.addresses (farmer_id, street, sitio_id, barangay, barangay_id, municipality, province)
    values (v_id, v_street, v_sitio, v_brgy_name, v_brgy, 'Labangan', 'Zamboanga del Sur');
  else
    update public.farmers set
      rsbsa_no = btrim(p_farmer ->> 'rsbsa_no'),
      surname = btrim(p_farmer ->> 'surname'),
      first_name = btrim(p_farmer ->> 'first_name'),
      middle_name = nullif(btrim(p_farmer ->> 'middle_name'), ''),
      sex = v_sex::public.sex_type,
      birth_date = v_birth,
      contact_no = v_contact,
      org_affiliation = v_org,
      association_id = v_assoc,
      status = v_status::public.farmer_status
    where farmer_id = p_farmer_id and deleted_at is null
    returning farmer_id into v_id;
    if v_id is null then
      raise exception 'That farmer record no longer exists — refresh and try again.';
    end if;

    update public.addresses set
      street = v_street,
      sitio_id = v_sitio,
      barangay = v_brgy_name,
      barangay_id = v_brgy,
      municipality = 'Labangan',
      province = 'Zamboanga del Sur'
    where farmer_id = v_id;
    if not found then
      insert into public.addresses (farmer_id, street, sitio_id, barangay, barangay_id, municipality, province)
      values (v_id, v_street, v_sitio, v_brgy_name, v_brgy, 'Labangan', 'Zamboanga del Sur');
    end if;

    -- Farms taken off in the form.
    delete from public.farm_parcels where farmer_id = v_id and parcel_id <> all (v_keep);
  end if;

  for fm in select * from jsonb_array_elements(v_checked) loop
    v_parcel := nullif(fm ->> 'parcel_id', '')::bigint;
    if v_parcel is null then
      insert into public.farm_parcels (farmer_id, parcel_no, barangay_id, farm_location, sitio_id, farm_size_hectares, ownership_type,
                                       is_pcic_insured, farm_latitude, farm_longitude, farm_location_source, farm_location_set_at)
      values (v_id, (fm ->> 'no')::int, (fm ->> 'barangay_id')::bigint, fm ->> 'location', nullif(fm ->> 'sitio_id', '')::bigint,
              (fm ->> 'size')::numeric, fm ->> 'ownership', (fm ->> 'pcic')::boolean,
              nullif(fm ->> 'lat', '')::numeric, nullif(fm ->> 'lng', '')::numeric,
              case when nullif(fm ->> 'lat', '') is not null then 'admin' end,
              case when nullif(fm ->> 'lat', '') is not null then now() end);
    else
      update public.farm_parcels set
        parcel_no = (fm ->> 'no')::int,
        barangay_id = (fm ->> 'barangay_id')::bigint,
        farm_location = fm ->> 'location',
        sitio_id = nullif(fm ->> 'sitio_id', '')::bigint,
        farm_size_hectares = (fm ->> 'size')::numeric,
        ownership_type = fm ->> 'ownership',
        is_pcic_insured = (fm ->> 'pcic')::boolean
      where parcel_id = v_parcel;
      -- A point typed in (or cleared) by the MAO Admin; an unchanged one
      -- keeps where it came from.
      if (fm ->> 'point_changed')::boolean then
        update public.farm_parcels set
          farm_latitude = nullif(fm ->> 'lat', '')::numeric,
          farm_longitude = nullif(fm ->> 'lng', '')::numeric,
          farm_location_source = case when nullif(fm ->> 'lat', '') is not null then 'admin' end,
          farm_location_set_at = case when nullif(fm ->> 'lat', '') is not null then now() end
        where parcel_id = v_parcel;
      end if;
    end if;
  end loop;

  delete from public.farmer_farmer_types where farmer_id = v_id and farmer_type_id <> all (v_types);
  insert into public.farmer_farmer_types (farmer_id, farmer_type_id)
  select v_id, t from unnest(v_types) as t
  on conflict do nothing;

  -- The land check (Active farmers, every farm): a possible duplicate not
  -- decided yet is saved only after the warning ("Save anyway").
  if v_status = 'active' then
    perform public.farm_land_check_on_save(v_id, v_confirmed);
  end if;
  return v_id;
end;
$function$;

-- ---- Allocation: the farms in the distribution's barangay (all farms when none there) ----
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
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only MAO Admin can tag distribution beneficiaries.';
  end if;
  select allocation_per_hectare, unit into v_commodity_rate, v_unit from public.commodities where commodity_id = p_commodity_id;
  select program_name, barangay_id into v_program, v_event_brgy from public.distribution_events where event_id = p_event_id;

  select coalesce(array_agg((elem ->> 'farmer_id')::bigint), '{}')
    into incoming_farmer_ids
    from jsonb_array_elements(p_beneficiaries) elem;

  -- No rate: the quantities not marked as adjustments are an equal split of
  -- the rest (they differ by at most one unit, or 0.01). Rows saved before
  -- with the same quantity are left as they are.
  if v_commodity_rate is null then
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
        raise exception 'Enter a rate above 0 and up to 1,000 kg per hectare.';
      end if;
      -- No farm size on record: the computed quantity is 0.
      v_computed := case when v_rate is null then null else round(coalesce(v_size, 0) * v_rate, 2) end;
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
      farm_size_hectares, quantity_adjusted, adjustment_reason, rate_kg_per_ha
    ) values (
      p_event_id, p_commodity_id, v_farmer, v_qty,
      coalesce((b ->> 'acknowledgement_status')::public.beneficiary_acknowledgement_status, 'pending'),
      case when (b ->> 'acknowledgement_status') = 'received' then now() else null end,
      nullif(b ->> 'duplicate_override_reason', ''), auth.uid(),
      v_size, v_adjusted, v_reason, v_rate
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
      rate_kg_per_ha = excluded.rate_kg_per_ha
    returning claim_id into v_claim;

    -- A new adjustment: its history, and a line in the Activity Log.
    if v_files is not null then
      insert into public.distribution_claim_adjustments (event_id, claim_id, farmer_id, commodity_id, old_quantity, new_quantity, reason, attachments, adjusted_by)
      values (p_event_id, v_claim, v_farmer, p_commodity_id,
              case when v_found then v_old.quantity_received else v_computed end,
              v_qty, v_reason, v_files, auth.uid());
      insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
      values (auth.uid(), 'mao_admin', 'distribution_claims', 'update', v_claim::text,
              format('Quantity adjusted for %s in %s: %s → %s %s. Reason: %s (%s document%s)',
                     coalesce(v_name, 'a farmer'), coalesce(v_program, 'a distribution'),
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

CREATE OR REPLACE FUNCTION public.distribution_eligible_farmers(p_commodity_id bigint, p_program_name text, p_year integer, p_exclude_event_id bigint DEFAULT NULL::bigint, p_barangay_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(farmer_id bigint, rsbsa_no text, first_name text, surname text, barangay text, sitio_purok text, crop_type text, farm_size_hectares numeric, avatar_url text, seed_program_id bigint, duplicate_program text, duplicate_date date, duplicate_quantity numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with enrolled as (
    select exists (
      select 1 from public.farmers x
      where x.seed_program_id = p_commodity_id and x.deleted_at is null and x.status = 'active'
        and (p_barangay_id is null or public.farmer_barangay_id(x.farmer_id) = p_barangay_id)
    ) as any_enrolled
  )
  select f.farmer_id, f.rsbsa_no, f.first_name, f.surname,
         coalesce(addr.barangay, ''), addr.street,
         crop.crop_type, public.farmer_farm_size_in(f.farmer_id, p_barangay_id), p.avatar_url, f.seed_program_id,
         dup.program_name, dup.event_date, dup.quantity_received
  from public.farmers f
  cross join enrolled
  join public.commodities c on c.commodity_id = p_commodity_id
  left join lateral (
    select a.barangay, a.street from public.addresses a where a.farmer_id = f.farmer_id limit 1
  ) addr on true
  left join lateral (
    select cr.crop_type from public.farm_parcels fp join public.crops cr on cr.parcel_id = fp.parcel_id
    where fp.farmer_id = f.farmer_id order by fp.parcel_id limit 1
  ) crop on true
  left join public.profiles p on p.id = f.profile_id
  left join lateral (
    select * from public.find_duplicate_distribution(f.farmer_id, p_commodity_id, p_program_name, p_year, p_exclude_event_id)
  ) dup on nullif(btrim(coalesce(p_program_name, '')), '') is not null
  where public.current_role() = 'mao_admin'
    and (p_barangay_id is null or public.farmer_barangay_id(f.farmer_id) = p_barangay_id)
    and f.deleted_at is null
    and f.status = 'active'
    and case when enrolled.any_enrolled then f.seed_program_id = p_commodity_id
             else lower(btrim(crop.crop_type)) = lower(btrim(c.category)) end
  order by f.surname, f.first_name
$function$;

CREATE OR REPLACE FUNCTION public.farmers_of_type(p_farmer_type_id bigint, p_barangay_id bigint, p_commodity_id bigint DEFAULT NULL::bigint, p_program_name text DEFAULT NULL::text, p_year integer DEFAULT NULL::integer, p_exclude_event_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(farmer_id bigint, rsbsa_no text, first_name text, surname text, barangay text, sitio_purok text, farm_size_hectares numeric, avatar_url text, duplicate_program text, duplicate_date date, duplicate_quantity numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select f.farmer_id, f.rsbsa_no, f.first_name, f.surname, coalesce(addr.barangay, ''), addr.street,
         public.farmer_farm_size_in(f.farmer_id, p_barangay_id), p.avatar_url,
         dup.program_name, dup.event_date, dup.quantity_received
  from public.farmers f
  join public.farmer_farmer_types t on t.farmer_id = f.farmer_id and t.farmer_type_id = p_farmer_type_id
  left join lateral (
    select a.barangay, a.street from public.addresses a where a.farmer_id = f.farmer_id order by a.address_id limit 1
  ) addr on true
  left join public.profiles p on p.id = f.profile_id
  left join lateral (
    select * from public.find_duplicate_distribution(f.farmer_id, p_commodity_id, p_program_name, coalesce(p_year, extract(year from now())::int), p_exclude_event_id)
  ) dup on p_commodity_id is not null and nullif(btrim(coalesce(p_program_name, '')), '') is not null
  where public.current_role() = 'mao_admin'
    and f.deleted_at is null
    and f.status = 'active'
    and p.role is distinct from 'fa_president'
    and (p_barangay_id is null or public.farmer_barangay_id(f.farmer_id) = p_barangay_id)
  order by f.surname, f.first_name
$function$;

-- ---- A barangay is used by the farmers who live there or farm there ----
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
  where public.current_role() = 'mao_admin';
$function$;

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
  else
    raise exception 'Unknown list.';
  end if;
  return v;
end;
$function$;
