# 🎯 Bingo con los panas

Un bingo de retos para un viaje con amigos, con Momentos sorpresa al estilo BeReal. Es una web que se instala en el teléfono (iPhone y Android) y no necesita cuentas: entras con tu nombre y el código de la cabaña.

## Qué trae

- **Cartón de retos** de 3×3 a 6×6. Cada reto se completa subiendo una o más fotos.
- **Puntos por dificultad:** ★ fácil 1, ★★ media 2, ★★★ difícil 3. Cada línea completa (fila, columna o diagonal) suma un **bonus**.
- **Ranking en vivo**, con avisos cuando alguien completa un reto 🎯 y avisos distintos cuando alguien completa una línea 🔥.
- **Momentos:** a horas sorpresa le llega a todos un aviso, y cada uno tiene unos minutos para sacar una foto con la cámara de la app. Las fotos del resto se ven recién cuando subes la tuya.
- **Timeline** con los momentos, los retos cumplidos y los **recuerdos**: fotos, videos y audios con su hora.
- **Resumen** de cada persona: puntos, retos, líneas, momentos a tiempo y lo que subió.
- **Modo admin** para editar el cartón desde el teléfono:
  - Cambiar retos, dificultad, cuántas fotos pide cada uno, el tamaño del cartón y el bonus por línea.
  - Arrastrar casillas para cambiarlas de lugar, y agregar o eliminar retos.
  - Descargar todo el viaje (fotos, videos y audios) en un .zip ordenado en carpetas.

## Cómo está hecho

- `web/`: la app, en HTML, CSS y JavaScript sin frameworks. Se publica como sitio estático (por ejemplo en Vercel).
- `supabase/functions/bingo/`: la API, una Edge Function de Supabase (Deno).
- `supabase/migrations/`: las tablas, los buckets de fotos y recuerdos, y el reloj (pg_cron) que lanza los Momentos.
- `dev/`: un servidor local que reemplaza a Supabase con un archivo JSON, para probar sin internet.
- `test/`: pruebas de la API y del puntaje.

## Probarlo en tu computador

```bash
npm install
npm run dev
```

Abre http://localhost:4321/#prueba y entra como **Probador**, que es admin en local.

Para correr las pruebas:

```bash
npm test
```

## Armar el tuyo

Necesitas una cuenta gratis de [Supabase](https://supabase.com) y un hosting estático (por ejemplo [Vercel](https://vercel.com)).

1. **Crea un proyecto en Supabase.** Antes de aplicar las migraciones, abre `supabase/migrations/20261217000000_momentos.sql` y cambia la URL del reloj por la de tu proyecto (`https://<tu-proyecto>.supabase.co/functions/v1/bingo/tick`). Después aplica las migraciones en orden:
   ```bash
   npx supabase link --project-ref <tu-proyecto>
   npx supabase db push
   ```
2. **Genera las claves de los avisos:**
   ```bash
   npx web-push generate-vapid-keys
   ```
3. **Configura la cabaña** en el editor SQL de Supabase. Usa un código que solo conozcan ustedes y una clave de admin larga e inventada:
   ```sql
   insert into public.bingo_config (codigo, admin, vapid_publica, vapid_privada)
   values ('mi-cabana-123', '<clave larga al azar>', '<clave pública>', '<clave privada>');
   ```
4. **Publica la API:**
   ```bash
   npx supabase functions deploy bingo --no-verify-jwt
   ```
5. **Apunta la app a tu API:** en `web/config.js`, cambia la URL por la de tu proyecto. Después publica la carpeta `web/`:
   ```bash
   cd web && npx vercel deploy --prod
   ```
6. **Invita a la cabaña.** Comparte `https://<tu-sitio>/#mi-cabana-123`: con ese enlace entran sin escribir el código.
7. **Hazte admin** después de entrar con tu nombre:
   ```sql
   update public.bingo_jugadores set admin = true where clave = 'tu nombre';
   ```
   El nombre va en minúsculas y sin tildes.
8. **Activa los Momentos automáticos** con las fechas del viaje:
   ```sql
   update public.bingo_config set desde = '2026-12-20', hasta = '2026-12-23';
   ```
   Por defecto son 4 al día entre las 11:00 y las 02:00 (hora de Chile), con 5 minutos para responder.

### Detalles

- **Avisos en iPhone:** solo llegan si la app está agregada a la pantalla de inicio desde Safari (Compartir → "Agregar a pantalla de inicio"). En Android basta Chrome. La app explica los pasos sola.
- **Límites:** máximo 6 personas por cabaña (`MAX_JUGADORES` en `retos.js`) y recuerdos de hasta 50 MB, que es el límite del plan gratis de Supabase.
- **Privacidad:** las fotos quedan en buckets privados y se ven con enlaces que vencen en 24 horas. Cualquiera que tenga el código de la cabaña puede entrar, así que no lo publiques.

Hecho para un viaje al Ombligo 🏕️. Licencia MIT: úsalo, cámbialo y llévalo a tu próximo carrete.
