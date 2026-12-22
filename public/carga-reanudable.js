export const BYTES_PARTE = 8 * 1024 * 1024;
const hexadecimal = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');

export async function huellaVideo(archivo) {
  const hash = [];
  for (let desde = 0; desde < archivo.size; desde += BYTES_PARTE) {
    const tramo = await archivo.slice(desde, desde + BYTES_PARTE).arrayBuffer();
    hash.push(hexadecimal(await crypto.subtle.digest('SHA-256', tramo)));
  }
  return hexadecimal(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hash.join(''))));
}

export async function transmitir({ archivo, estado, api, put, informar, confirmar = () => true }) {
  const ruta = '/api/medios/' + encodeURIComponent(estado.medioId);
  const totales = Math.ceil(archivo.size / BYTES_PARTE);
  const todas = Array.from({ length: totales }, (_, i) => i + 1);
  const renovación = await api(ruta + '/renovar', 'POST', { partes: todas });
  if (!confirmar()) return null;
  let transferidos = renovación.partesRecibidas.reduce((total, p) => total + p.bytes, 0);
  informar(transferidos, archivo.size);
  for (const parte of renovación.partes) {
    if (!confirmar()) return null;
    const desde = (parte.numeroParte - 1) * BYTES_PARTE;
    const contenido = archivo.slice(desde, desde + parte.bytes);
    let respuesta = await put(parte.url, contenido);
    if (respuesta.status === 403 && confirmar()) {
      const nueva = await api(ruta + '/renovar', 'POST', { partes: [parte.numeroParte] });
      if (!confirmar()) return null;
      const permiso = nueva.partes[0];
      respuesta = permiso ? await put(permiso.url, contenido) : { ok: true };
    }
    if (!confirmar()) return null;
    if (!respuesta.ok) throw new Error('Se interrumpió la carga. Vuelve a elegir el mismo archivo para continuar.');
    transferidos += parte.bytes;
    informar(transferidos, archivo.size);
  }
  return confirmar() ? api(ruta + '/finalizar', 'POST') : null;
}
