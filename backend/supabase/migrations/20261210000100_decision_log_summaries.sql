-- Activity Log: who approved or rejected what (Dec 10, 2026).
--
-- * Requests, proof of planting and harvest reports: a decision is logged as
--   "Request approved by <staff name>: 5 kg of Corn Seeds for <farmer>",
--   "Proof of planting rejected by <staff name> for <farmer>", …
-- * Fix: proof-of-planting rows were logged under the farmer's id instead of
--   the submission's (validation_id wasn't looked for).

create or replace function public.log_audit_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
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
  if TG_TABLE_NAME in ('sitios', 'associations', 'crop_types', 'barangays') then
    v_label := case TG_TABLE_NAME when 'sitios' then 'Sitio/Purok' when 'associations' then 'Farmers'' association' when 'barangays' then 'Barangay' else 'Crop' end;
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
