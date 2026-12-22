-- The app's look is Light by default again. The Midnight switch moved everyone
-- to dark without recording who had picked it themselves, so everyone starts on
-- Light; anyone can switch to Dark in Settings, Appearance, and it sticks.
alter table public.users alter column theme set default 'light';
update public.users set theme = 'light' where theme = 'dark';
