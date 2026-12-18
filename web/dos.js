// Parte el cartón en dos: las primeras lado² casillas son el cartón de retos y las siguientes, "Ver cosas".
const partir = () => {
for (const s of document.querySelectorAll('section.carton[aria-label="Tu cartón"]')) {
const lado = Number(s.style.getPropertyValue("--lado")) || 4;
const n = lado * lado;
if (s.children.length <= n) continue;
const titulo = document.createElement("h2");
titulo.className = "seccion";
titulo.textContent = "👀 Ver cosas";
const otro = s.cloneNode(false);
otro.setAttribute("aria-label", "Cartón Ver cosas");
const resto = [...s.children].slice(n);
resto.forEach((c, j) => { const num = c.querySelector(".num"); if (num) num.textContent = String(j + 1); });
otro.append(...resto);
s.after(titulo, otro);
}
};
new MutationObserver(partir).observe(document.documentElement, { childList: true, subtree: true });
