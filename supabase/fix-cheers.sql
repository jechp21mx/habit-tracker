-- One-time fix: store cheers as words instead of emoji characters
alter table public.cheers drop constraint if exists cheers_emoji_check;
alter table public.cheers add constraint cheers_emoji_check check (emoji in ('clap', 'fire', 'muscle', 'heart'));
