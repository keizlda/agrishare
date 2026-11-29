-- The land check when a farmer is saved (Nov 29, 2026).
--
-- save_farmer runs as the signed-in MAO Admin, and the functions that
-- compare farms are closed to signed-in users (they read every farmer's
-- details). The check after saving now goes through one function that runs
-- with the database's rights but only for the MAO Admin.

create or replace function public.farm_land_check_on_save(p_farmer bigint, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_fact public.farm_fact;
  v_first record;
  v_match record;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if public.current_role() <> 'mao_admin' then
    raise exception 'Only the MAO Admin can register or edit farmers.';
  end if;
  select * into v_fact from public.farm_facts(p_farmer);
  if v_fact.farmer_id is null then
    return;
  end if;
  select * into v_first from public.farm_land_matches(v_fact) m where not m.reviewed limit 1;
  if not found then
    return;
  end if;
  if v_reason is null then
    raise exception 'Possible duplicate farm: this looks like the land of % (%). Give a reason to save anyway.',
      v_first.full_name, array_to_string(v_first.reasons, ', ');
  end if;
  if length(v_reason) > 300 then
    raise exception 'Keep the reason to 300 characters or fewer.';
  end if;
  for v_match in select * from public.farm_land_matches(v_fact) m where not m.reviewed loop
    perform public.record_farm_duplicate_review(p_farmer, v_match.farmer_id, 'kept', v_reason, v_match.score, v_match.reasons);
  end loop;
end;
$function$;
revoke execute on function public.farm_land_check_on_save(bigint, text) from anon, public;
grant execute on function public.farm_land_check_on_save(bigint, text) to authenticated;

-- As before; the land check through farm_land_check_on_save.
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
    perform public.farm_land_check_on_save(v_id, v_reason);
  end if;
  return v_id;
end;
$function$;
