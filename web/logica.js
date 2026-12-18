export const LADO = 4;

export function lineas(lado) {
const n = [...Array(lado).keys()];
return [
...n.map((f) => n.map((c) => f * lado + c)),
...n.map((c) => n.map((f) => f * lado + c)),
n.map((i) => i * lado + i),
n.map((i) => i * lado + lado - 1 - i),
];
}

export const enCarton = (estado) => estado.retos.slice(0, 2 * (estado.lado ?? LADO) ** 2);

const lineasDos = (lado) => [...lineas(lado), ...lineas(lado).map((l) => l.map((i) => i + lado * lado))];

export const fotosDe = (estado, jugador, reto) =>
estado.fotos.filter((f) => f.jugador === jugador && f.reto === reto).sort((a, b) => a.creada.localeCompare(b.creada));

export const pide = (r) => Math.max(1, r.fotos ?? 1);

export const DIFICULTAD = { 1: "Fácil", 2: "Media", 3: "Difícil" };
const valor = (r) => r.dificultad ?? 1;

export const puntosPosibles = (estado) =>
enCarton(estado).reduce((s, r) => s + (r.titulo ? valor(r) : 0), 0) + lineasDos(estado.lado ?? LADO).length * (estado.bonus ?? 0);

export function ranking(estado) {
const carton = enCarton(estado);
const todas = lineasDos(estado.lado ?? LADO);
return estado.jugadores
.map((j) => {
const hechos = new Set();
let puntosRetos = 0;
let ultimo = "";
carton.forEach((r, i) => {
const fotos = fotosDe(estado, j.id, r.id);
if (fotos.length < pide(r)) return;
hechos.add(i);
puntosRetos += valor(r);
const cuando = fotos[pide(r) - 1].creada;
if (cuando > ultimo) ultimo = cuando;
});
const completas = todas.filter((l) => l.every((i) => hechos.has(i)));
const bonus = completas.length * (estado.bonus ?? 0);
return { ...j, hechos, total: hechos.size, ultimo, bingos: completas.length, enLinea: new Set(completas.flat()), bonus, puntos: puntosRetos + bonus };
})
.sort((a, b) => b.puntos - a.puntos || b.total - a.total || a.ultimo.localeCompare(b.ultimo));
}
