-- Momentos: avisos a horas sorpresa para que todos saquen una foto al mismo tiempo.
alter table public.bingo_config
  add column admin text,                              -- clave para el reloj y el lanzamiento manual
  add column vapid_publica text,
  add column vapid_privada text,
  add column desde date,                              -- primer y último día con avisos automáticos (hora de Chile)
  add column hasta date,                              -- vacíos = apagados
  add column por_dia int not null default 4,
  add column ventana int not null default 3,          -- minutos para responder
  add column hora_inicio int not null default 660,    -- 11:00, en minutos desde medianoche
  add column hora_fin int not null default 1560;      -- 02:00 del día siguiente

create table public.bingo_momentos (
  id uuid primary key,
  inicio timestamptz not null,
  jornada date,                                       -- null = lanzado a mano
  avisado boolean not null default false
);

create table public.bingo_momento_fotos (
  id uuid primary key,
  momento uuid not null references public.bingo_momentos (id) on delete cascade,
  jugador uuid not null references public.bingo_jugadores (id) on delete cascade,
  creada timestamptz not null default now(),
  unique (momento, jugador)
);

create table public.bingo_suscripciones (
  endpoint text primary key,
  jugador uuid not null references public.bingo_jugadores (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  creada timestamptz not null default now()
);

alter table public.bingo_momentos enable row level security;
alter table public.bingo_momento_fotos enable row level security;
alter table public.bingo_suscripciones enable row level security;
revoke all on public.bingo_momentos, public.bingo_momento_fotos, public.bingo_suscripciones from anon, authenticated;
grant select, insert, update, delete on public.bingo_momentos, public.bingo_momento_fotos, public.bingo_suscripciones to service_role;

-- Reloj: cada minuto llama a la función para armar el día y mandar los avisos que tocan.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('bingo-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://sdurkceyyseizuraihnt.supabase.co/functions/v1/bingo/tick',
    headers := jsonb_build_object('content-type', 'application/json', 'x-admin', (select admin from public.bingo_config)),
    body := '{}'::jsonb
  ) where exists (select 1 from public.bingo_config where admin is not null)
$$);
