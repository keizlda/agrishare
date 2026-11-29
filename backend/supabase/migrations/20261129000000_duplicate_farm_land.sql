-- Possible duplicate farm land (Nov 29, 2026).
--
-- 1. Farm GPS: each farm (its first parcel) can have a point — filled from
--    the farmer's first approved proof of planting, or set by the MAO Admin
--    in Edit Farmer (which always wins).
-- 2. Land check: a new or edited farmer is compared with the other Active
--    farmers of the same barangay. Each matching factor adds points:
--      farms within the set distance (default 50 m) ..... 45  (very strong)
--      same contact number .............................. 35  (strong)
--      same sitio/purok ................................. 20  (strong)
--      same home address (beyond the sitio/purok) ....... 15  (strong)
--      same farm size (to 0.01 ha) ...................... 25  (strong)
--      or farm size within ±10% ......................... 10  (medium)
--      same farm location ............................... 10  (medium)
--    55 or more = High (likely the same land), 45–54 = Medium (possible),
--    below 45 = Low (ignored). The home address is saved as the sitio/purok
--    name, so it only adds points when it says more than that (a house no.
--    or street); otherwise it's the same fact as the sitio/purok.
--    A High or Medium pair needs a reason to save ("Tenant on part of the
--    land"); the reason is kept and logged. The MAO Admin also has a list of
--    such pairs, with "Not a duplicate".
-- 3. Proof of planting: a submission whose GPS point is within the set
--    distance of another farmer's farm point or proof of planting (not
--    rejected) is marked "Possible duplicate location", with the nearest
--    matches kept for the MAO Admin and the barangay's Farmers' Association
--    President (never shown to the farmer).

-- ------------------------------------------------------------ farm points
alter table public.farm_parcels
  add column farm_latitude numeric(9, 6),
  add column farm_longitude numeric(9, 6),
  add column farm_location_source text,
  add column farm_location_set_at timestamptz;
alter table public.farm_parcels
  add constraint farm_parcels_point_valid check (
    (farm_latitude is null) = (farm_longitude is null)
    and (farm_latitude is null or (farm_latitude between -90 and 90 and farm_longitude between -180 and 180))
  ),
  add constraint farm_parcels_point_source check (farm_location_source is null or farm_location_source in ('proof_of_planting', 'admin'));
comment on column public.farm_parcels.farm_location_source is 'Where the farm point came from: proof_of_planting (the first approved one) or admin (set in Edit Farmer).';

-- How close is "the same place" (meters); the MAO Admin can change it.
alter table public.org_settings add column duplicate_location_radius_m integer not null default 50;
alter table public.org_settings add constraint org_settings_radius_range check (duplicate_location_radius_m between 10 and 1000);

create or replace function public.duplicate_radius_m()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select duplicate_location_radius_m from public.org_settings limit 1), 50)
$$;

-- Meters between two points (Haversine).
create or replace function public.distance_m(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric)
returns double precision
language sql
immutable
as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians((lat2 - lat1)::float8) / 2), 2)
    + cos(radians(lat1::float8)) * cos(radians(lat2::float8)) * power(sin(radians((lng2 - lng1)::float8) / 2), 2)
  )))
$$;

-- Text for comparing: lowercase, no punctuation, single spaces.
create or replace function public.norm_text(t text)
returns text
language sql
immutable
as $$
  select nullif(btrim(regexp_replace(regexp_replace(lower(coalesce(t, '')), '[^[:alnum:] ]', ' ', 'g'), '\s+', ' ', 'g')), '')
$$;

-- ------------------------------------------------------------ land check
-- What the land check compares, per farmer.
create type public.farm_fact as (
  farmer_id bigint,
  full_name text,
  rsbsa_no text,
  barangay_id bigint,
  sitio_id bigint,
  sitio_name text,
  address_key text,
  farm_size numeric,
  farm_location text,
  contact_no text,
  lat numeric,
  lng numeric
);

