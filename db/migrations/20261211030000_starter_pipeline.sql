-- Businesses made by Google or Apple sign-in started with no pipeline at all,
-- so their Pipeline screen was empty. Give each business that still has none
-- the same plain starter pipeline new businesses now get. Businesses that
-- already have a pipeline are left exactly as they are.

do $$
declare
  loc uuid;
  pipe uuid;
begin
  for loc in select l.id from public.locations l
              where not exists (select 1 from public.pipelines p where p.location_id = l.id)
  loop
    insert into public.pipelines (location_id, name) values (loc, 'Sales') returning id into pipe;
    insert into public.pipeline_stages (location_id, pipeline_id, name, position)
    select loc, pipe, stage, position - 1
      from unnest(array['New lead', 'Contacted', 'Quote sent', 'Scheduled', 'Done']) with ordinality as t(stage, position);
  end loop;
end $$;
