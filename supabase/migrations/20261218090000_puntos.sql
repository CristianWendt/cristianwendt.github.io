-- Dificultad por reto (1 fácil, 2 media, 3 difícil = puntos que da) y bonus por cada línea completa.
alter table public.bingo_retos add column dificultad int not null default 1 check (dificultad between 1 and 3);
alter table public.bingo_config add column bonus_linea int not null default 3;
