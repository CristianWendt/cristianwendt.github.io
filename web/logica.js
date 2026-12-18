export const LADO = 4; // tamaño por defecto; el admin lo cambia (3x3 a 6x6)

/** Filas, columnas y las dos diagonales de un cartón de lado × lado (posiciones 0..lado²-1). */
export function lineas(lado) {
  const n = [...Array(lado).keys()];
  return [
    ...n.map((f) => n.map((c) => f * lado + c)),
    ...n.map((c) => n.map((f) => f * lado + c)),
    n.map((i) => i * lado + i),
    n.map((i) => i * lado + lado - 1 - i),
  ];
}

/** Los retos que están en el cartón (en orden); los que sobran quedan "fuera del cartón" y no cuentan. */
export const enCarton = (estado) => estado.retos.slice(0, (estado.lado ?? LADO) ** 2);

/** Fotos de un jugador en un reto, de la más antigua a la más nueva. */
export const fotosDe = (estado, jugador, reto) =>
  estado.fotos.filter((f) => f.jugador === jugador && f.reto === reto).sort((a, b) => a.creada.localeCompare(b.creada));

export const DIFICULTAD = { 1: "Fácil", 2: "Media", 3: "Difícil" };
const valor = (r) => r.dificultad ?? 1; // puntos de un reto = su dificultad

/** Lo máximo que se puede sacar: todos los retos del cartón más el bonus de todas las líneas. */
export const puntosPosibles = (estado) =>
  enCarton(estado).reduce((s, r) => s + (r.titulo ? valor(r) : 0), 0) + lineas(estado.lado ?? LADO).length * (estado.bonus ?? 0);

/**
 * Puntos = la dificultad de cada reto completado + un bonus por cada línea (fila, columna o diagonal).
 * Más puntos primero; si empatan, más retos; si siguen empatados, va arriba quien llegó antes.
 */
export function ranking(estado) {
  const carton = enCarton(estado);
  const todas = lineas(estado.lado ?? LADO);
  return estado.jugadores
    .map((j) => {
      const hechos = new Set();
      let puntosRetos = 0;
      let ultimo = "";
      carton.forEach((r, i) => {
        const fotos = fotosDe(estado, j.id, r.id);
        if (fotos.length < r.fotos) return;
        hechos.add(i);
        puntosRetos += valor(r);
        const cuando = fotos[r.fotos - 1].creada;
        if (cuando > ultimo) ultimo = cuando;
      });
      const completas = todas.filter((l) => l.every((i) => hechos.has(i)));
      const bonus = completas.length * (estado.bonus ?? 0);
      return { ...j, hechos, total: hechos.size, ultimo, bingos: completas.length, enLinea: new Set(completas.flat()), bonus, puntos: puntosRetos + bonus };
    })
    .sort((a, b) => b.puntos - a.puntos || b.total - a.total || a.ultimo.localeCompare(b.ultimo));
}
