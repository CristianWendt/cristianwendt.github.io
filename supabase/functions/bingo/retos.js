// El cartón es de 4x4. Los retos viven en la base (tabla bingo_retos) y el admin los edita desde la app.
// Esta lista solo sirve para armar el cartón vacío en local y en las pruebas.
export const MAX_JUGADORES = 6;

export const RETOS_INICIALES = Array.from({ length: 16 }, (_, i) => ({ id: `r${i + 1}`, orden: i, titulo: "", detalle: "", fotos: 1, dificultad: 1 }));
