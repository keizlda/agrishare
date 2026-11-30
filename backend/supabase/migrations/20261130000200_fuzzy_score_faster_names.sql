-- Possible duplicate farm: the fuzzy score, faster (Nov 30, 2026).
--
-- The same score and reasons as before; the names are compared only when
-- they can count (the farms are near, or share a contact number, the
-- purok or a similar size), the surname first and the first name only
-- when the surnames are alike.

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

  -- The names count only together with another fact (near, same contact,
  -- same purok or similar size), so they're compared only then — the
  -- surname first, the first name only when the surnames are alike.
  if (near > 0 or contact = 1 or purok = 1 or similar_size > 0)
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
