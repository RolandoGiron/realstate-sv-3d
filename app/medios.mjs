import { limitesMedios, presupuestoDerivados, reservarMedio } from './consumo-medios.mjs';
import { PublicError } from './registro.mjs';
import { autorizarCasa, autorizarAdministrador } from './permisos.mjs';
import { encolarVideo } from './trabajos-medios.mjs';
import { ErrorAlmacenamiento } from './almacenamiento.mjs';

const MIB = 1024 * 1024;
const PARTE = 8 * MIB;
const TTL = 300;
const formatos = { foto: ['jpg','jpeg','png','webp'], video: ['mp4','mov','webm'], video360: ['mp4','mov','webm'] };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function editable(recurso, versionId) {
  if (recurso.versionId !== versionId || recurso.version?.estado !== 'borrador') {
    throw new PublicError(409, 'La versión ya no es un borrador editable.');
  }
}

function argumentos(medio) {
  return { clave: medio.clave, uploadId: medio.carga_id };
}

function tamanos(bytes) {
  return Array.from({ length: Math.ceil(bytes / PARTE) }, (_, i) => Math.min(PARTE, bytes - i * PARTE));
}

function estado(medio, partes = []) {
  return { medioId: medio.id, estado: medio.estado, tipo: medio.tipo, diagnostico: medio.diagnostico_video ?? null, nombre: medio.nombre, bytes: Number(medio.bytes),
    huella: medio.huella_archivo ?? null, partesRecibidas: partes.map(({ numeroParte, bytes }) => ({ numeroParte, bytes })) };
}

async function permisos(almacen, medio, recibidas, solo) {
  const recibidos = new Set(recibidas.map(p => p.numeroParte));
  const partes = tamanos(Number(medio.bytes)).map((bytes, i) => ({ numeroParte: i + 1, bytes }));
  return Promise.all(partes.filter(p => !recibidos.has(p.numeroParte) && (!solo || solo.has(p.numeroParte))).map(async parte => {
    const { url, expiraEn } = await almacen.firmarParte({ ...argumentos(medio), ...parte, ttlSegundos: TTL });
    return { ...parte, url, expiraEn };
  }));
}

export async function iniciarMedio(q, almacen, usuario, input, ahora) {
  const tipo = input?.tipo;
  const nombre = typeof input?.nombre === 'string' ? input.nombre.trim() : '';
  const extension = nombre.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const bytes = input?.bytes;
  const huella = input?.huella ?? null;
  if (!Object.hasOwn(formatos, tipo) || !nombre || nombre.length > 180 || /[\\/\u0000-\u001f]/.test(nombre)
      || !formatos[tipo].includes(extension) || !Number.isSafeInteger(bytes)
      || (huella !== null && (typeof huella !== 'string' || !/^[a-f0-9]{64}$/.test(huella)))
      || bytes < 1 || bytes > (tipo === 'foto' ? 12 : 200) * MIB || !uuid.test(input?.versionId)) {
    throw new PublicError(422, 'Revisa el formato, el tamaño y la versión del archivo.');
  }
  const recurso = await autorizarCasa(usuario, input.casaId, 'medios', { consulta: q, bloquear: 'actualizar' });
  editable(recurso, input.versionId);
  const { rows: [{ total }] } = await q(
    "SELECT count(*)::int AS total FROM medios WHERE version_id = $1 AND estado <> 'cancelado'", [input.versionId]
  );
  if (total >= 12) throw new PublicError(422, 'Este borrador admite hasta doce archivos.');
  const reserva = bytes + presupuestoDerivados(tipo);
  await reservarMedio(q, recurso.cuentaId, reserva);
  const carga = await almacen.iniciarCargaPorPartes({ extension });
  try {
    const { rows: [medio] } = await q(
      'INSERT INTO medios (casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,creado_en,actualizado_en,huella_archivo,reserva_bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11) RETURNING *',
      [recurso.casaId, recurso.cuentaId, input.versionId, tipo, nombre, bytes, carga.clave, carga.uploadId, ahora, huella, reserva]
    );
    return { ...estado(medio), partes: await permisos(almacen, medio, []) };
  } catch (error) {
    await almacen.abortarCargaPorPartes(carga).catch(() => {});
    throw error;
  }
}

async function situacion(q, medio) {
  const { rows: [trabajo] } = await q(
    'SELECT estado, error, resultado FROM trabajos_medios WHERE medio_id = $1', [medio.id]
  );
  const salidas = trabajo?.resultado?.salidas ?? {};
  return { ...estado(medio), procesamiento: trabajo?.estado ?? null, fallo: trabajo?.error ?? null,
    vista: Object.fromEntries(['portada','guiado','orientacion','costura'].filter(nombre => salidas[nombre])
      .map(nombre => [nombre, '/api/medios/' + medio.id + '/vista/' + nombre])) };
}

