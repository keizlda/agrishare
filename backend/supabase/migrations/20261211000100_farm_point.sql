-- Locate a farmer's lot on a map (Dec 11, 2026).
--
-- set_farm_point(parcel, lat, lng): the MAO Admin sets or moves a farm's pin
-- by clicking the map in the farmer's profile. Saved as "Set by the MAO
-- Admin" with the date (source 'admin'); a pin that came from an approved
-- proof of planting keeps its label until it is moved. Recorded in the
-- Activity Log.

create or replace function public.set_farm_point(p_parcel_id bigint, p_lat numeric, p_lng numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_farm record;
  v_name text;
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only the MAO Admin can set a farm''s location.';
  end if;
  if p_lat is null or p_lng is null or not (p_lat between 4 and 22 and p_lng between 116 and 127) then
    raise exception 'Choose a location in the Philippines.';
  end if;
  select p.parcel_id, p.parcel_no, p.farmer_id, p.farm_latitude, p.farm_longitude into v_farm
  from public.farm_parcels p
  join public.farmers f on f.farmer_id = p.farmer_id and f.deleted_at is null
  where p.parcel_id = p_parcel_id;
  if v_farm.parcel_id is null then
    raise exception 'That farm is no longer on the farmer''s record — refresh and try again.';
  end if;
  update public.farm_parcels set
    farm_latitude = round(p_lat, 6),
    farm_longitude = round(p_lng, 6),
    farm_location_source = 'admin',
    farm_location_set_at = now()
  where parcel_id = p_parcel_id;
  select btrim(first_name || ' ' || surname) into v_name from public.farmers where farmer_id = v_farm.farmer_id;
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
  values (auth.uid(), 'mao_admin', 'farm_parcels', 'update', p_parcel_id::text,
          format('Farm %s location of %s %s on the map', coalesce(v_farm.parcel_no, 1), coalesce(v_name, 'a farmer'),
                 case when v_farm.farm_latitude is null then 'set' else 'moved' end),
          jsonb_build_object('old', jsonb_build_object('farm_latitude', v_farm.farm_latitude, 'farm_longitude', v_farm.farm_longitude),
                             'new', jsonb_build_object('farm_latitude', round(p_lat, 6), 'farm_longitude', round(p_lng, 6))),
          jsonb_build_object('farmer_id', v_farm.farmer_id, 'parcel_id', p_parcel_id),
          public.farmer_barangay_id(v_farm.farmer_id));
  return (select jsonb_build_object('latitude', farm_latitude, 'longitude', farm_longitude, 'source', farm_location_source, 'set_at', farm_location_set_at)
          from public.farm_parcels where parcel_id = p_parcel_id);
end;
$function$;
revoke execute on function public.set_farm_point(bigint, numeric, numeric) from anon, public;
grant execute on function public.set_farm_point(bigint, numeric, numeric) to authenticated;