-- Active farmers (or one farmer) as facts. (Internal.)
create or replace function public.farm_facts(p_farmer bigint default null)
returns setof public.farm_fact
language sql
stable
security definer
set search_path = public
as $$
  select f.farmer_id,
         btrim(f.first_name || ' ' || f.surname),
         f.rsbsa_no,
         coalesce(a.barangay_id, public.barangay_id_for(a.barangay)),
         a.sitio_id,
         coalesce(s.name, a.street),
         public.norm_text(concat_ws(' ', a.house_no, a.street)),
         p.farm_size_hectares,
         p.farm_location,
         nullif(regexp_replace(coalesce(f.contact_no, ''), '\D', '', 'g'), ''),
         p.farm_latitude,
         p.farm_longitude
  from public.farmers f
  left join lateral (select * from public.addresses x where x.farmer_id = f.farmer_id order by x.address_id limit 1) a on true
  left join public.sitios s on s.id = a.sitio_id
  left join lateral (select * from public.farm_parcels y where y.farmer_id = f.farmer_id order by y.parcel_no, y.parcel_id limit 1) p on true
  where f.deleted_at is null and f.status = 'active'
    and (p_farmer is null or f.farmer_id = p_farmer)
$$;
revoke execute on function public.farm_facts(bigint) from anon, public, authenticated;

-- Two farms' likelihood of being the same land: the points and the reasons.
create or replace function public.farm_land_score(a public.farm_fact, b public.farm_fact, p_radius integer, out score integer, out reasons text[])
language plpgsql
immutable
as $$
declare
  v_d double precision;
  v_sitio_addr text := public.norm_text(a.sitio_name);
  v_loc_a text := public.norm_text(a.farm_location);
  v_loc_b text := public.norm_text(b.farm_location);
begin
  score := 0;
  reasons := '{}';
  if a.lat is not null and b.lat is not null then
    v_d := public.distance_m(a.lat, a.lng, b.lat, b.lng);
    if v_d <= p_radius then
      score := score + 45;
      reasons := reasons || format('farms %s m apart', round(v_d)::int);
    end if;
  end if;
  if a.contact_no is not null and a.contact_no = b.contact_no then
    score := score + 35;
    reasons := reasons || 'same contact number'::text;
  end if;
  if a.sitio_id is not null and a.sitio_id = b.sitio_id then
    score := score + 20;
    if a.address_key is not null and a.address_key = b.address_key then
      if a.address_key is distinct from v_sitio_addr then
        score := score + 15;
        reasons := reasons || format('same purok (%s) and same address', a.sitio_name);
      else
        reasons := reasons || format('same purok and address (%s)', a.sitio_name);
      end if;
    else
      reasons := reasons || format('same purok (%s)', a.sitio_name);
    end if;
  elsif a.address_key is not null and a.address_key = b.address_key then
    score := score + 15;
    reasons := reasons || 'same address'::text;
  end if;
  if a.farm_size is not null and b.farm_size is not null and a.farm_size > 0 and b.farm_size > 0 then
    if abs(a.farm_size - b.farm_size) < 0.005 then
      score := score + 25;
      reasons := reasons || format('same farm size (%s ha vs %s ha)', trim_scale(a.farm_size), trim_scale(b.farm_size));
    elsif abs(a.farm_size - b.farm_size) <= 0.10 * greatest(a.farm_size, b.farm_size) then
      score := score + 10;
      reasons := reasons || format('similar farm size (%s ha vs %s ha)', trim_scale(a.farm_size), trim_scale(b.farm_size));
    end if;
  end if;
  if v_loc_a is not null and v_loc_a = v_loc_b then
    score := score + 10;
    reasons := reasons || format('same farm location (%s)', a.farm_location);
  end if;
  score := least(score, 100);
end;
$$;

create or replace function public.farm_land_level(p_score integer)
returns text
language sql
immutable
as $$
  select case when p_score >= 55 then 'high' when p_score >= 45 then 'medium' else 'low' end
$$;

