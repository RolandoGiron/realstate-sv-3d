import { PublicError } from './registro.mjs';
import { obtenerBorradorCasa, validarCasa } from './propiedades.mjs';
import { esCorreoValido } from './cuentas.mjs';
import { verificarAmbientesDelEnvio } from './ambientes.mjs';

export async function datosPrevia(q, recurso) {
  const borrador = await obtenerBorradorCasa(q, recurso);
  const { rows } = await q(
    'SELECT id::text AS id, nombre, correo FROM responsables WHERE cuenta_id = $1 ORDER BY nombre, id',
    [recurso.cuentaId]
  );
  return { borrador, responsables: rows };
}

function validarHorarios(entrada) {
  if (!Array.isArray(entrada) || !entrada.length || entrada.length > 28) {
    throw new PublicError(422, 'Indica al menos un horario válido de visitas.');
  }
  const hora = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const horarios = entrada.map(h => {
    if (!h || !Number.isInteger(h.dia) || h.dia < 1 || h.dia > 7
      || typeof h.desde !== 'string' || typeof h.hasta !== 'string'
      || !hora.test(h.desde) || !hora.test(h.hasta) || h.desde >= h.hasta) {
      throw new PublicError(422, 'Revisa el día y las horas de visita.');
    }
    return { dia: h.dia, desde: h.desde, hasta: h.hasta };
  }).sort((a, b) => a.dia - b.dia || a.desde.localeCompare(b.desde));
  if (horarios.some((h, i) => i > 0 && h.dia === horarios[i - 1].dia && h.desde < horarios[i - 1].hasta)) {
    throw new PublicError(422, 'Los horarios del mismo día no pueden superponerse.');
  }
  return horarios;
}

// El llamador verifica y bloquea la cuenta, la casa y el anuncio en la misma transacción.
export async function enviarRevision(q, recurso, input, { ahora, medioMuestra }) {
  if (!input || typeof input.versionId !== 'string' || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    throw new PublicError(422, 'Indica la versión y revisión que deseas enviar.');
  }
  if (input.versionId !== recurso.versionId) throw new PublicError(409, 'La versión del anuncio cambió.');
  const { rows: [existente] } = await q(
    'SELECT id::text AS "solicitudId", revision FROM solicitudes_revision WHERE version_id = $1',
    [recurso.versionId]
  );
  if (existente) {
    if (existente.revision !== input.revision) throw new PublicError(409, 'La revisión del anuncio cambió.');
    return { ...existente, repetida: true };
  }
  const borrador = await obtenerBorradorCasa(q, recurso);
  if (borrador.revision !== input.revision) throw new PublicError(409, 'La revisión del anuncio cambió.');
  const candidato = { ...borrador };
  delete candidato.casaId;
  for (const campo of ['dormitorios', 'banos', 'parqueos']) {
    if (candidato[campo] != null) candidato[campo] = String(candidato[campo]);
  }
  if (Object.keys(validarCasa(candidato).campos).length || !borrador.descripcion?.trim() ||
    !borrador.departamento || !borrador.municipio || !borrador.zona) {
    throw new PublicError(422, 'Completa los datos del anuncio antes de enviarlo.');
  }
  for (const permiso of ['anunciar', 'distribuirMedios', 'recibirContactos']) {
    if (input.autorizaciones?.[permiso] !== true) {
      throw new PublicError(422, 'Confirma las tres autorizaciones del anuncio.');
    }
  }
  const { rows: fotos } = await q(
    'SELECT medio_id::text AS id, portada FROM galeria_fotos WHERE version_id = $1 ORDER BY posicion', [borrador.versionId]
  );
  const { rows: videos } = await q(
    "SELECT m.id::text AS id, j.estado FROM medios m LEFT JOIN trabajos_medios j ON j.medio_id = m.id WHERE m.version_id = $1 AND m.tipo IN ('video','video360') AND m.estado <> 'cancelado' ORDER BY m.creado_en,m.id",
    [borrador.versionId]
  );
  if (videos.some(video => !['listo', 'requiere_revision'].includes(video.estado))) {
    throw new PublicError(422, 'Espera a que el video termine o retíralo antes de enviar.');
  }
  if (!medioMuestra && !fotos.length && !videos.length) throw new PublicError(422, 'Faltan medios listos para revisar.');
  await verificarAmbientesDelEnvio(q, recurso);
  const horarios = validarHorarios(input.horarios);
  const contacto = typeof input.contacto === 'string' ? input.contacto.trim().toLowerCase() : '';
  if (!esCorreoValido(contacto)) throw new PublicError(422, 'Indica un correo válido de contacto.');
  const { rows: [responsable] } = await q(
    'SELECT id::text AS id, nombre FROM responsables WHERE id::text = $1 AND cuenta_id = $2 FOR SHARE',
    [typeof input.responsableId === 'string' ? input.responsableId : '', recurso.cuentaId]
  );
  if (!responsable) throw new PublicError(422, 'Elige un responsable de tu cuenta.');
  const condiciones = {
    autorizaciones: { anunciar: true, distribuirMedios: true, recibirContactos: true },
    responsable, contacto, horarios, zonaHoraria: 'America/El_Salvador',
    medioMuestra: fotos.length || videos.length ? null : medioMuestra, fotos, videos
  };
  const { rowCount } = await q(
    "UPDATE versiones_anuncio SET estado = 'pendiente', responsable_id = $2, actualizado_en = $3 WHERE id = $1 AND estado = 'borrador' AND revision = $4",
    [borrador.versionId, responsable.id, ahora, borrador.revision]
  );
  if (rowCount !== 1) throw new PublicError(409, 'La revisión del anuncio cambió.');
  await q('UPDATE anuncios SET version_pendiente_id = $2, actualizado_en = $3 WHERE casa_id = $1',
    [borrador.casaId, borrador.versionId, ahora]);
  const { rows: [solicitud] } = await q(
    'INSERT INTO solicitudes_revision (version_id, casa_id, actor_id, revision, enviada_en, condiciones) VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id::text AS "solicitudId", revision',
    [borrador.versionId, borrador.casaId, recurso.cuentaId, borrador.revision, ahora, JSON.stringify(condiciones)]
  );
  return { ...solicitud, repetida: false };
}
