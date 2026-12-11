-- The app's look is now Midnight (dark) by default. Everyone still on the old
-- default moves to it; anyone can switch back to Light in Settings, Appearance.
alter table public.users alter column theme set default 'dark';
update public.users set theme = 'dark' where theme = 'light';
