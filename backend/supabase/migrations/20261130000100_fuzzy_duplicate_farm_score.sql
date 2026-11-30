-- Possible duplicate farm land: fuzzy logic score (Nov 30, 2026).
--
-- Before, each factor either matched or not (within 50 m: 45 points, 51 m:
-- none). Now each factor has a degree from 0 to 1, rules combine the
-- degrees, and the result is turned back into a 0–100 score.
--
-- 1. Fuzzification (how true each fact is, 0 to 1):
--      Near ............ 1 up to the set distance R (default 50 m), falling
--                        to 0 at 2R (75 m = 0.5)
--      Same farm size .. 1 up to 0.005 ha apart, falling to 0 at 0.02 ha
--      Similar size .... 1 up to 10% apart, falling to 0 at 20%
--      Similar name .... Jaro-Winkler similarity of the first names and of
--                        the surnames (the lower of the two): 0 at 0.85 or
--                        less, rising to 1 at 0.95 or more
--      Same contact number, same sitio/purok, same address (beyond the
--      sitio/purok), same farm location: 1 or 0.
-- 2. Rules (AND = the lower degree, OR = the higher):
--      Likely duplicate
--        Near AND (same contact OR similar name OR similar size OR same
--          purok OR same farm location OR same address)
--        Same contact AND (same purok OR similar name OR same size OR same
--          address)
--        Similar name AND same purok AND similar size
--        Same purok AND same address AND same size
--      Possible duplicate
--        Near
--        Same contact AND (similar size OR same farm location)
--        Similar name AND (same purok OR similar size)
--        Same purok AND same size
--        Same purok AND same address AND (similar size OR same farm location)
--      Rules with the same result are combined with OR.
-- 3. Defuzzification: High = Likely, Medium = (Possible OR Likely) − Likely,
--    Low = 1 − (Possible OR Likely); score = 0·Low + 50·Medium + 100·High.
--    70 or more = High, 45–69 = Medium, below 45 = Low (not shown).
--
-- Farms in the same purok with similar sizes (ordinary neighbours) stay
-- Low; near-misses (55 m apart, 11% size difference, a one-letter name
-- difference) are no longer all-or-nothing.

-- ------------------------------------------------------------ helpers
-- 1 up to `full_at`, falling in a straight line to 0 at `zero_at`.
create or replace function public.fuzzy_falling(x double precision, full_at double precision, zero_at double precision)
returns double precision
language sql
immutable
as $$
  select case when x is null then 0
              when x <= full_at then 1
              when x >= zero_at then 0
              else (zero_at - x) / (zero_at - full_at) end
$$;

-- 0 up to `zero_at`, rising in a straight line to 1 at `full_at`.
create or replace function public.fuzzy_rising(x double precision, zero_at double precision, full_at double precision)
returns double precision
language sql
immutable
as $$
  select case when x is null then 0
              when x >= full_at then 1
              when x <= zero_at then 0
              else (x - zero_at) / (full_at - zero_at) end
$$;

-- Jaro-Winkler similarity of two texts: 1 the same, 0 nothing alike
-- ("rodel" / "rodell" 0.97, "joel" / "jose" 0.87).
create or replace function public.jaro_winkler(s1 text, s2 text)
returns double precision
language plpgsql
immutable
as $$
declare
  l1 integer := coalesce(length(s1), 0);
  l2 integer := coalesce(length(s2), 0);
  w integer;
  m1 boolean[];
  m2 boolean[];
  m integer := 0;
  t integer := 0;
  k integer := 1;
  c text;
  v_jaro double precision;
  p integer := 0;
begin
  if l1 = 0 or l2 = 0 then
    return 0;
  end if;
  if s1 = s2 then
    return 1;
  end if;
  -- Letters count as matching within this many places of each other.
  w := greatest(0, greatest(l1, l2) / 2 - 1);
  m1 := array_fill(false, array[l1]);
  m2 := array_fill(false, array[l2]);
  for i in 1 .. l1 loop
    c := substr(s1, i, 1);
    for j in greatest(1, i - w) .. least(l2, i + w) loop
      if not m2[j] and substr(s2, j, 1) = c then
        m1[i] := true;
        m2[j] := true;
        m := m + 1;
        exit;
      end if;
    end loop;
  end loop;
  if m = 0 then
    return 0;
  end if;
  -- Matching letters out of order (each swap counts twice here).
  for i in 1 .. l1 loop
    if m1[i] then
      while not m2[k] loop
        k := k + 1;
      end loop;
      if substr(s1, i, 1) <> substr(s2, k, 1) then
        t := t + 1;
      end if;
      k := k + 1;
    end if;
  end loop;
  v_jaro := (m::double precision / l1 + m::double precision / l2 + (m - t / 2.0) / m) / 3;
  -- Winkler: a shared start (up to 4 letters) counts extra.
  while p < 4 and p < l1 and p < l2 and substr(s1, p + 1, 1) = substr(s2, p + 1, 1) loop
    p := p + 1;
  end loop;
  return v_jaro + p * 0.1 * (1 - v_jaro);
end;
$$;

-- ------------------------------------------------------------ farm facts
-- The names, compared part by part.
alter type public.farm_fact add attribute first_name text, add attribute surname text;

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
         p.farm_longitude,
         f.first_name,
         f.surname
  from public.farmers f
  left join lateral (select * from public.addresses x where x.farmer_id = f.farmer_id order by x.address_id limit 1) a on true
  left join public.sitios s on s.id = a.sitio_id
  left join lateral (select * from public.farm_parcels y where y.farmer_id = f.farmer_id order by y.parcel_no, y.parcel_id limit 1) p on true
  where f.deleted_at is null and f.status = 'active'
    and (p_farmer is null or f.farmer_id = p_farmer)
