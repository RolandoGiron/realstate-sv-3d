import { PublicError } from './registro.mjs';
import { obtenerCasaPublica } from './propiedades.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const seleccionarRevision = `SELECT v.id::text AS "versionId", v.titulo, v.descripcion, v.zona,
  v.departamento, v.municipio, v.operacion, v.importe_centavos::text AS importe,
  v.dormitorios, v.banos, v.parqueos, v.area_terreno_m2, v.area_construccion_m2,
  s.revision, s.condiciones, s.enviada_en, d.decision, d.motivo, d.decidida_en
  FROM solicitudes_revision s JOIN versiones_anuncio v ON v.id = s.version_id
  LEFT JOIN decisiones_revision d ON d.version_id = s.version_id`;

export async function colaModeracion(db) {
  const [pendientes, reportes] = await Promise.all([
    db.query("SELECT v.id::text AS id, v.titulo FROM solicitudes_revision s JOIN versiones_anuncio v ON v.id = s.version_id WHERE v.estado = 'pendiente' ORDER BY s.enviada_en, s.id LIMIT 50"),
    db.query('SELECT id::text AS id, motivo FROM reportes_anuncio WHERE atendido_en IS NULL ORDER BY recibido_en, id LIMIT 50')
  ]);
  return { pendientes: pendientes.rows, reportes: reportes.rows };
}

export async function leerRevision(db, id) {
  if (!uuid.test(id)) throw new PublicError(404, 'Revisión no encontrada.');
  const { rows: [revision] } = await db.query(seleccionarRevision + ' WHERE s.version_id = $1', [id]);
  if (!revision) throw new PublicError(404, 'Revisión no encontrada.');
  return revision;
}

export async function copiarVersionBorrador(q, casaId, versionId, ahora) {
  const { rows: [version] } = await q(
    "INSERT INTO versiones_anuncio (casa_id, cuenta_id, numero, titulo, descripcion, responsable_id, creado_en, actualizado_en, operacion, importe_centavos, unidad, departamento, municipio, zona, dormitorios, banos, parqueos, area_terreno_m2, area_construccion_m2) " +
    "SELECT v.casa_id, v.cuenta_id, (SELECT max(numero) + 1 FROM versiones_anuncio WHERE casa_id = v.casa_id), v.titulo, v.descripcion, v.responsable_id, $3, $3, v.operacion, v.importe_centavos, v.unidad, v.departamento, v.municipio, v.zona, v.dormitorios, v.banos, v.parqueos, v.area_terreno_m2, v.area_construccion_m2 " +
    "FROM versiones_anuncio v WHERE v.id = $2 AND v.casa_id = $1 RETURNING id::text AS \"versionId\", revision",
    [casaId, versionId, ahora]
  );
  return version;
}

const controles = ['responsable', 'derechos', 'privacidad', 'ubicacion', 'medios'];
function motivoValido(valor) {
  const motivo = typeof valor === 'string' ? valor.trim() : '';
  if (motivo.length < 5 || motivo.length > 500) throw new PublicError(422, 'Escribe un motivo de 5 a 500 caracteres.');
  return motivo;
}

export async function decidirRevision(q, actor, versionId, input, ahora) {
  if (!uuid.test(versionId)) throw new PublicError(404, 'Revisión no encontrada.');
  const decision = input?.decision;
  if (decision !== 'aprobar' && decision !== 'corregir') throw new PublicError(422, 'Elige una decisión válida.');
  const motivo = motivoValido(input?.motivo);
  if (decision === 'aprobar' && controles.some(campo => input.comprobaciones?.[campo] !== true)) {
    throw new PublicError(422, 'Confirma responsable, derechos, privacidad, ubicación y medios.');
  }
  const { rows: [solicitud] } = await q('SELECT casa_id::text AS casa, revision FROM solicitudes_revision WHERE version_id = $1', [versionId]);
  if (!solicitud) throw new PublicError(404, 'Revisión no encontrada.');
  const { rows: [anuncio] } = await q(
    'SELECT a.version_pendiente_id::text AS pendiente, a.version_aprobada_id::text AS aprobada FROM anuncios a JOIN casas c ON c.id = a.casa_id WHERE a.casa_id = $1 FOR UPDATE OF c, a',
    [solicitud.casa]
  );
  if (anuncio?.pendiente !== versionId || input.revision !== solicitud.revision) {
    throw new PublicError(409, 'La revisión ya cambió o fue resuelta.');
  }
  const publicar = decision === 'aprobar';
  const { rowCount } = await q(
    "UPDATE versiones_anuncio SET estado = $2, aprobada_en = $3, actualizado_en = $4 WHERE id = $1 AND estado = 'pendiente' AND revision = $5",
    [versionId, publicar ? 'aprobada' : 'rechazada', publicar ? ahora : null, ahora, solicitud.revision]
  );
  if (rowCount !== 1) throw new PublicError(409, 'La revisión ya cambió o fue resuelta.');
  await q('INSERT INTO decisiones_revision VALUES ($1,$2,$3,$4,$5)', [versionId, actor.cuentaId, decision, motivo, ahora]);
  await q(
    'UPDATE anuncios SET version_pendiente_id = NULL, version_aprobada_id = CASE WHEN $3 THEN $2::uuid ELSE version_aprobada_id END, disponible = CASE WHEN $3 AND version_aprobada_id IS NULL THEN true ELSE disponible END, actualizado_en = $4 WHERE casa_id = $1',
    [solicitud.casa, versionId, publicar, ahora]
  );
  const borrador = publicar ? null : await copiarVersionBorrador(q, solicitud.casa, versionId, ahora);
  return { versionId, decision, borrador };
}

export async function registrarReporte(db, casaId, input, ahora) {
  const motivo = motivoValido(input?.motivo);
  const casa = await obtenerCasaPublica(db, casaId);
  const { rows: [fila] } = await db.query(
    'INSERT INTO reportes_anuncio (casa_id, version_id, motivo, recibido_en) VALUES ($1,$2,$3,$4) RETURNING id::text AS "reporteId"',
    [casa.casaId, casa.versionId, motivo, ahora]
  );
  return fila;
}

export async function atenderReporte(q, actor, id, input, ahora) {
  if (!uuid.test(id)) throw new PublicError(404, 'Reporte no encontrado.');
  const accion = input?.accion;
  if (!['cerrar', 'ocultar', 'suspender'].includes(accion)) throw new PublicError(422, 'Elige una acción válida.');
  const motivo = motivoValido(input?.motivo);
  const { rows: [reporte] } = await q(
    'SELECT r.atendido_en, r.casa_id, c.cuenta_id FROM reportes_anuncio r JOIN casas c ON c.id = r.casa_id WHERE r.id = $1 FOR UPDATE OF r', [id]
  );
  if (!reporte) throw new PublicError(404, 'Reporte no encontrado.');
  if (reporte.atendido_en) throw new PublicError(409, 'El reporte ya fue atendido.');
  if (accion === 'ocultar') {
    await q('UPDATE anuncios SET disponible = false, actualizado_en = $2 WHERE casa_id = $1', [reporte.casa_id, ahora]);
  } else if (accion === 'suspender') {
    const { rowCount } = await q(
      "UPDATE cuentas SET estado = 'suspendida', suspendida_en = $2, version_sesiones = version_sesiones + 1 WHERE id = $1 AND rol = 'anunciante' AND estado = 'activa'",
      [reporte.cuenta_id, ahora]
    );
    if (!rowCount) throw new PublicError(409, 'La cuenta ya no se puede suspender.');
  }
  await q('UPDATE reportes_anuncio SET atendido_en = $2 WHERE id = $1', [id, ahora]);
  await q('INSERT INTO acciones_moderacion (actor_id, reporte_id, accion, motivo, aplicada_en) VALUES ($1,$2,$3,$4,$5)', [actor.cuentaId, id, accion, motivo, ahora]);
  return { reporteId: id, accion };
}
