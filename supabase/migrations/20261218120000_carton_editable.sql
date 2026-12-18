-- El admin edita el tamaño del cartón (3x3 a 6x6) y el orden de las casillas desde la app.
alter table public.bingo_config add column lado int not null default 4 check (lado between 3 and 6);
-- Al reordenar se intercambian posiciones: sin "unique" para no chocar a mitad del cambio.
alter table public.bingo_retos drop constraint bingo_retos_orden_key;
