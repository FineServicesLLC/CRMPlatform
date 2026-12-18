-- Lets a business be deleted with everything in it (in-app account deletion).
-- The change log used to try to record each cascaded delete against the
-- business that was going away, which the database refused.
create or replace function public.log_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  event_type text := tg_argv[0] || case tg_op
    when 'INSERT' then 'Create' when 'UPDATE' then 'Update' else 'Delete' end;
  body jsonb;
begin
  -- A whole business being deleted takes its rows with it; there is nothing
  -- left to log them against.
  if tg_op = 'DELETE' and not exists (
    select 1 from public.locations l where l.id = (row_old ->> 'location_id')::uuid
  ) then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if row_new - 'date_updated' = row_old - 'date_updated' then
      return new;
    end if;
    if tg_table_name = 'opportunities' then
      if row_new ->> 'pipeline_stage_id' is distinct from row_old ->> 'pipeline_stage_id' then
        event_type := 'OpportunityStageUpdate';
      elsif row_new ->> 'status' is distinct from row_old ->> 'status' then
        event_type := 'OpportunityStatusUpdate';
      elsif row_new ->> 'monetary_value' is distinct from row_old ->> 'monetary_value' then
        event_type := 'OpportunityMonetaryValueUpdate';
      elsif row_new ->> 'assigned_to' is distinct from row_old ->> 'assigned_to' then
        event_type := 'OpportunityAssignedToUpdate';
      end if;
    elsif tg_table_name = 'contacts'
      and row_new ->> 'dnd' is distinct from row_old ->> 'dnd' then
      event_type := 'ContactDndUpdate';
    elsif tg_table_name = 'tasks'
      and (row_new ->> 'completed')::boolean and not (row_old ->> 'completed')::boolean then
      event_type := 'TaskComplete';
    end if;
    body := jsonb_build_object('new', row_new, 'old', row_old);
  elsif tg_op = 'INSERT' then
    body := jsonb_build_object('new', row_new);
  else
    body := jsonb_build_object('old', row_old);
  end if;

  insert into public.events (location_id, type, object_table, object_id, actor_id, payload)
  values (
    (coalesce(row_new, row_old) ->> 'location_id')::uuid,
    event_type,
    tg_table_name,
    (coalesce(row_new, row_old) ->> coalesce(tg_argv[1], 'id'))::uuid,
    auth.uid(),
    body
  );
  return coalesce(new, old);
end $$;
