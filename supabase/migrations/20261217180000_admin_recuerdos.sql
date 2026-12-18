-- Retos editables desde la app por el admin, y recuerdos (foto, video o audio) para el timeline.
alter table public.bingo_jugadores add column admin boolean not null default false;

create table public.bingo_retos (
  id text primary key,
  orden int not null unique,
  titulo text not null default '',
  detalle text not null default '',
  fotos int not null default 1 check (fotos between 1 and 5)
);
insert into public.bingo_retos (id, orden) select 'r' || i, i from generate_series(1, 16) i;

create table public.bingo_extras (
  id uuid primary key,
  jugador uuid not null references public.bingo_jugadores (id) on delete cascade,
  tipo text not null check (tipo in ('foto', 'video', 'audio')),
  archivo text not null,
  texto text not null default '',
  creada timestamptz not null default now()
);

alter table public.bingo_retos enable row level security;
alter table public.bingo_extras enable row level security;
revoke all on public.bingo_retos, public.bingo_extras from anon, authenticated;
grant select, insert, update, delete on public.bingo_retos, public.bingo_extras to service_role;

-- Bucket privado aparte: acepta video y audio, hasta 50 MB (el máximo del plan gratis).
-- Los archivos suben directo desde el teléfono con una URL firmada, sin pasar por la función.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bingo-extras', 'bingo-extras', false, 52428800, array[
  'image/jpeg', 'video/mp4', 'video/quicktime', 'video/webm',
  'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/mpeg', 'audio/webm', 'audio/ogg', 'audio/wav', 'audio/x-wav'
]);

-- Para dar permisos de admin (editar retos y el cartón), con el nombre en minúsculas y sin tildes:
-- update public.bingo_jugadores set admin = true where clave = 'tu nombre';
