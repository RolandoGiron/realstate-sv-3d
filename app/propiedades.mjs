import { createPool, databaseUrl } from './db.mjs';
import { PublicError } from './registro.mjs';

// Lectura pública de una casa. Devuelve la versión aprobada y disponible con los
// identificadores internos que el servidor necesita (versionId y responsableId). La ruta
// HTTP debe proyectar solo CAMPOS_PUBLICOS_CASA: nunca responsableId, cuentaId ni versiones
// pendientes o borradores.
const patronUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CAMPOS_PUBLICOS_CASA = Object.freeze([
  'casaId', 'versionId', 'alias', 'titulo', 'descripcion'
]);

export function vistaPublicaCasa(casa) {
  if (!casa || typeof casa !== 'object') throw new PublicError(404, 'Casa no encontrada.');
  return {
    casaId: casa.casaId,
    versionId: casa.versionId,
    alias: casa.alias,
    titulo: casa.titulo,
    descripcion: casa.descripcion
  };
}

function resolverArgumentos(primero, segundo) {
  if (typeof primero === 'string') {
    if (segundo === undefined) {
      const db = createPool(databaseUrl());
      return { db, casaId: primero, propio: true };
    }
    if (segundo && typeof segundo.query === 'function') {
      return { db: segundo, casaId: primero, propio: false };
    }
    if (segundo && typeof segundo.db?.query === 'function') {
      return { db: segundo.db, casaId: primero, propio: false };
    }
    throw new TypeError('La lectura pública necesita un grupo de conexiones válido.');
  }
  if (primero && typeof primero.query === 'function' && typeof segundo === 'string') {
    return { db: primero, casaId: segundo, propio: false };
  }
  throw new TypeError('Uso: obtenerCasaPublica(casaId) u obtenerCasaPublica(db, casaId).');
}

export async function obtenerCasaPublica(primero, segundo) {
  const { db, casaId, propio } = resolverArgumentos(primero, segundo);
  try {
    if (typeof casaId !== 'string' || !patronUuid.test(casaId)) {
      throw new PublicError(404, 'Casa no encontrada.');
    }
    const { rows } = await db.query(`
      SELECT ca.id::text AS "casaId",
             ve.id::text AS "versionId",
             ve.responsable_id::text AS "responsableId",
             an.alias,
             ve.titulo,
             ve.descripcion
      FROM anuncios an
      JOIN casas ca ON ca.id = an.casa_id AND ca.cuenta_id = an.cuenta_id
      JOIN cuentas cu ON cu.id = an.cuenta_id
      JOIN versiones_anuncio ve
        ON ve.id = an.version_aprobada_id
       AND ve.casa_id = an.casa_id
       AND ve.cuenta_id = an.cuenta_id
      WHERE an.casa_id = $1::uuid
        AND an.disponible = true
        AND ve.estado = 'aprobada'
        AND ve.responsable_id IS NOT NULL
    `, [casaId]);
    if (rows.length !== 1) throw new PublicError(404, 'Casa no encontrada.');
    const fila = rows[0];
    return {
      casaId: fila.casaId,
      versionId: fila.versionId,
      responsableId: fila.responsableId,
      alias: fila.alias,
      titulo: fila.titulo,
      descripcion: fila.descripcion
    };
  } finally {
    if (propio) await db.close();
  }
}
