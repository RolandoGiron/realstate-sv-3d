import { createPool, databaseUrl } from './db.mjs';
import { PublicError } from './registro.mjs';

// T-039: derechos Premium por casa. El acceso interactivo se decide siempre en el servidor
// a partir de la cuenta activa, la versión publicada y sus derivados aprobados. Una
// vigencia ausente, futura, revocada o vencida solo conserva el guiado gratuito elegible.

const patronUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizarInstante(ahora, reloj) {
  let valor = ahora;
  if (valor === undefined || valor === null) {
    if (typeof reloj === 'function' || reloj && typeof reloj.ahora === 'function') {
      valor = typeof reloj === 'function' ? reloj() : reloj.ahora();
    } else {
      valor = new Date();
    }
  } else if (typeof valor === 'function') {
    valor = valor();
  } else if (valor && typeof valor === 'object' && typeof valor.ahora === 'function') {
    valor = valor.ahora();
  }
  const instante = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(instante.getTime())) {
    throw new TypeError('El instante de consulta debe ser una fecha UTC válida.');
  }
  return instante;
}

function esConsulta(valor) {
  return typeof valor === 'function' || (valor && typeof valor.query === 'function');
}

function resolverConsulta(opciones) {
  if (opciones === undefined || opciones === null) {
    const db = createPool(databaseUrl());
    return { consulta: db, propio: true };
  }
  if (esConsulta(opciones)) return { consulta: opciones, propio: false };
  if (typeof opciones !== 'object' || Array.isArray(opciones)) {
    throw new TypeError('Las opciones de acceso no son válidas.');
  }
  for (const campo of ['consulta', 'db', 'pool']) {
    if (esConsulta(opciones[campo])) return { consulta: opciones[campo], propio: false };
  }
  if (typeof opciones.obtenerPool === 'function') {
    const consulta = opciones.obtenerPool();
    if (esConsulta(consulta)) return { consulta, propio: false };
  }
  throw new TypeError('El acceso Premium necesita un grupo de conexiones válido.');
}

function estadoVigencia(fila, ahoraMs) {
  if (!fila.inicio || !fila.venceEn) {
    return { estado: 'ausente', activa: false };
  }
  const inicio = fila.inicio.getTime();
  const vence = fila.venceEn.getTime();
  const revocado = fila.revocadoEn ? fila.revocadoEn.getTime() : null;
  const fin = revocado !== null && revocado < vence ? revocado : vence;
  if (ahoraMs < inicio) return { estado: 'futura', activa: false };
  if (ahoraMs >= fin) {
    const revocada = revocado !== null && revocado <= vence && revocado <= ahoraMs;
    return { estado: revocada ? 'revocada' : 'vencida', activa: false };
  }
  return { estado: 'vigente', activa: true };
}

function motivoVigencia(estado) {
  return {
    ausente: 'vigencia_ausente',
    futura: 'vigencia_futura',
    vigente: 'vigencia_activa',
    revocada: 'vigencia_revocada',
    vencida: 'vigencia_vencida'
  }[estado];
}