$$;
revoke execute on function public.farm_facts(bigint) from anon, public, authenticated;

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
  v.first_name := btrim(coalesce(p_farmer ->> 'first_name', ''));
  v.surname := btrim(coalesce(p_farmer ->> 'surname', ''));
  v.full_name := btrim(v.first_name || ' ' || v.surname);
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

-- ------------------------------------------------------------ the score
create or replace function public.farm_land_score(a public.farm_fact, b public.farm_fact, p_radius integer, out score integer, out reasons text[])
language plpgsql
immutable
as $$
declare
  v_d double precision;
  v_diff numeric;
  v_sitio_addr text := public.norm_text(a.sitio_name);
  v_loc_a text := public.norm_text(a.farm_location);
  v_loc_b text := public.norm_text(b.farm_location);
  v_name_sim double precision;
  -- Degrees (0 to 1).
  near double precision := 0;
  same_size double precision := 0;
  similar_size double precision := 0;
  similar_name double precision := 0;
  contact double precision := 0;
  purok double precision := 0;
  address double precision := 0;
  farm_loc double precision := 0;
  likely double precision;
  possible double precision;
begin
  reasons := '{}';

  -- 1. Fuzzification.
  if a.lat is not null and b.lat is not null then
    v_d := public.distance_m(a.lat, a.lng, b.lat, b.lng);
    near := public.fuzzy_falling(v_d, p_radius, 2 * p_radius);
    if near = 1 then
      reasons := reasons || format('farms %s m apart', round(v_d)::int);
    elsif near > 0 then
      reasons := reasons || format('farms %s m apart (just past %s m)', round(v_d)::int, p_radius);
    end if;
  end if;

  if coalesce(a.first_name, '') <> '' and coalesce(b.first_name, '') <> '' then
    v_name_sim := least(
      public.jaro_winkler(public.norm_text(a.first_name), public.norm_text(b.first_name)),
      public.jaro_winkler(public.norm_text(a.surname), public.norm_text(b.surname))
    );
    similar_name := public.fuzzy_rising(v_name_sim, 0.85, 0.95);
    if v_name_sim = 1 then
      reasons := reasons || 'same name'::text;
    elsif similar_name > 0 then
      reasons := reasons || format('similar name (%s%% alike)', round(v_name_sim * 100)::int);
    end if;
  end if;

  if a.contact_no is not null and a.contact_no = b.contact_no then
    contact := 1;
    reasons := reasons || 'same contact number'::text;
  end if;

  if a.sitio_id is not null and a.sitio_id = b.sitio_id then
    purok := 1;
  end if;
  if a.address_key is not null and a.address_key = b.address_key and a.address_key is distinct from v_sitio_addr then
    address := 1;
  end if;
  if purok = 1 and address = 1 then
    reasons := reasons || format('same purok (%s) and same address', a.sitio_name);
  elsif purok = 1 and a.address_key is not null and a.address_key = b.address_key then
    reasons := reasons || format('same purok and address (%s)', a.sitio_name);
  elsif purok = 1 then
    reasons := reasons || format('same purok (%s)', a.sitio_name);
  elsif address = 1 then
    reasons := reasons || 'same address'::text;
  end if;

  if a.farm_size is not null and b.farm_size is not null and a.farm_size > 0 and b.farm_size > 0 then
    v_diff := abs(a.farm_size - b.farm_size);
    same_size := public.fuzzy_falling(v_diff, 0.005, 0.02);
    similar_size := public.fuzzy_falling(v_diff / greatest(a.farm_size, b.farm_size), 0.10, 0.20);
    if same_size = 1 then
      reasons := reasons || format('same farm size (%s ha vs %s ha)', trim_scale(a.farm_size), trim_scale(b.farm_size));
    elsif similar_size > 0 then
      reasons := reasons || format('similar farm size (%s ha vs %s ha)', trim_scale(a.farm_size), trim_scale(b.farm_size));
    end if;
  end if;

  if v_loc_a is not null and v_loc_a = v_loc_b then
    farm_loc := 1;
    reasons := reasons || format('same farm location (%s)', a.farm_location);
  end if;

  -- 2. Rules.
  likely := greatest(
    least(near, greatest(contact, similar_name, similar_size, purok, farm_loc, address)),
    least(contact, greatest(purok, similar_name, same_size, address)),
    least(similar_name, purok, similar_size),
    least(purok, address, same_size)
  );
  possible := greatest(
    near,
    least(contact, greatest(similar_size, farm_loc)),
    least(similar_name, greatest(purok, similar_size)),
    least(purok, same_size),
    least(purok, address, greatest(similar_size, farm_loc))
  );

  -- 3. Defuzzification: High = likely, Medium = at least possible − likely,
  -- Low = the rest; 0·Low + 50·Medium + 100·High.
  score := round(50 * greatest(likely, possible) + 50 * likely)::integer;
end;
$$;

create or replace function public.farm_land_level(p_score integer)
returns text
language sql
immutable
as $$
  select case when p_score >= 70 then 'high' when p_score >= 45 then 'medium' else 'low' end
$$;

-- Decisions already made ("Not a duplicate", saved anyway) keep their pair
-- off the list: their score is recalculated the new way, so a pair comes
-- back only if it looks more alike than when it was decided.
update public.farm_duplicate_reviews r
set score = sc.score
from public.farm_duplicate_reviews x
cross join lateral public.farm_facts(x.farmer_a) a
cross join lateral public.farm_facts(x.farmer_b) b
cross join lateral public.farm_land_score(a, b, public.duplicate_radius_m()) sc
where x.farmer_a = r.farmer_a and x.farmer_b = r.farmer_b;
