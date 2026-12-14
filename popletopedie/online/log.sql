-- Log Popletopedie online v Supabase. Spouští se jednou v SQL editoru projektu.
-- Stránka má jen veřejný klíč (role anon): smí vložit řádek, číst ani měnit nic nemůže.
-- Čtení: Table Editor nebo SQL editor v administraci Supabase.

create table public.clanky (
  id       bigint generated always as identity primary key,
  cas      timestamptz not null default now(),
  zacatek  text not null check (char_length(zacatek) between 1 and 600),
  text     text not null check (char_length(text) <= 4000),
  model    text check (char_length(model) <= 40),
  tokenu   integer,
  sekund   real
);
create index on public.clanky (cas);

alter table public.clanky enable row level security;
revoke all on public.clanky from anon, authenticated;
grant insert (zacatek, text, model, tokenu, sekund) on public.clanky to anon;
create policy "stránka smí jen vkládat" on public.clanky for insert to anon with check (true);

-- Klíč je na stránce vidět, tak ať nikdo nezaplní databázi: nejvýš 5000 článků za 24 hodin
create function public.clanky_strop() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.clanky where cas > now() - interval '1 day') >= 5000 then
    raise exception 'denní strop logu';
  end if;
  return new;
end $$;
revoke execute on function public.clanky_strop() from public, anon, authenticated;
create trigger clanky_strop before insert on public.clanky
  for each row execute function public.clanky_strop();