export async function resolverAcceso(casaId, ahora, opciones) {
  const { consulta, propio } = resolverConsulta(opciones);
  try {
    if (typeof casaId !== 'string' || !patronUuid.test(casaId)) {
      throw new PublicError(404, 'Casa no encontrada.');
    }
    const instante = normalizarInstante(ahora, opciones?.reloj ?? opciones?.clock);
    const { rows: [fila] } = await consulta.query(`
      SELECT ca.id::text AS "casaId",
             ca.cuenta_id::text AS "cuentaId",
             cu.estado AS "estadoCuenta",
             an.alias,
             ve.id::text AS "versionId",
             ve.estado AS "versionEstado",
             ve.responsable_id IS NOT NULL AS "responsablePublicado",
             d.inicio,
             d.vence_en AS "venceEn",
             d.revocado_en AS "revocadoEn",
             d.actor_id::text AS "actorId",
             d.motivo,
             d.referencia,
             COALESCE(der.guiado, false) AS guiado,
             COALESCE(der.portada, false) AS portada,
             COALESCE(der.esferico, false) AS esferico
      FROM casas ca
      JOIN cuentas cu ON cu.id = ca.cuenta_id
      JOIN anuncios an ON an.casa_id = ca.id AND an.cuenta_id = ca.cuenta_id
      JOIN versiones_anuncio ve
        ON ve.id = an.version_aprobada_id
       AND ve.casa_id = an.casa_id
       AND ve.cuenta_id = an.cuenta_id
      LEFT JOIN LATERAL (
        SELECT derecho.inicio, derecho.vence_en, derecho.revocado_en,
               derecho.actor_id, derecho.motivo, derecho.referencia
        FROM derechos_premium derecho
        WHERE derecho.casa_id = ca.id
      ) d ON true
      LEFT JOIN LATERAL (
        SELECT bool_or(t.resultado#>>'{salidas,guiado,clave}' IS NOT NULL) AS guiado,
               bool_or(t.resultado#>>'{salidas,portada,clave}' IS NOT NULL) AS portada,
               bool_or(t.resultado#>>'{salidas,esferico,clave}' IS NOT NULL) AS esferico
        FROM medios m
        JOIN trabajos_medios t
          ON t.medio_id = m.id
         AND t.version_id = m.version_id
         AND t.operacion = 'procesar-video'
        JOIN solicitudes_revision s
          ON s.version_id = m.version_id
         AND s.casa_id = m.casa_id
        WHERE m.version_id = ve.id
          AND m.casa_id = ca.id
          AND m.cuenta_id = ca.cuenta_id
          AND m.tipo IN ('video', 'video360')
          AND m.estado = 'cargado'
          AND m.limpiado_en IS NULL
          AND s.condiciones->'videos' @> jsonb_build_array(
                jsonb_build_object('id', m.id, 'estado', 'listo'))
          AND t.estado = 'listo'
      ) der ON true
      WHERE ca.id = $1::uuid
        AND cu.estado = 'activa'
        AND an.disponible = true
        AND an.situacion = 'activa'
        AND ve.estado = 'aprobada'
        AND ve.responsable_id IS NOT NULL
        AND NOT starts_with(current_schema(), 'muestra_')
        AND NOT EXISTS (
          SELECT 1 FROM solicitudes_revision muestra
          WHERE muestra.version_id = ve.id
            AND muestra.condiciones->>'medioMuestra' IS NOT NULL
        )
    `, [casaId]);
    if (!fila) throw new PublicError(404, 'Casa no encontrada.');

    const derivados = {
      guiado: Boolean(fila.guiado),
      portada: Boolean(fila.portada),
      esferico: Boolean(fila.esferico)
    };
    const vigencia = estadoVigencia({
      inicio: fila.inicio ?? null,
      venceEn: fila.venceEn ?? null,
      revocadoEn: fila.revocadoEn ?? null
    }, instante.getTime());
    const premium = vigencia.activa;
    const gratuito = derivados.guiado;
    const interactivo = premium && derivados.esferico;
    return {
      casaId: fila.casaId,
      cuentaId: fila.cuentaId,
      versionId: fila.versionId,
      alias: fila.alias,
      estadoCuenta: fila.estadoCuenta,
      versionEstado: fila.versionEstado,
      derivados,
      vigencia: fila.inicio ? {
        estado: vigencia.estado,
        inicio: fila.inicio.toISOString(),
        venceEn: fila.venceEn.toISOString(),
        revocadoEn: fila.revocadoEn ? fila.revocadoEn.toISOString() : null,
        actorId: fila.actorId,
        motivo: fila.motivo,
        referencia: fila.referencia
      } : null,
      premium,
      acceso: {
        gratuito,
        interactivo
      },
      motivo: motivoVigencia(vigencia.estado),
      motivoInteractivo: interactivo
        ? 'premium_activo'
        : premium ? 'derivado_interactivo_no_aprobado' : motivoVigencia(vigencia.estado),
      consultadoEn: instante.toISOString()
    };
  } finally {
    if (propio) await consulta.close();
  }
}
