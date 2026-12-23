import { PublicError } from './registro.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const poseValida = ({ rumbo, inclinacion }) => Number.isFinite(rumbo) && rumbo >= -180 && rumbo <= 180
  && Number.isFinite(inclinacion) && inclinacion >= -84 && inclinacion <= 84;

function exigirBorrador(recurso, versionId) {
  if (recurso.versionId !== versionId || recurso.version?.estado !== 'borrador') {
    throw new PublicError(409, 'La versión editable del anuncio cambió.');
  }
}

export async function leerAmbientes(consulta, versionId) {
  const { rows: [fila] } = await consulta('SELECT ambientes, revision FROM versiones_anuncio WHERE id=$1', [versionId]);
  return fila ?? { ambientes: [], revision: null };
}

async function escenasProcesadas(consulta, recurso) {
  const { rows } = await consulta(`
    SELECT m.id::text AS id, m.nombre, t.resultado#>'{salidas,esferico,duracion}' AS duracion
    FROM medios m JOIN trabajos_medios t ON t.medio_id=m.id AND t.version_id=m.version_id
    WHERE m.casa_id=$1 AND m.cuenta_id=$2 AND m.version_id=$3 AND m.tipo='video360'
      AND m.estado='cargado' AND m.limpiado_en IS NULL AND t.estado='listo' AND t.operacion='procesar-video'
      AND NULLIF(t.resultado#>>'{salidas,esferico,clave}', '') IS NOT NULL
    ORDER BY m.creado_en,m.id
  `, [recurso.casaId, recurso.cuentaId, recurso.versionId]);
  return rows.filter(fila => Number.isFinite(fila.duracion) && fila.duracion > 0)
    .map(fila => ({ id: fila.id, nombre: fila.nombre, duracionMs: Math.ceil(fila.duracion * 1000),
      url: '/api/medios/' + fila.id + '/vista/esferico' }));
}

export async function datosAmbientes(consulta, recurso, versionId) {
  exigirBorrador(recurso, versionId);
  return { ...await leerAmbientes(consulta, versionId), escenas: await escenasProcesadas(consulta, recurso) };
}

function validarAmbientes(entrada, escenas) {
  if (!Array.isArray(entrada) || entrada.length > 30) {
    throw new PublicError(422, 'Guarda como máximo 30 ambientes.');
  }
  const tiempos = new Map(escenas.map(escena => [escena.id, escena.duracionMs]));
  const ids = new Set();
  const ambientes = entrada.map(ambiente => {
    if (!ambiente || typeof ambiente.id !== 'string' || !uuid.test(ambiente.id)
      || !tiempos.has(ambiente.recursoId) || !Number.isSafeInteger(ambiente.tiempoMs)
      || ambiente.tiempoMs < 0 || ambiente.tiempoMs >= tiempos.get(ambiente.recursoId)
      || !poseValida(ambiente)) {
      throw new PublicError(422, 'Elige un video 360° de esta versión y un instante y orientación válidos.');
    }
    const id = ambiente.id.toLowerCase();
    const nombre = typeof ambiente.nombre === 'string' ? ambiente.nombre.trim() : '';
    if (ids.has(id) || nombre.length < 2 || nombre.length > 80 || /[\u0000-\u001f<>]/.test(nombre)
      || !Array.isArray(ambiente.enlaces) || ambiente.enlaces.length >= 30) {
      throw new PublicError(422, 'Revisa los nombres, identificadores y enlaces de los ambientes.');
    }
    ids.add(id);
    const { recursoId, tiempoMs, rumbo, inclinacion } = ambiente;
    return { id, nombre, recursoId, tiempoMs, rumbo, inclinacion, enlaces: ambiente.enlaces };
  });

  for (const ambiente of ambientes) {
    const destinos = new Set();
    ambiente.enlaces = ambiente.enlaces.map(enlace => {
      const destinoId = typeof enlace?.destinoId === 'string' ? enlace.destinoId.toLowerCase() : '';
      const pose = { rumbo: enlace?.rumbo ?? ambiente.rumbo, inclinacion: enlace?.inclinacion ?? ambiente.inclinacion };
      if (destinoId === ambiente.id || !ids.has(destinoId) || destinos.has(destinoId) || !poseValida(pose)) {
        throw new PublicError(422, 'El punto debe llevar a otro ambiente de esta versión.');
      }
      destinos.add(destinoId);
      return { destinoId, ...pose };
    });
  }
  return ambientes;
}

export async function guardarAmbientes(consulta, recurso, versionId, input, ahora) {
  exigirBorrador(recurso, versionId);
  if (!Number.isSafeInteger(input?.revision) || input.revision < 1) {
    throw new PublicError(422, 'Indica una revisión válida.');
  }
  const actual = await leerAmbientes(consulta, versionId);
  if (actual.revision !== input.revision) throw new PublicError(409, 'El borrador cambió. Recarga el editor.');
  const ambientes = validarAmbientes(input.ambientes, await escenasProcesadas(consulta, recurso));
  const { rows: [guardada] } = await consulta(`
    UPDATE versiones_anuncio SET ambientes=$3::jsonb, revision=revision+1, actualizado_en=$4
    WHERE id=$1 AND estado='borrador' AND revision=$2 RETURNING ambientes,revision
  `, [versionId, actual.revision, JSON.stringify(ambientes), ahora]);
  if (!guardada) throw new PublicError(409, 'El borrador cambió. Recarga el editor.');
  return guardada;
}

export async function verificarAmbientesDelEnvio(consulta, recurso) {
  const { ambientes } = await leerAmbientes(consulta, recurso.versionId);
  if (ambientes.length) validarAmbientes(ambientes, await escenasProcesadas(consulta, recurso));
}
