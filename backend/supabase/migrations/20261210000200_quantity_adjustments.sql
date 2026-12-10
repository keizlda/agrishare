-- Adjusting a farmer's quantity needs a reason and documents (Dec 10, 2026).
--
-- A beneficiary's quantity is computed: farm size × the commodity's kg/ha
-- rate (0 when no farm size is on record), or, for a commodity without a
-- rate, an equal split of the total. Any other quantity is an adjustment and
-- needs a written reason (10 characters or more) and at least one supporting
-- document (photo or PDF, up to 10 MB each, in the private
-- distribution-adjustments bucket). The database refuses an adjustment
-- without them, and keeps a history of each one: old and new quantity,
-- reason, files, who and when — also written to the Activity Log.
--
-- Adjustments saved before this (a reason, no documents) stay as they are
-- while their quantity isn't changed again.

-- ------------------------------------------------------------ documents
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('distribution-adjustments', 'distribution-adjustments', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "adjustment documents: MAO uploads" on storage.objects;
create policy "adjustment documents: MAO uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'distribution-adjustments' and public.current_role() = 'mao_admin');
drop policy if exists "adjustment documents: MAO reads" on storage.objects;
create policy "adjustment documents: MAO reads" on storage.objects for select to authenticated
  using (bucket_id = 'distribution-adjustments' and public.current_role() = 'mao_admin');
-- ------------------------------------------------------------ history
create table if not exists public.distribution_claim_adjustments (
  adjustment_id bigint generated always as identity primary key,
  event_id bigint not null references public.distribution_events (event_id) on delete cascade,
  claim_id bigint references public.distribution_claims (claim_id) on delete set null,
  farmer_id bigint not null references public.farmers (farmer_id) on delete cascade,
  commodity_id bigint not null references public.commodities (commodity_id),
  old_quantity numeric,
  new_quantity numeric not null,
  reason text not null,
  attachments jsonb not null default '[]',
  adjusted_by uuid references public.profiles (id),
  adjusted_at timestamptz not null default now()
);
comment on table public.distribution_claim_adjustments is 'Each quantity adjustment of a beneficiary: old/new quantity, reason, documents (storage paths), who and when.';
create index if not exists distribution_claim_adjustments_event_idx on public.distribution_claim_adjustments (event_id, farmer_id);
alter table public.distribution_claim_adjustments enable row level security;
drop policy if exists "adjustments: staff who see the distribution" on public.distribution_claim_adjustments;
create policy "adjustments: staff who see the distribution" on public.distribution_claim_adjustments for select to authenticated
  using (public.is_staff() and exists (select 1 from public.distribution_events e where e.event_id = distribution_claim_adjustments.event_id));
revoke all on public.distribution_claim_adjustments from anon, authenticated;
grant select on public.distribution_claim_adjustments to authenticated;

-- A document uploaded in the Adjust window and removed again before saving
-- (one already part of a saved adjustment can't be removed).
drop policy if exists "adjustment documents: MAO removes unsaved" on storage.objects;
create policy "adjustment documents: MAO removes unsaved" on storage.objects for delete to authenticated
  using (bucket_id = 'distribution-adjustments' and public.current_role() = 'mao_admin' and owner_id = auth.uid()::text
         and not exists (select 1 from public.distribution_claim_adjustments a, jsonb_array_elements(a.attachments) f where f ->> 'path' = objects.name));

-- ------------------------------------------------------------ saving
create or replace function public.save_distribution_beneficiaries(p_event_id bigint, p_commodity_id bigint, p_beneficiaries jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $function$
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
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only MAO Admin can tag distribution beneficiaries.';
  end if;
  select allocation_per_hectare, unit into v_commodity_rate, v_unit from public.commodities where commodity_id = p_commodity_id;
  select program_name into v_program from public.distribution_events where event_id = p_event_id;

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
      v_size := coalesce(v_old.farm_size_hectares, public.farmer_farm_size(v_farmer));
      v_rate := v_old.rate_kg_per_ha;
      v_adjusted := v_old.quantity_adjusted;
      v_reason := coalesce(v_old.adjustment_reason, v_reason);
    else
      v_size := public.farmer_farm_size(v_farmer);
      -- A rate chosen for this distribution only (the commodity's own rate
      -- unchanged), else the commodity's rate.
      v_rate := coalesce(nullif(b ->> 'rate', '')::numeric, v_commodity_rate);
      if v_rate is not null and (v_rate <= 0 or v_rate > 1000) then
        raise exception 'Enter a rate above 0 and up to 1,000 kg per hectare.';
      end if;
      -- No farm size on record: the computed quantity is 0.
      v_computed := case when v_rate is null then null else round(coalesce(v_size, 0) * v_rate, 2) end;
      v_adjusted := case when v_computed is null then (b ->> 'adjusted') = 'true' else v_qty <> v_computed end;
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
revoke execute on function public.save_distribution_beneficiaries(bigint, bigint, jsonb) from anon, public, authenticated;
