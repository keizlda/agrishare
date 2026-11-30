-- Possible duplicate farm: the birth date in the fuzzy score (Nov 30, 2026).
--
-- One more input and rule, for the same farmer registered twice:
--   Close birth date: 1 up to 31 days apart, falling to 0 at one year.
--   Likely duplicate: Similar name AND close birth date.
-- The birth dates show in the reasons only next to a similar name.

alter type public.farm_fact add attribute birth_date date;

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
         f.surname,
         f.birth_date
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
  begin
    v.birth_date := nullif(p_farmer ->> 'birth_date', '')::date;
  exception when others then
    v.birth_date := null;
  end;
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
  close_birth double precision := 0;
  v_days integer;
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

  if a.birth_date is not null and b.birth_date is not null then
    v_days := abs(a.birth_date - b.birth_date);
    close_birth := public.fuzzy_falling(v_days, 31, 366);
  end if;

  -- The names count only together with another fact (near, same contact,
  -- same purok, similar size or a close birth date), so they're compared
  -- only then — the surname first, the first name only when the surnames
  -- are alike.
  if (near > 0 or contact = 1 or purok = 1 or similar_size > 0 or close_birth > 0)
     and coalesce(a.surname, '') <> '' and coalesce(b.surname, '') <> '' then
    v_name_sim := public.jaro_winkler(public.norm_text(a.surname), public.norm_text(b.surname));
    if v_name_sim > 0.85 then
      v_name_sim := least(v_name_sim, public.jaro_winkler(public.norm_text(a.first_name), public.norm_text(b.first_name)));
    end if;
    similar_name := public.fuzzy_rising(v_name_sim, 0.85, 0.95);
    if v_name_sim = 1 then
      reasons := reasons || 'same name'::text;
    elsif similar_name > 0 then
      reasons := reasons || format('similar name (%s%% alike)', round(v_name_sim * 100)::int);
    end if;
  end if;
  -- The birth dates are listed only next to a similar name.
  if similar_name > 0 and close_birth > 0 then
    reasons := reasons || case when v_days = 0 then 'same birth date' else format('birth dates %s days apart', v_days) end;
  end if;

  -- 2. Rules.
  likely := greatest(
    least(near, greatest(contact, similar_name, similar_size, purok, farm_loc, address)),
    least(contact, greatest(purok, similar_name, same_size, address)),
    least(similar_name, purok, similar_size),
    least(purok, address, same_size),
    least(similar_name, close_birth)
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
