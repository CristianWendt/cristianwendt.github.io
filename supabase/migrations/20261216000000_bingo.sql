create table public.bingo_config (
  unica boolean primary key default true check (unica),
  codigo text not null
);

create table public.bingo_jugadores (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  clave text not null unique,
  creado timestamptz not null default now()
);

create table public.bingo_fotos (
  id uuid primary key,
  jugador uuid not null references public.bingo_jugadores (id) on delete cascade,
  reto text not null,
  creada timestamptz not null default now()
);
create index on public.bingo_fotos (jugador);

-- RLS activo y sin políticas: solo la Edge Function (service role) puede leer o escribir.
alter table public.bingo_config enable row level security;
alter table public.bingo_jugadores enable row level security;
alter table public.bingo_fotos enable row level security;

revoke all on public.bingo_config, public.bingo_jugadores, public.bingo_fotos from anon, authenticated;
grant select, insert, update, delete on public.bingo_config, public.bingo_jugadores, public.bingo_fotos to service_role;

-- Bucket privado: las fotos se ven solo con URLs firmadas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bingo-fotos', 'bingo-fotos', false, 5242880, array['image/jpeg']);

-- Al publicar, define el código: insert into public.bingo_config (codigo) values ('...');
