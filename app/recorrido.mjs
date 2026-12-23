import { obtenerCasaPublica, leerVideoPublicado } from './propiedades.mjs';
import { PublicError } from './registro.mjs';

export function consultarRecorrido(db, casaId, versionSolicitada) {
  return db.transaction(async query => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const { versionId } = await obtenerCasaPublica({ query }, casaId);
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
    return { manifiesto: { casaId, versionId, guiado, interactivo: null }, video };
  });
}