-- What was decided about a pair: kept (saved anyway, with a reason) or
-- "Not a duplicate". A pair comes back only if its score goes up.
create table public.farm_duplicate_reviews (
  farmer_a bigint not null references public.farmers (farmer_id) on delete cascade,
  farmer_b bigint not null references public.farmers (farmer_id) on delete cascade,
  decision text not null check (decision in ('kept', 'not_duplicate')),
  reason text,
  score integer not null,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz not null default now(),
  primary key (farmer_a, farmer_b),
  check (farmer_a < farmer_b)
);
alter table public.farm_duplicate_reviews enable row level security;
create policy "farm_duplicate_reviews: MAO reads" on public.farm_duplicate_reviews
  for select using (public.current_role() = 'mao_admin');
revoke all on public.farm_duplicate_reviews from anon, authenticated;
grant select on public.farm_duplicate_reviews to authenticated;

-- A farm's possible duplicates in its barangay (score 45 or more), highest
-- first. (Internal.)
create or replace function public.farm_land_matches(p_fact public.farm_fact)
returns table (farmer_id bigint, full_name text, rsbsa_no text, farm_size numeric, score integer, level text, reasons text[], reviewed boolean)
language sql
stable
security definer
set search_path = public
as $$
  select o.farmer_id, o.full_name, o.rsbsa_no, o.farm_size, sc.score, public.farm_land_level(sc.score), sc.reasons,
         exists (
           select 1 from public.farm_duplicate_reviews r
           where r.farmer_a = least(o.farmer_id, p_fact.farmer_id) and r.farmer_b = greatest(o.farmer_id, p_fact.farmer_id)
             and r.score >= sc.score
         )
  from public.farm_facts() o
  cross join lateral public.farm_land_score(p_fact, o, public.duplicate_radius_m()) sc
  where o.barangay_id = p_fact.barangay_id
    and o.farmer_id is distinct from p_fact.farmer_id
    and sc.score >= 45
  order by sc.score desc, o.full_name
$$;
revoke execute on function public.farm_land_matches(public.farm_fact) from anon, public, authenticated;

-- The facts of a farmer as the Add/Edit form has them (not saved yet).
create or replace function public.farm_fact_from_form(p_farmer_id bigint, p_farmer jsonb)
returns public.farm_fact
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.farm_fact;
  v_cur public.farm_fact;
  v_house text;
  v_farm_sitio bigint := nullif(p_farmer ->> 'farm_sitio_id', '')::bigint;
begin
  if p_farmer_id is not null then
    select * into v_cur from public.farm_facts(p_farmer_id);
    select a.house_no into v_house from public.addresses a where a.farmer_id = p_farmer_id order by a.address_id limit 1;
  end if;
  v.farmer_id := p_farmer_id;
  v.full_name := btrim(coalesce(p_farmer ->> 'first_name', '') || ' ' || coalesce(p_farmer ->> 'surname', ''));
  v.rsbsa_no := btrim(coalesce(p_farmer ->> 'rsbsa_no', ''));
  v.barangay_id := coalesce(nullif(p_farmer ->> 'barangay_id', '')::bigint, v_cur.barangay_id);
  v.sitio_id := nullif(p_farmer ->> 'sitio_id', '')::bigint;
  select name into v.sitio_name from public.sitios where id = v.sitio_id;
  -- Saved as the sitio/purok name (and an older house no., when there is one).
  v.address_key := public.norm_text(concat_ws(' ', v_house, v.sitio_name));
  v.farm_size := nullif(p_farmer ->> 'farm_size_hectares', '')::numeric;
  if v_farm_sitio is not null then
    select name into v.farm_location from public.sitios where id = v_farm_sitio;
  else
    v.farm_location := nullif(btrim(coalesce(p_farmer ->> 'farm_location', '')), '');
  end if;
  v.contact_no := nullif(regexp_replace(coalesce(p_farmer ->> 'contact_no', ''), '\D', '', 'g'), '');
  if p_farmer ? 'farm_latitude' then
    v.lat := nullif(p_farmer ->> 'farm_latitude', '')::numeric;
    v.lng := nullif(p_farmer ->> 'farm_longitude', '')::numeric;
  else
    v.lat := v_cur.lat;
    v.lng := v_cur.lng;
  end if;
  return v;
end;
$$;
revoke execute on function public.farm_fact_from_form(bigint, jsonb) from anon, public, authenticated;

