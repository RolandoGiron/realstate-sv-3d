import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { presupuestoDerivados } from './consumo-medios.mjs';
import { PublicError } from './registro.mjs';
import { autorizarCasa } from './permisos.mjs';

const maxBytes = 12 * 1024 * 1024;
const maxPixeles = 20_000_000;
const opciones = { limitInputPixels: maxPixeles, failOn: 'warning' };
const tamanos = { miniatura: [360, 270], portada: [1440, 1080], social: [1200, 630] };
const idValido = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function optimizarFoto(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > maxBytes) {
    throw new PublicError(422, 'La foto supera el tamaño admitido.');
  }
  try {
    const imagen = sharp(bytes, opciones);
    const datos = await imagen.metadata();
    if (!['jpeg','png','webp'].includes(datos.format) || (datos.pages ?? 1) !== 1) throw new Error('Formato');
    const salida = {};
    for (const [tipo, [width, height]] of Object.entries(tamanos)) {
      salida[tipo] = await imagen.clone().autoOrient().resize({ width, height, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: tipo === 'miniatura' ? 76 : 84 })
        .toBuffer({ resolveWithObject: true });
    }
    return salida;
  } catch {
    throw new PublicError(422, 'La imagen está dañada, supera el límite de píxeles o no tiene un formato admitido.');
  }
}

export async function descargar(almacen, tipo, clave, limite) {
  const { url } = await almacen.crearLecturaTemporal({ tipo, clave, ttlSegundos: 30 });
  const respuesta = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' }).catch(() => null);
  if (!respuesta?.ok || !respuesta.body) throw new PublicError(502, 'No se pudo leer la imagen almacenada.');
  const fragmentos = [];
  let total = 0;
  const lector = respuesta.body.getReader();
  try {
    while (true) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.byteLength;
      if (total > limite) {
        await lector.cancel();
        throw new PublicError(422, 'La imagen supera el tamaño admitido.');
      }
      fragmentos.push(Buffer.from(value));
    }
  } finally { lector.releaseLock(); }
  return Buffer.concat(fragmentos, total);
}

async function guardarDerivado(almacen, bytes) {
  const tipo = 'derivados';
  const carga = await almacen.iniciarCargaPorPartes({ tipo, extension: 'jpg' });
  try {
    const { url } = await almacen.firmarParte({ ...carga, numeroParte: 1, bytes: bytes.length });
    const subida = await fetch(url, { method: 'PUT', body: bytes, signal: AbortSignal.timeout(15000), redirect: 'error' });
    const etag = subida.headers.get('etag');
    if (!subida.ok || !etag) throw new PublicError(502, 'No se pudo guardar la imagen optimizada.');
    await almacen.completarCargaPorPartes({ ...carga, partes: [{ numeroParte: 1, etag }] });
    return carga.clave;
  } catch (error) {
    await almacen.abortarCargaPorPartes(carga).catch(() => {});
    await almacen.eliminar(carga).catch(() => {});
    throw error;
  }
}

export async function leerGaleria(q, versionId, casaId) {
  const { rows } = await q(
    'SELECT g.medio_id::text AS id, g.portada, m.nombre FROM galeria_fotos g JOIN medios m ON m.id = g.medio_id WHERE g.version_id = $1 ORDER BY g.posicion',
    [versionId]
  );
  return rows.map(foto => ({ ...foto, url: '/api/casas/' + casaId + '/galeria/' + foto.id }));
}

function exigirEditable(recurso, versionId) {
  if (recurso.versionId !== versionId || recurso.version?.estado !== 'borrador') {
    throw new PublicError(409, 'La versión del anuncio ya no es editable.');
  }
}

