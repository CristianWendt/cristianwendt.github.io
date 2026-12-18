// Horarios en hora de Chile. Una "jornada" va de 4:00 a 4:00: el carrete de la noche cuenta para el día que empezó.
const TZ = "America/Santiago";
const CORTE_MS = 4 * 3600e3;

function partes(fecha) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  return Object.fromEntries(f.formatToParts(fecha).map((p) => [p.type, p.value]));
}

/** "2026-12-20" para cualquier instante entre el 20 a las 4:00 y el 21 a las 3:59 (hora de Chile). */
export function jornadaDe(fecha) {
  const p = partes(new Date(fecha.getTime() - CORTE_MS));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Instante real de la jornada a los `minutos` desde su medianoche (pueden pasar de 24 h). */
export function instante(jornada, minutos) {
  const [y, m, d] = jornada.split("-").map(Number);
  const supuesto = Date.UTC(y, m - 1, d, 0, minutos);
  const p = partes(new Date(supuesto));
  const desfase = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - supuesto;
  return new Date(supuesto - desfase);
}

/** `porDia` horas sorpresa repartidas en el horario, sin dos muy seguidas. Solo las que aún no pasan. */
export function planear(jornada, { por_dia, hora_inicio, hora_fin }, ahora, azar = Math.random) {
  const tramo = (hora_fin - hora_inicio) / por_dia;
  return Array.from({ length: por_dia }, (_, i) => instante(jornada, Math.round(hora_inicio + tramo * (i + 0.15 + azar() * 0.7))))
    .filter((t) => t > ahora);
}