-- MAO Admin, Add/Edit Farmer ("Check for duplicates", and before saving):
-- the farm's possible duplicates as the form has it.
create or replace function public.check_farm_duplicates(p_farmer_id bigint, p_farmer jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_fact public.farm_fact;
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can check farmers for duplicates.';
  end if;
  v_fact := public.farm_fact_from_form(p_farmer_id, p_farmer);
  if v_fact.barangay_id is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'farmer_id', m.farmer_id, 'full_name', m.full_name, 'rsbsa_no', m.rsbsa_no, 'farm_size', m.farm_size,
      'score', m.score, 'level', m.level, 'reasons', to_jsonb(m.reasons), 'reviewed', m.reviewed
    ) order by m.score desc, m.full_name)
    from public.farm_land_matches(v_fact) m
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.check_farm_duplicates(bigint, jsonb) from anon, public;
grant execute on function public.check_farm_duplicates(bigint, jsonb) to authenticated;

-- Records the decision on a pair (and logs it). (Internal.)
create or replace function public.record_farm_duplicate_review(p_a bigint, p_b bigint, p_decision text, p_reason text, p_score integer, p_reasons text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a text;
  v_b text;
  v_brgy bigint;
begin
  select btrim(first_name || ' ' || surname) into v_a from public.farmers where farmer_id = p_a;
  select btrim(first_name || ' ' || surname) into v_b from public.farmers where farmer_id = p_b;
  v_brgy := public.farmer_barangay_id(p_a);
  insert into public.farm_duplicate_reviews (farmer_a, farmer_b, decision, reason, score, reviewed_by, reviewed_at)
  values (least(p_a, p_b), greatest(p_a, p_b), p_decision, nullif(btrim(coalesce(p_reason, '')), ''), p_score, auth.uid(), now())
  on conflict (farmer_a, farmer_b) do update
    set decision = excluded.decision, reason = excluded.reason, score = excluded.score,
        reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
  values (auth.uid(), public.current_role(), 'farm_duplicate_reviews', 'insert', p_a::text,
          case p_decision
            when 'kept' then format('Possible duplicate farm saved anyway: %s and %s — reason: %s', v_a, v_b, btrim(p_reason))
            else format('Not a duplicate farm: %s and %s%s', v_a, v_b, coalesce(' — ' || nullif(btrim(coalesce(p_reason, '')), ''), ''))
          end,
          jsonb_build_object('new', jsonb_build_object('decision', p_decision, 'reason', p_reason, 'score', p_score, 'reasons', to_jsonb(p_reasons))),
          jsonb_build_object('farmer_ids', jsonb_build_array(p_a, p_b)), v_brgy);
end;
$$;
revoke execute on function public.record_farm_duplicate_review(bigint, bigint, text, text, integer, text[]) from anon, public, authenticated;

-- MAO Admin: every possible duplicate pair not decided yet (High and
-- Medium), highest first.
create or replace function public.list_possible_duplicate_farms()
returns table (
  farmer_a bigint, name_a text, rsbsa_a text, farmer_b bigint, name_b text, rsbsa_b text,
  barangay_id bigint, barangay text, score integer, level text, reasons text[]
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can see possible duplicate farms.';
  end if;
  return query
  select a.farmer_id, a.full_name, a.rsbsa_no, b.farmer_id, b.full_name, b.rsbsa_no,
         a.barangay_id, br.name::text, sc.score, public.farm_land_level(sc.score), sc.reasons
  from public.farm_facts() a
  join public.farm_facts() b on b.barangay_id = a.barangay_id and b.farmer_id > a.farmer_id
  left join public.barangays br on br.id = a.barangay_id
  cross join lateral public.farm_land_score(a, b, public.duplicate_radius_m()) sc
  where sc.score >= 45
    and not exists (
      select 1 from public.farm_duplicate_reviews r
      where r.farmer_a = a.farmer_id and r.farmer_b = b.farmer_id and r.score >= sc.score
    )
  order by sc.score desc, br.name, a.full_name;
end;
$$;
revoke execute on function public.list_possible_duplicate_farms() from anon, public;
grant execute on function public.list_possible_duplicate_farms() to authenticated;

-- MAO Admin: "Not a duplicate" on a pair (an optional note).
create or replace function public.dismiss_duplicate_farm(p_farmer_a bigint, p_farmer_b bigint, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a public.farm_fact;
  v_b public.farm_fact;
  v_score integer;
  v_reasons text[];
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can decide on possible duplicate farms.';
  end if;
  select * into v_a from public.farm_facts(p_farmer_a);
  select * into v_b from public.farm_facts(p_farmer_b);
  if v_a.farmer_id is null or v_b.farmer_id is null or p_farmer_a = p_farmer_b then
    raise exception 'Those farmers are no longer on the list.';
  end if;
  select s.score, s.reasons into v_score, v_reasons from public.farm_land_score(v_a, v_b, public.duplicate_radius_m()) s;
  perform public.record_farm_duplicate_review(p_farmer_a, p_farmer_b, 'not_duplicate', p_reason, v_score, v_reasons);
end;
$$;
revoke execute on function public.dismiss_duplicate_farm(bigint, bigint, text) from anon, public;
grant execute on function public.dismiss_duplicate_farm(bigint, bigint, text) to authenticated;

-- ------------------------------------------------------------ save_farmer
-- As before, plus: the farm point (set by the MAO Admin), and the land
-- check — a High or Medium pair not decided yet needs a reason
-- (land_duplicate_reason), which is kept and logged.
create or replace function public.save_farmer(p_farmer_id bigint, p_farmer jsonb)
 returns bigint
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_id bigint;
  v_parcel bigint;
  v_birth date;
  v_size numeric;
  v_sitio bigint := nullif(p_farmer ->> 'sitio_id', '')::bigint;
  v_farm_sitio bigint := nullif(p_farmer ->> 'farm_sitio_id', '')::bigint;
  v_assoc bigint := nullif(p_farmer ->> 'association_id', '')::bigint;
  v_brgy bigint := nullif(p_farmer ->> 'barangay_id', '')::bigint;
  v_sex text := nullif(p_farmer ->> 'sex', '');
  v_status text := nullif(p_farmer ->> 'status', '');
  v_ownership text := nullif(btrim(coalesce(p_farmer ->> 'ownership_type', '')), '');
  v_contact text := regexp_replace(coalesce(p_farmer ->> 'contact_no', ''), '\s', '', 'g');
  v_types bigint[];
  v_cur_types bigint[] := '{}';
  v_cur_sitio bigint;
  v_cur_farm_sitio bigint;
  v_cur_farm_location text;
  v_cur_assoc bigint;
  v_cur_org text;
  v_cur_brgy bigint;
  v_street text;
  v_farm_location text;
  v_org text;
  v_brgy_name text;
  -- The farm point (only when the form sends it).
  v_set_point boolean := p_farmer ? 'farm_latitude';
  v_lat numeric;
  v_lng numeric;
  v_cur_lat numeric;
  v_cur_lng numeric;
  v_reason text := nullif(btrim(coalesce(p_farmer ->> 'land_duplicate_reason', '')), '');
  v_fact public.farm_fact;
  v_match record;
  v_first record;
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
  v_size := nullif(p_farmer ->> 'farm_size_hectares', '')::numeric;
  if v_size is null or v_size <= 0 then
    raise exception 'Farm size must be greater than 0.';
  end if;
  if p_farmer_id is null then
    v_status := 'active';
  elsif v_status is null or v_status not in ('active', 'inactive') then
    raise exception 'Choose a status (Active or Inactive).';
  end if;
  if v_ownership is null then
    raise exception 'Choose the ownership / tenurial status.';
  end if;
  if v_set_point then
    begin
      v_lat := nullif(btrim(coalesce(p_farmer ->> 'farm_latitude', '')), '')::numeric;
      v_lng := nullif(btrim(coalesce(p_farmer ->> 'farm_longitude', '')), '')::numeric;
    exception when others then
      raise exception 'Enter the farm''s latitude and longitude as numbers (e.g. 7.8650 and 123.5170).';
    end;
    if (v_lat is null) <> (v_lng is null) then
      raise exception 'Enter both the farm''s latitude and longitude, or leave both blank.';
    end if;
    if v_lat is not null and not (v_lat between 4 and 22 and v_lng between 116 and 127) then
      raise exception 'Enter a farm location in the Philippines (latitude 4 to 22, longitude 116 to 127).';
    end if;
  end if;

  if p_farmer_id is not null then
    select f.association_id, f.org_affiliation into v_cur_assoc, v_cur_org
    from public.farmers f where f.farmer_id = p_farmer_id and f.deleted_at is null;
    select a.sitio_id, coalesce(a.barangay_id, public.barangay_id_for(a.barangay))
      into v_cur_sitio, v_cur_brgy
    from public.addresses a where a.farmer_id = p_farmer_id order by a.address_id limit 1;
    select p.sitio_id, p.farm_location, p.farm_latitude, p.farm_longitude into v_cur_farm_sitio, v_cur_farm_location, v_cur_lat, v_cur_lng
    from public.farm_parcels p where p.farmer_id = p_farmer_id order by p.parcel_no, p.parcel_id limit 1;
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
  if v_farm_sitio is not null then
    select name into v_farm_location from public.sitios where id = v_farm_sitio and (is_active or id = v_cur_farm_sitio);
    if v_farm_location is null then
      raise exception 'Choose the farm location from the sitio/purok list.';
    end if;
  elsif v_cur_farm_sitio is null and v_cur_farm_location is not null
        and btrim(coalesce(p_farmer ->> 'farm_location', '')) = v_cur_farm_location then
    v_farm_location := v_cur_farm_location;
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

  if p_farmer_id is null then
    insert into public.farmers (
      rsbsa_no, surname, first_name, middle_name, sex, birth_date, contact_no, org_affiliation, association_id, status
    ) values (
      btrim(p_farmer ->> 'rsbsa_no'), btrim(p_farmer ->> 'surname'), btrim(p_farmer ->> 'first_name'),
      nullif(btrim(p_farmer ->> 'middle_name'), ''), v_sex::public.sex_type, v_birth,
      v_contact, v_org, v_assoc, v_status::public.farmer_status
    )
    returning farmer_id into v_id;

    insert into public.addresses (farmer_id, street, sitio_id, barangay, barangay_id, municipality, province)
    values (v_id, v_street, v_sitio, v_brgy_name, v_brgy, 'Labangan', 'Zamboanga del Sur');

    insert into public.farm_parcels (farmer_id, farm_location, sitio_id, farm_size_hectares, ownership_type, is_pcic_insured,
                                     farm_latitude, farm_longitude, farm_location_source, farm_location_set_at)
    values (v_id, v_farm_location, v_farm_sitio, v_size, v_ownership, (p_farmer ->> 'is_pcic_insured')::boolean,
            v_lat, v_lng, case when v_lat is not null then 'admin' end, case when v_lat is not null then now() end);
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

    select parcel_id into v_parcel from public.farm_parcels where farmer_id = v_id order by parcel_no, parcel_id limit 1;
    if v_parcel is null then
      insert into public.farm_parcels (farmer_id, farm_location, sitio_id, farm_size_hectares, ownership_type, is_pcic_insured,
                                       farm_latitude, farm_longitude, farm_location_source, farm_location_set_at)
      values (v_id, v_farm_location, v_farm_sitio, v_size, v_ownership, (p_farmer ->> 'is_pcic_insured')::boolean,
              v_lat, v_lng, case when v_lat is not null then 'admin' end, case when v_lat is not null then now() end);
    else
      update public.farm_parcels set
        farm_location = v_farm_location,
        sitio_id = v_farm_sitio,
        farm_size_hectares = v_size,
        ownership_type = v_ownership,
        is_pcic_insured = (p_farmer ->> 'is_pcic_insured')::boolean
      where parcel_id = v_parcel;
      -- A point typed in (or cleared) by the MAO Admin; an unchanged one
      -- keeps where it came from.
      if v_set_point and (v_lat is distinct from v_cur_lat or v_lng is distinct from v_cur_lng) then
        update public.farm_parcels set
          farm_latitude = v_lat,
          farm_longitude = v_lng,
          farm_location_source = case when v_lat is not null then 'admin' end,
          farm_location_set_at = case when v_lat is not null then now() end
        where parcel_id = v_parcel;
      end if;
    end if;
  end if;

  delete from public.farmer_farmer_types where farmer_id = v_id and farmer_type_id <> all (v_types);
  insert into public.farmer_farmer_types (farmer_id, farmer_type_id)
  select v_id, t from unnest(v_types) as t
  on conflict do nothing;

  -- The land check (Active farmers): a possible duplicate not decided yet
  -- needs a reason.
  if v_status = 'active' then
    select * into v_fact from public.farm_facts(v_id);
    select * into v_first from public.farm_land_matches(v_fact) m where not m.reviewed limit 1;
    if found then
      if v_reason is null then
        raise exception 'Possible duplicate farm: this looks like the land of % (%). Give a reason to save anyway.',
          v_first.full_name, array_to_string(v_first.reasons, ', ');
      end if;
      if length(v_reason) > 300 then
        raise exception 'Keep the reason to 300 characters or fewer.';
      end if;
      for v_match in select * from public.farm_land_matches(v_fact) m where not m.reviewed loop
        perform public.record_farm_duplicate_review(v_id, v_match.farmer_id, 'kept', v_reason, v_match.score, v_match.reasons);
      end loop;
    end if;
  end if;
  return v_id;
end;
$function$;

-- ------------------------------------------------------------ proof of planting
alter table public.crop_validations add column duplicate_location boolean not null default false;

create table public.crop_validation_location_matches (
  id bigint generated always as identity primary key,
  validation_id bigint not null references public.crop_validations (validation_id) on delete cascade,
  other_farmer_id bigint not null references public.farmers (farmer_id) on delete cascade,
  source text not null check (source in ('farm', 'submission')),
  other_validation_id bigint references public.crop_validations (validation_id) on delete set null,
  distance_m numeric(8, 1) not null,
  other_latitude numeric(9, 6) not null,
  other_longitude numeric(9, 6) not null,
  created_at timestamptz not null default now()
);
create index crop_validation_location_matches_validation on public.crop_validation_location_matches (validation_id);
alter table public.crop_validation_location_matches enable row level security;
-- The MAO Admin, and the barangay's Farmers' Association President (their
-- barangay's submissions); never the farmer.
create policy "crop_validation_location_matches: MAO all, FA President own barangay"
  on public.crop_validation_location_matches for select
  using (exists (
    select 1 from public.crop_validations v
    where v.validation_id = crop_validation_location_matches.validation_id
      and public.current_role() in ('mao_admin', 'fa_president')
      and public.staff_sees_farmer(v.farmer_id)
  ));
revoke all on public.crop_validation_location_matches from anon, authenticated;
grant select on public.crop_validation_location_matches to authenticated;

-- Other farmers' farm points and proofs of planting (not rejected) within
-- the set distance of a point, nearest first. (Internal.)
create or replace function public.nearby_farm_points(p_farmer bigint, p_validation bigint, p_lat numeric, p_lng numeric)
returns table (other_farmer_id bigint, source text, other_validation_id bigint, distance_m double precision, lat numeric, lng numeric)
language sql
stable
security definer
set search_path = public
as $$
  with r as (select public.duplicate_radius_m() as m),
  pts as (
    select p.farmer_id, 'farm'::text as source, null::bigint as vid, p.farm_latitude as lat, p.farm_longitude as lng
    from public.farm_parcels p
    join public.farmers f on f.farmer_id = p.farmer_id and f.deleted_at is null and f.status = 'active'
    where p.farm_latitude is not null and p.farmer_id <> p_farmer
    union all
    select v.farmer_id, 'submission', v.validation_id, v.latitude, v.longitude
    from public.crop_validations v
    join public.farmers f on f.farmer_id = v.farmer_id and f.deleted_at is null
    where v.latitude is not null and v.longitude is not null and v.status <> 'rejected'
      and v.farmer_id <> p_farmer and v.validation_id is distinct from p_validation
  )
  select pts.farmer_id, pts.source, pts.vid, public.distance_m(p_lat, p_lng, pts.lat, pts.lng) as d, pts.lat, pts.lng
  from pts, r
  where abs(pts.lat - p_lat) < 0.02 and abs(pts.lng - p_lng) < 0.02
    and public.distance_m(p_lat, p_lng, pts.lat, pts.lng) <= r.m
  order by d
  limit 5
$$;
revoke execute on function public.nearby_farm_points(bigint, bigint, numeric, numeric) from anon, public, authenticated;

-- Marked when it's saved (the farmer can't set or clear it).
create or replace function public.crop_validation_location_flag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.duplicate_location := new.latitude is not null and new.longitude is not null
    and exists (select 1 from public.nearby_farm_points(new.farmer_id, new.validation_id, new.latitude, new.longitude));
  return new;
end;
$$;
create trigger crop_validation_location_flag
  before insert on public.crop_validations
  for each row execute function public.crop_validation_location_flag();

-- The nearest matches, for the reviewer.
create or replace function public.crop_validation_location_record()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.duplicate_location then
    insert into public.crop_validation_location_matches (validation_id, other_farmer_id, source, other_validation_id, distance_m, other_latitude, other_longitude)
    select new.validation_id, n.other_farmer_id, n.source, n.other_validation_id, round(n.distance_m::numeric, 1), n.lat, n.lng
    from public.nearby_farm_points(new.farmer_id, new.validation_id, new.latitude, new.longitude) n;
  end if;
  return null;
end;
$$;
create trigger crop_validation_location_record
  after insert on public.crop_validations
  for each row execute function public.crop_validation_location_record();

-- The farm point from the farmer's first approved proof of planting (never
-- over one the MAO Admin set, or one already there).
create or replace function public.farm_point_from_planting()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved'
     and new.latitude is not null and new.longitude is not null then
    update public.farm_parcels p set
      farm_latitude = new.latitude,
      farm_longitude = new.longitude,
      farm_location_source = 'proof_of_planting',
      farm_location_set_at = now()
    where p.parcel_id = (select y.parcel_id from public.farm_parcels y where y.farmer_id = new.farmer_id order by y.parcel_no, y.parcel_id limit 1)
      and p.farm_latitude is null;
  end if;
  return null;
end;
$$;
create trigger farm_point_from_planting
  after update of status on public.crop_validations
  for each row execute function public.farm_point_from_planting();

-- ------------------------------------------------------------ backfill
-- Farm points from each farmer's first approved proof of planting.
update public.farm_parcels p set
  farm_latitude = v.latitude,
  farm_longitude = v.longitude,
  farm_location_source = 'proof_of_planting',
  farm_location_set_at = now()
from (
  select distinct on (cv.farmer_id) cv.farmer_id, cv.latitude, cv.longitude
  from public.crop_validations cv
  where cv.status = 'approved' and cv.latitude is not null and cv.longitude is not null
  order by cv.farmer_id, coalesce(cv.reviewed_at, cv.created_at), cv.validation_id
) v
where p.parcel_id = (select y.parcel_id from public.farm_parcels y where y.farmer_id = v.farmer_id order by y.parcel_no, y.parcel_id limit 1)
  and p.farm_latitude is null;

-- Pending proofs of planting checked now (without an Activity Log entry
-- for each).
alter table public.crop_validations disable trigger audit_crop_validations;
update public.crop_validations v set duplicate_location = true
where v.status = 'pending' and v.latitude is not null and v.longitude is not null
  and exists (select 1 from public.nearby_farm_points(v.farmer_id, v.validation_id, v.latitude, v.longitude));
alter table public.crop_validations enable trigger audit_crop_validations;
insert into public.crop_validation_location_matches (validation_id, other_farmer_id, source, other_validation_id, distance_m, other_latitude, other_longitude)
select v.validation_id, n.other_farmer_id, n.source, n.other_validation_id, round(n.distance_m::numeric, 1), n.lat, n.lng
from public.crop_validations v
cross join lateral public.nearby_farm_points(v.farmer_id, v.validation_id, v.latitude, v.longitude) n
where v.duplicate_location;
