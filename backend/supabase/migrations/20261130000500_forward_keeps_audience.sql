-- "Forward to farmers" reaches the forwarding President's barangay only
-- (Nov 30, 2026).
--
-- A forward used to set for_all_registered_farmers, which the announcement
-- trigger turns into audience 'everyone': every farmer of every barangay the
-- post was for could then see it (for an all-barangays post, every farmer in
-- Labangan), whichever President forwarded it. Now the audience stays the
-- Presidents', and farmers see the post through forwarded_barangay_ids — the
-- barangays whose President forwarded it (see 20261130000400).

create or replace function public.forward_announcement_to_farmers(p_announcement_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  a record;
  v_mine bigint := public.my_barangay_id();
begin
  if public.current_role() <> 'fa_president' then
    raise exception 'Only the Farmers'' Association President can forward announcements.';
  end if;
  if v_mine is null then
    raise exception 'Your account has no barangay yet — ask the MAO Admin to assign one.';
  end if;

  select * into a from public.announcements
  where announcement_id = p_announcement_id and audience = 'fa_president' and status = 'published' and deleted_at is null
    and (all_barangays or v_mine = any (barangay_ids));
  if not found then
    raise exception 'Announcement not found or not available to forward.';
  end if;
  if v_mine = any (a.forwarded_barangay_ids) then
    raise exception 'You already forwarded this announcement to your farmers.';
  end if;

  update public.announcements
  set forwarded_barangay_ids = array_append(forwarded_barangay_ids, v_mine),
      forwarded_by = auth.uid(),
      forwarded_at = now()
  where announcement_id = p_announcement_id;

  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, barangay_id)
  values (
    auth.uid(), 'fa_president', 'announcements', 'forward', p_announcement_id::text,
    'Forwarded announcement "' || a.title || '" to farmers',
    jsonb_build_object('old', to_jsonb(a), 'new', jsonb_build_object('forwarded_barangay_ids', a.forwarded_barangay_ids || v_mine)),
    v_mine
  );

  -- The farmers of the forwarding President's barangay.
  perform public.notify_post_audience(a.title, false, array[v_mine], true, false, null::bigint[]);
end;
$function$;
revoke execute on function public.forward_announcement_to_farmers(bigint) from anon, public;
grant execute on function public.forward_announcement_to_farmers(bigint) to authenticated;