export async function procesarFoto(q, almacen, usuario, casaId, input) {
  const recurso = await autorizarCasa(usuario, casaId, 'medios', { consulta: q, bloquear: 'actualizar' });
  exigirEditable(recurso, input?.versionId);
  if (typeof input.medioId !== 'string' || !idValido.test(input.medioId)) throw new PublicError(404, 'Foto no encontrada.');
  const { rows: [medio] } = await q(
    "SELECT * FROM medios WHERE id = $1 AND casa_id = $2 AND cuenta_id = $3 AND version_id = $4 AND tipo = 'foto' AND estado = 'cargado'",
    [input.medioId, recurso.casaId, recurso.cuentaId, recurso.versionId]
  );
  if (!medio) throw new PublicError(404, 'Foto no encontrada.');
  const galeria = await leerGaleria(q, recurso.versionId, casaId);
  if (galeria.some(foto => foto.id === medio.id)) return galeria;
  if (galeria.length >= 12) throw new PublicError(422, 'La galería admite hasta doce fotos.');
  const { rows: [procesada] } = await q('SELECT medio_id FROM fotos_procesadas WHERE medio_id = $1', [medio.id]);
  const variantes = {};
  try {
    if (!procesada) {
      const bytes = await descargar(almacen, 'originales', medio.clave, maxBytes);
      const huella = createHash('sha256').update(bytes).digest('hex');
      const duplicada = await q(
        'SELECT medio_id FROM fotos_procesadas WHERE huella = $1 AND version_id = $2 UNION SELECT f.medio_id FROM galeria_fotos g JOIN fotos_procesadas f ON f.medio_id = g.medio_id WHERE f.huella = $1 AND g.version_id = $2',
        [huella, recurso.versionId]
      );
      if (duplicada.rows.length) throw new PublicError(422, 'Esta foto ya está en el anuncio.');
      const optimizadas = Object.entries(await optimizarFoto(bytes));
      if (optimizadas.reduce((n, [, salida]) => n + salida.data.length, 0) > presupuestoDerivados('foto')) {
        throw new PublicError(422, 'Las imágenes optimizadas superan el tamaño admitido.');
      }
      for (const [tipo, salida] of optimizadas) {
        const clave = await guardarDerivado(almacen, salida.data);
        variantes[tipo] = { clave, bytes: salida.data.length, ancho: salida.info.width, alto: salida.info.height };
      }
      await q('INSERT INTO fotos_procesadas VALUES ($1,$2,$3,$4::jsonb)',
        [medio.id, recurso.versionId, huella, JSON.stringify(variantes)]);
      const bytesDerivados = Object.values(variantes).reduce((n, variante) => n + variante.bytes, 0);
      await q('UPDATE medios SET reserva_bytes=0, bytes_derivados=$2 WHERE id=$1', [medio.id, bytesDerivados]);
    }
    await q('INSERT INTO galeria_fotos VALUES ($1,$2,$3,$4)',
      [recurso.versionId, medio.id, galeria.length, galeria.length === 0]);
    return leerGaleria(q, recurso.versionId, casaId);
  } catch (error) {
    await Promise.allSettled(Object.values(variantes).map(({ clave }) => almacen.eliminar({ tipo: 'derivados', clave })));
    throw error;
  }
}

export async function ordenarGaleria(q, usuario, casaId, input) {
  const recurso = await autorizarCasa(usuario, casaId, 'medios', { consulta: q, bloquear: 'actualizar' });
  exigirEditable(recurso, input?.versionId);
  const actual = await leerGaleria(q, recurso.versionId, casaId);
  const ids = input.fotos;
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length || !ids.every(id => actual.some(foto => foto.id === id))) {
    throw new PublicError(422, 'Incluye cada foto propia a lo sumo una vez.');
  }
  const portada = input.portada ?? ids[0];
  if (portada && !ids.includes(portada)) throw new PublicError(422, 'Elige una portada de esta galería.');
  await q('DELETE FROM galeria_fotos WHERE version_id = $1', [recurso.versionId]);
  for (const [i, id] of ids.entries()) {
    await q('INSERT INTO galeria_fotos VALUES ($1,$2,$3,$4)', [recurso.versionId, id, i, id === portada]);
  }
  const retiradas = actual.filter(foto => !ids.includes(foto.id)).map(foto => foto.id);
  if (retiradas.length) {
    await q(
      "UPDATE medios m SET estado='cancelado', actualizado_en=now() WHERE m.id=ANY($1::uuid[]) AND m.version_id=$2 AND NOT EXISTS(SELECT 1 FROM galeria_fotos g WHERE g.medio_id=m.id)",
      [retiradas, recurso.versionId]
    );
  }
  return leerGaleria(q, recurso.versionId, casaId);
}

export async function leerMiniatura(q, almacen, usuario, casaId, medioId) {
  if (!idValido.test(medioId)) throw new PublicError(404, 'Foto no encontrada.');
  const recurso = await autorizarCasa(usuario, casaId, 'leer', { consulta: q });
  const { rows: [foto] } = await q(
    'SELECT f.variantes FROM galeria_fotos g JOIN fotos_procesadas f ON f.medio_id = g.medio_id WHERE g.version_id = $1 AND g.medio_id = $2',
    [recurso.versionId, medioId]
  );
  if (!foto) throw new PublicError(404, 'Foto no encontrada.');
  return descargar(almacen, 'derivados', foto.variantes.miniatura.clave, 2 * 1024 * 1024);
}


export async function leerMiniaturaRevision(q, almacen, versionId, medioId) {
  if (!idValido.test(versionId) || !idValido.test(medioId)) throw new PublicError(404, 'Foto no encontrada.');
  const { rows: [foto] } = await q(
    'SELECT f.variantes FROM solicitudes_revision s JOIN galeria_fotos g ON g.version_id = s.version_id JOIN fotos_procesadas f ON f.medio_id = g.medio_id WHERE s.version_id = $1 AND g.medio_id = $2',
    [versionId, medioId]
  );
  if (!foto) throw new PublicError(404, 'Foto no encontrada.');
  return descargar(almacen, 'derivados', foto.variantes.miniatura.clave, 2 * 1024 * 1024);
}