async function medioEnviado(q, usuario, medio) {
  if (usuario.rol !== 'administrador') throw new PublicError(404, 'Archivo no encontrado.');
  await autorizarAdministrador(usuario, { consulta: q });
  const { rows } = await q("SELECT 1 FROM solicitudes_revision WHERE version_id = $1 AND casa_id = $2", [medio.version_id, medio.casa_id]);
  if (!rows.length) throw new PublicError(404, 'Archivo no encontrado.');
}

export async function listarVideos(q, usuario, casaId) {
  const recurso = await autorizarCasa(usuario, casaId, 'medios', { consulta: q });
  const { rows } = await q(
    "SELECT * FROM medios WHERE casa_id = $1 AND cuenta_id = $2 AND version_id = $3 AND tipo IN ('video','video360') AND estado <> 'cancelado' ORDER BY creado_en,id",
    [recurso.casaId, recurso.cuentaId, recurso.versionId]
  );
  return Promise.all(rows.map(medio => situacion(q, medio)));
}

export async function consultarVistaVideo(q, usuario, id, nombre) {
  if (!idValidoParaVista(id, nombre)) throw new PublicError(404, 'Vista no encontrada.');
  const { rows: [medio] } = await q("SELECT * FROM medios WHERE id = $1 AND estado = 'cargado'", [id]);
  if (!medio) throw new PublicError(404, 'Vista no encontrada.');
  if (nombre === 'esferico') {
    if (medio.cuenta_id !== usuario.cuentaId || medio.tipo !== 'video360' || medio.limpiado_en) {
      throw new PublicError(404, 'Vista no encontrada.');
    }
    const recurso = await autorizarCasa(usuario, medio.casa_id, 'editar', { consulta: q });
    if (recurso.versionId !== medio.version_id || recurso.version?.estado !== 'borrador') {
      throw new PublicError(404, 'Vista no encontrada.');
    }
  } else if (medio.cuenta_id === usuario.cuentaId) {
    await autorizarCasa(usuario, medio.casa_id, 'leer', { consulta: q });
  } else await medioEnviado(q, usuario, medio);
  const { rows: [trabajo] } = await q(
    "SELECT resultado FROM trabajos_medios WHERE medio_id = $1 AND estado IN ('listo','requiere_revision') AND ($2 <> 'esferico' OR estado = 'listo')",
    [id, nombre]
  );
  const salida = trabajo?.resultado?.salidas?.[nombre];
  if (!salida) throw new PublicError(404, 'Vista no encontrada.');
  return salida;
}

function idValidoParaVista(id, nombre) {
  return uuid.test(id) && ['portada','guiado','orientacion','costura','esferico'].includes(nombre);
}

