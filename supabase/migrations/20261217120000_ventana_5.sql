-- Más tiempo para subir la foto de un momento: 5 minutos en vez de 3.
alter table public.bingo_config alter column ventana set default 5;
update public.bingo_config set ventana = 5;
