// Arma un .zip en el navegador, sin comprimir (fotos y videos ya vienen comprimidos, así es rápido).
// Formato ZIP clásico: hasta 4 GB por archivo y 65.535 archivos, de sobra para un viaje.

const TABLA = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLA[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Fecha y hora en el formato de MS-DOS que usa el ZIP (hora local del teléfono). */
function fechaDos(fecha) {
  const d = new Date(fecha);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 1980) return [0, 33];
  return [
    (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  ];
}

export class Zip {
  partes = []; // Blobs: el navegador puede guardarlos en disco en vez de memoria
  central = [];
  cantidad = 0;
  tamano = 0;

  /** `datos` es un Blob; se lee una vez para calcular su CRC. */
  async agregar(ruta, datos, fecha = Date.now()) {
    const nombre = new TextEncoder().encode(ruta);
    const crc = crc32(new Uint8Array(await datos.arrayBuffer()));
    const [hora, dia] = fechaDos(fecha);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // encabezado local
    local.setUint16(4, 20, true); // versión mínima
    local.setUint16(6, 0x0800, true); // nombres en UTF-8 (tildes y ñ)
    local.setUint16(8, 0, true); // sin comprimir
    local.setUint16(10, hora, true);
    local.setUint16(12, dia, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, datos.size, true);
    local.setUint32(22, datos.size, true);
    local.setUint16(26, nombre.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true); // entrada del directorio central
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, hora, true);
    central.setUint16(14, dia, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, datos.size, true);
    central.setUint32(24, datos.size, true);
    central.setUint16(28, nombre.length, true);
    central.setUint32(42, this.tamano, true); // dónde empieza su encabezado local
    this.partes.push(new Blob([local, nombre, datos]));
    this.central.push(central, nombre);
    this.tamano += 30 + nombre.length + datos.size;
    this.cantidad++;
  }

  blob() {
    const largo = this.central.reduce((s, x) => s + x.byteLength, 0);
    const fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); // fin del directorio central
    fin.setUint16(8, this.cantidad, true);
    fin.setUint16(10, this.cantidad, true);
    fin.setUint32(12, largo, true);
    fin.setUint32(16, this.tamano, true);
    return new Blob([...this.partes, ...this.central, fin], { type: "application/zip" });
  }
}