export async function operarMedio(q, almacen, usuario, id, accion, input, ahora) {
  if (!uuid.test(id)) throw new PublicError(404, 'Archivo no encontrado.');
  const { rows: [enlace] } = await q('SELECT casa_id, cuenta_id FROM medios WHERE id = $1', [id]);
  if (!enlace) throw new PublicError(404, 'Archivo no encontrado.');
  if (enlace.cuenta_id !== usuario.cuentaId) {
    if (accion !== 'consultar') throw new PublicError(404, 'Archivo no encontrado.');
    const { rows: [medio] } = await q('SELECT * FROM medios WHERE id = $1', [id]);
    await medioEnviado(q, usuario, medio);
    return situacion(q, medio);
  }
  const recurso = await autorizarCasa(usuario, enlace.casa_id, 'medios', { consulta: q, bloquear: 'actualizar' });
  const { rows: [medio] } = await q('SELECT * FROM medios WHERE id = $1 FOR UPDATE', [id]);
  if (accion !== 'consultar' || medio.estado === 'subiendo') editable(recurso, medio.version_id);
  if (accion === 'reintentar') {
    const { rowCount } = await q(
      "UPDATE trabajos_medios SET estado = 'pendiente', error = NULL, intentos = 0, disponible_en = $2 WHERE medio_id = $1 AND estado = 'fallido' AND resultado IS NULL",
      [id, ahora]
    );
    if (!rowCount) throw new PublicError(409, 'El video no tiene un fallo temporal que se pueda reintentar.');
    return situacion(q, medio);
  }
  const args = argumentos(medio);
  if (accion === 'tipo') {
    if (medio.estado !== 'cargado' || !['video', 'video360'].includes(medio.tipo)
      || !['video', 'video360'].includes(input?.tipo)) {
      throw new PublicError(422, 'Solo puedes corregir la selección de un video cargado.');
    }
    if (input.tipo === medio.tipo) return estado(medio);
    const { rows: [anterior] } = await q('SELECT resultado FROM trabajos_medios WHERE medio_id = $1 FOR UPDATE', [id]);
    const presupuesto = presupuestoDerivados(input.tipo);
    await reservarMedio(q, recurso.cuentaId, Math.max(0, presupuesto - Number(medio.reserva_bytes)), limitesMedios(), { concurrente: false });
    for (const { clave } of Object.values(anterior?.resultado?.salidas ?? {})) await almacen.eliminar({ tipo: 'derivados', clave });
    await q('UPDATE medios SET tipo = $2, diagnostico_video = NULL, actualizado_en = $3, reserva_bytes = $4, bytes_derivados = 0 WHERE id = $1',
      [id, input.tipo, ahora, presupuesto]);
    await q("UPDATE trabajos_medios SET estado = 'pendiente', intentos = 0, propietario = NULL, turno = NULL, vence_en = NULL, disponible_en = $2, resultado = NULL, error = NULL WHERE medio_id = $1",
      [id, ahora]);
    return estado({ ...medio, tipo: input.tipo, diagnostico_video: null });
  }
  if (accion === 'cancelar') {
    if (medio.estado === 'cancelado') return estado(medio);
    if (medio.estado === 'cargado') {
      if (medio.tipo === 'foto') {
        const { rows } = await q('SELECT 1 FROM galeria_fotos WHERE medio_id=$1 LIMIT 1', [id]);
        if (rows.length) throw new PublicError(409, 'Retira la foto desde la galería.');
      }
      await q("UPDATE trabajos_medios SET estado = 'fallido', error = 'CANCELADO', propietario = NULL, turno = NULL, vence_en = NULL WHERE medio_id = $1",
        [id]);
      await q("UPDATE medios SET estado = 'cancelado', actualizado_en = $2 WHERE id = $1", [id, ahora]);
      return estado({ ...medio, estado: 'cancelado' });
    }
    await almacen.abortarCargaPorPartes(args);
    // Si la finalización llegó al proveedor antes de que se confirmara la base, elimina la copia.
    await almacen.eliminar(args);
    await q("UPDATE medios SET estado = 'cancelado', actualizado_en = $2, reserva_bytes = 0, limpiado_en = $2 WHERE id = $1", [id, ahora]);
    return estado({ ...medio, estado: 'cancelado' });
  }
  if (medio.estado === 'cancelado') throw new PublicError(409, 'La carga fue cancelada.');
  if (medio.estado === 'cargado') return situacion(q, medio);

  const esperadas = tamanos(Number(medio.bytes));
  if (accion === 'finalizar') {
    let terminado;
    try { terminado = await almacen.consultarTamano(args); }
    catch (error) {
      if (!(error instanceof ErrorAlmacenamiento) || error.estado !== 404) throw error;
    }
    if (terminado === undefined) {
      const partes = (await almacen.listarPartes(args)).sort((a,b) => a.numeroParte - b.numeroParte);
      if (partes.length !== esperadas.length || partes.some((p,i) => p.numeroParte !== i + 1 || p.bytes !== esperadas[i])) {
        throw new PublicError(409, 'Todavía faltan partes válidas de la carga.');
      }
      await almacen.completarCargaPorPartes({ ...args, partes });
      terminado = await almacen.consultarTamano(args);
    }
    if (terminado.bytes !== Number(medio.bytes)) throw new PublicError(409, 'El tamaño final no coincide con el anunciado.');
    await q("UPDATE medios SET estado = 'cargado', actualizado_en = $2, bytes_guardados = bytes, reserva_bytes = $3 WHERE id = $1", [id, ahora, presupuestoDerivados(medio.tipo)]);
    await encolarVideo(q, medio, ahora);
    return estado({ ...medio, estado: 'cargado' });
  }

  const partes = (await almacen.listarPartes(args)).filter(p => esperadas[p.numeroParte - 1] === p.bytes);
  if (accion === 'consultar') return estado(medio, partes);
  const lista = input?.partes;
  if (!Array.isArray(lista) || !lista.length || lista.length > esperadas.length ||
      !lista.every(n => Number.isInteger(n) && n >= 1 && n <= esperadas.length)) {
    throw new PublicError(422, 'Indica las partes que deseas renovar.');
  }
  await q('UPDATE medios SET actualizado_en=$2 WHERE id=$1', [id, ahora]);
  return { ...estado(medio, partes), partes: await permisos(almacen, medio, partes, new Set(lista)) };
}
