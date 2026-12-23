import { obtenerCasaPublica, leerVideoPublicado } from './propiedades.mjs';
import { leerAmbientes } from './ambientes.mjs';
import { resolverAcceso } from './premium.mjs';
import { PublicError } from './registro.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ventanaSegundos = 45;

async function recursosEsfericos(consulta, acceso) {
  const { rows } = await consulta(`
    SELECT m.id::text AS "recursoId", m.tipo, t.resultado#>>'{salidas,esferico,clave}' AS clave
    FROM medios m JOIN trabajos_medios t ON t.medio_id=m.id AND t.version_id=m.version_id
    JOIN solicitudes_revision s ON s.version_id=m.version_id AND s.casa_id=m.casa_id
    JOIN decisiones_revision d ON d.version_id=s.version_id AND d.decision='aprobar'
    WHERE m.casa_id=$1 AND m.version_id=$2 AND m.cuenta_id=$3 AND m.tipo='video360'
      AND m.estado='cargado' AND m.limpiado_en IS NULL AND t.operacion='procesar-video' AND t.estado='listo'
      AND NULLIF(t.resultado#>>'{salidas,esferico,clave}', '') IS NOT NULL
      AND s.condiciones->'videos' @> jsonb_build_array(jsonb_build_object('id',m.id,'estado','listo'))
    ORDER BY m.creado_en,m.id
  `, [acceso.casaId, acceso.versionId, acceso.cuentaId]);
  return rows;
}

export function consultarRecorrido(db, casaId, versionSolicitada, ahora = new Date()) {
  return db.transaction(async query => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const { versionId } = await obtenerCasaPublica({ query }, casaId, { ficha: true });
    if (versionSolicitada !== undefined && versionId !== versionSolicitada) {
      throw new PublicError(404, 'Video no disponible.');
    }
    const video = await leerVideoPublicado(query, casaId, versionId);
    if (!video) throw new PublicError(404, 'Casa no encontrada.');
    const base = `/api/casas/${casaId}/recorrido/${versionId}`;
    const guiado = video.guiado ? {
      url: base + '/guiado',
      portada: video.portada ? base + '/portada' : null,
      duracionSeg: video.guiado.duracion ?? null
    } : null;
    let interactivo = null;
    if (versionSolicitada === undefined) {
      const acceso = await resolverAcceso(casaId, ahora, query);
      if (acceso.acceso.interactivo) {
        const recursos = await recursosEsfericos(query, acceso);
        const escenas = recursos.map(({ recursoId, tipo }) => ({ recursoId, tipo }));
        if (escenas.length) {
          const ids = new Set(escenas.map(escena => escena.recursoId));
          const { ambientes } = await leerAmbientes(query, versionId);
          const elegibles = ambientes.filter(ambiente => ids.has(ambiente.recursoId));
          const destinos = new Set(elegibles.map(ambiente => ambiente.id));
          interactivo = { escenas, ambientes: elegibles.map(ambiente => ({
            ...ambiente, enlaces: ambiente.enlaces.filter(enlace => destinos.has(enlace.destinoId))
          })) };
        }
      }
    }
    return { manifiesto: { casaId, versionId, guiado, interactivo }, video };
  });
}

export async function autorizarRecursoRecorrido(consulta, almacen, casaId, recursoId, input, reloj) {
  if (!uuid.test(casaId) || !uuid.test(recursoId)) throw new PublicError(404, 'Recurso no encontrado.');
  // Revalidar sobre las filas que comparten las bajas, aprobaciones y cambios de vigencia.
  await consulta(`SELECT cu.id FROM cuentas cu JOIN casas ca ON ca.cuenta_id=cu.id
    WHERE ca.id=$1 FOR SHARE OF cu`, [casaId]);
  await consulta('SELECT casa_id FROM anuncios WHERE casa_id=$1 FOR SHARE', [casaId]);
  const acceso = await resolverAcceso(casaId, reloj(), consulta);
  if (input?.versionId !== acceso.versionId) throw new PublicError(409, 'La ficha se actualizó.');
  if (!acceso.acceso.interactivo) throw new PublicError(403, 'El acceso 360° ya no está disponible.');
  const recurso = (await recursosEsfericos(consulta, acceso)).find(fila => fila.recursoId === recursoId);
  if (!recurso) throw new PublicError(404, 'Recurso no encontrado.');
  if (!almacen) throw new PublicError(503, 'Los videos 360° no están habilitados.');
  const fin = Date.parse(acceso.vigencia.venceEn);
  const restante = Math.floor((fin - reloj().getTime()) / 1000);
  if (restante < 2) throw new PublicError(403, 'El acceso 360° está por vencer.');
  const { url, expiraEn } = await almacen.crearLecturaTemporal({
    tipo: 'derivados', clave: recurso.clave, ttlSegundos: Math.min(ventanaSegundos, restante - 1)
  });
  const expira = Date.parse(expiraEn);
  if (!Number.isFinite(expira) || expira <= reloj().getTime() || expira > fin) {
    throw new PublicError(403, 'No se pudo entregar acceso antes del vencimiento.');
  }
  return { url, venceEnUTC: expiraEn };
}
