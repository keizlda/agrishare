-- Faster pages (Nov 30, 2026): indexes for the joins and filters the pages
-- use (farmer details, a barangay's records, newest first), and trigram
-- indexes for "type a name or RSBSA number" searches.

create index if not exists addresses_farmer_id_idx on public.addresses (farmer_id);
create index if not exists addresses_barangay_id_idx on public.addresses (barangay_id);
create index if not exists farm_parcels_farmer_id_idx on public.farm_parcels (farmer_id);
create index if not exists crops_parcel_id_idx on public.crops (parcel_id);
create index if not exists farmers_created_at_idx on public.farmers (created_at desc);
create index if not exists crop_validations_farmer_id_idx on public.crop_validations (farmer_id);
create index if not exists crop_validations_status_idx on public.crop_validations (status);
create index if not exists crop_validations_created_at_idx on public.crop_validations (created_at desc);
create index if not exists requests_created_at_idx on public.requests (created_at desc);
create index if not exists distribution_events_barangay_id_idx on public.distribution_events (barangay_id);
create index if not exists distribution_events_event_date_idx on public.distribution_events (event_date desc);
create index if not exists announcement_reads_farmer_id_idx on public.announcement_reads (farmer_id);
create index if not exists announcements_published_at_idx on public.announcements (published_at desc);
create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index if not exists profiles_barangay_id_idx on public.profiles (barangay_id);

-- Name / RSBSA search (ILIKE '%…%'): trigram indexes, where the extension
-- is available.
do $$
begin
  begin
    create extension if not exists pg_trgm with schema extensions;
  exception when others then
    raise notice 'pg_trgm not available: no trigram indexes';
    return;
  end;
  execute 'create index if not exists farmers_first_name_trgm on public.farmers using gin (first_name extensions.gin_trgm_ops)';
  execute 'create index if not exists farmers_surname_trgm on public.farmers using gin (surname extensions.gin_trgm_ops)';
  execute 'create index if not exists farmers_rsbsa_digits_trgm on public.farmers using gin (rsbsa_digits extensions.gin_trgm_ops)';
end;
$$;
