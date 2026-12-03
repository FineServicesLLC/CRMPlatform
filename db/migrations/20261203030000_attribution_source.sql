-- The kind of visit a contact first came from ("Paid Social", "Paid Search",
-- "Direct traffic", ...). The contact screen shows it as "Source".
alter table public.contact_attributions add column if not exists session_source text;
