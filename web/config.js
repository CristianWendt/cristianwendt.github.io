// En este computador usa dev/server.mjs (datos de prueba); publicada, la Edge Function de Supabase.
export const API = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "/api"
  : "https://sdurkceyyseizuraihnt.supabase.co/functions/v1/bingo";
