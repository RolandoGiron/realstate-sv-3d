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
  if (!(valor instanceof Date) && typeof valor !== 'number'
    && !(typeof valor === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(valor))) {
    throw new TypeError('El instante de consulta debe indicar explícitamente la zona horaria.');
  }
  const instante = new Date(valor);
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
    const consultar = typeof consulta === 'function' ? consulta : consulta.query.bind(consulta);
    const { rows: [fila] } = await consultar(`
      SELECT ca.id::text AS "casaId",
             ca.cuenta_id::text AS "cuentaId",
             cu.estado AS "estadoCuenta",
             an.alias,
             ve.id::text AS "versionId",
             ve.estado AS "versionEstado",
             d.inicio,
             d.vence_en AS "venceEn",
             d.revocado_en AS "revocadoEn",
             d.actor_id::text AS "actorId",
             d.motivo,
             d.referencia,
             CASE
               WHEN d.inicio IS NULL THEN 'ausente'
               WHEN d.revocado_en <= d.vence_en AND d.revocado_en <= $2::timestamptz THEN 'revocada'
               WHEN $2::timestamptz < d.inicio THEN 'futura'
               WHEN $2::timestamptz >= d.vence_en THEN 'vencida'
               ELSE 'vigente'
             END AS "estadoVigencia",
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
      LEFT JOIN derechos_premium d ON d.casa_id = ca.id
      LEFT JOIN LATERAL (
        SELECT bool_or(t.resultado#>>'{salidas,guiado,clave}' IS NOT NULL) AS guiado,
               bool_or(t.resultado#>>'{salidas,portada,clave}' IS NOT NULL) AS portada,
               bool_or(m.tipo = 'video360' AND NULLIF(t.resultado#>>'{salidas,esferico,clave}', '') IS NOT NULL) AS esferico
        FROM medios m
        JOIN trabajos_medios t
          ON t.medio_id = m.id
         AND t.version_id = m.version_id
         AND t.operacion = 'procesar-video'
        JOIN solicitudes_revision s
          ON s.version_id = m.version_id
         AND s.casa_id = m.casa_id
        JOIN decisiones_revision decision
          ON decision.version_id = m.version_id
         AND decision.decision = 'aprobar'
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
    `, [casaId, instante]);
    if (!fila) throw new PublicError(404, 'Casa no encontrada.');

    const derivados = {
      guiado: Boolean(fila.guiado),
      portada: Boolean(fila.portada),
      esferico: Boolean(fila.esferico)
    };
    const estado = fila.estadoVigencia;
    const premium = estado === 'vigente';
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
        estado,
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
      motivo: motivoVigencia(estado),
      motivoInteractivo: interactivo
        ? 'premium_activo'
        : premium ? 'derivado_interactivo_no_aprobado' : motivoVigencia(estado),
      consultadoEn: instante.toISOString()
    };
  } finally {
    if (propio) await consulta.close();
  }
}

function fechaOperacion(texto) {
  if (typeof texto !== 'string') throw new PublicError(422, 'Indica una fecha con zona horaria.');
  try {
    return normalizarInstante(texto).toISOString();
  } catch {
    throw new PublicError(422, 'Indica una fecha válida con zona horaria.');
  }
}

function datosOperacion(actor, casaId, input) {
  const accion = input?.accion;
  const motivo = typeof input?.motivo === 'string' ? input.motivo.trim() : '';
  const referencia = typeof input?.referencia === 'string' ? input.referencia.trim() : '';
  const versionId = typeof input?.versionId === 'string' ? input.versionId.toLowerCase() : '';
  if (actor?.rol !== 'administrador') throw new PublicError(403, 'Se requiere acceso administrativo.');
  if (!patronUuid.test(casaId)) throw new PublicError(404, 'Casa no encontrada.');
  if (!['activar', 'renovar', 'revocar'].includes(accion) || motivo.length < 5 || motivo.length > 500
    || !/^[A-Za-z0-9_.:-]{1,200}$/.test(referencia)) {
    throw new PublicError(422, 'Indica una acción, referencia y motivo válidos.');
  }
  if (accion !== 'revocar' && !patronUuid.test(versionId)) {
    throw new PublicError(422, 'Indica la versión aprobada de la casa.');
  }
  if ((accion !== 'activar' && input.inicio != null)
    || (accion === 'revocar' && (input.venceEn != null || input.versionId != null))) {
    throw new PublicError(422, 'Las fechas o la versión no corresponden a esta acción.');
  }
  return {
    casaId: casaId.toLowerCase(), actorId: actor.cuentaId, accion, motivo, referencia,
    versionId: versionId || null,
    inicio: accion === 'activar' ? fechaOperacion(input.inicio) : null,
    venceEn: accion === 'revocar' ? null : fechaOperacion(input.venceEn)
  };
}

const camposOperacion = `casa_id::text AS "casaId", actor_id::text AS "actorId", accion,
  inicio, vence_en AS "venceEn", revocado_en AS "revocadoEn", motivo, referencia,
  registrado_en AS "registradoEn", peticion`;

async function operacionPrevia(consulta, datos) {
  const { rows: [previa] } = await consulta(
    `SELECT ${camposOperacion}, peticion = $2::jsonb AS coincide
     FROM historial_premium WHERE referencia=$1`, [datos.referencia, datos]);
  if (!previa) return null;
  if (!previa.coincide) throw new PublicError(409, 'La referencia corresponde a otra operación.');
  return reciboOperacion(previa, true);
}

function reciboOperacion(fila, repetida) {
  const { peticion, coincide, ...recibo } = fila;
  return { ...recibo, versionId: peticion?.versionId ?? null, repetida };
}

export async function aplicarCambioPremium(consulta, { actor, casaId, input, reloj = () => new Date() }) {
  const datos = datosOperacion(actor, casaId, input);
  const repetida = await operacionPrevia(consulta, datos);
  if (repetida) return repetida;

  // Conserva el orden de bloqueo cuenta → casa → anuncio que usan las bajas.
  await consulta(`SELECT cu.id FROM cuentas cu JOIN casas ca ON ca.cuenta_id=cu.id
    WHERE ca.id=$1 FOR SHARE OF cu`, [datos.casaId]);
  const { rows: [anuncio] } = await consulta(`
    SELECT ca.id FROM casas ca JOIN anuncios a ON a.casa_id=ca.id
    WHERE ca.id=$1 FOR UPDATE OF ca, a`, [datos.casaId]);
  if (!anuncio) throw new PublicError(404, 'Casa no encontrada.');
  const confirmada = await operacionPrevia(consulta, datos);
  if (confirmada) return confirmada;

  const ahora = normalizarInstante(reloj());
  const { rows: [actual] } = await consulta(`
    SELECT inicio::text, vence_en::text AS "venceEn",
           vence_en > $2 AND revocado_en IS NULL AS pendiente,
           vence_en < $3::timestamptz AS ampliada
    FROM derechos_premium WHERE casa_id=$1`, [datos.casaId, ahora, datos.venceEn]);
  const { accion } = datos;
  if (accion !== 'revocar') {
    const acceso = await resolverAcceso(datos.casaId, ahora, consulta);
    if (acceso.versionId !== datos.versionId) throw new PublicError(409, 'La versión publicada cambió.');
    if (!acceso.derivados.esferico) throw new PublicError(422, 'La casa requiere un video 360° aprobado y compatible.');
  }

  const inicio = accion === 'activar' ? datos.inicio : actual?.inicio;
  const vence = accion === 'revocar' ? actual?.venceEn : datos.venceEn;
  const revocado = accion === 'revocar' ? ahora : null;
  if (accion === 'activar') {
    if (actual?.pendiente) throw new PublicError(409, 'La casa ya tiene una vigencia activa o programada.');
    if (new Date(vence) <= new Date(inicio) || new Date(vence) <= ahora) {
      throw new PublicError(422, 'El vencimiento debe ser posterior al inicio y al momento actual.');
    }
  } else {
    if (!actual?.pendiente) throw new PublicError(409, 'La casa carece de una vigencia activa o programada.');
    if (accion === 'renovar' && !actual.ampliada) {
      throw new PublicError(409, 'La renovación debe ampliar el vencimiento.');
    }
  }

  const { rows: [operacion] } = await consulta(`
    INSERT INTO historial_premium(casa_id,actor_id,accion,inicio,vence_en,revocado_en,motivo,referencia,registrado_en,peticion)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (referencia) DO NOTHING
    RETURNING ${camposOperacion}
  `, [datos.casaId, datos.actorId, accion, inicio, vence, revocado, datos.motivo, datos.referencia, ahora, datos]);
  if (!operacion) return operacionPrevia(consulta, datos);

  await consulta(`
    INSERT INTO derechos_premium(casa_id,inicio,vence_en,revocado_en,actor_id,motivo,referencia,actualizado_en)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (casa_id) DO UPDATE SET inicio=EXCLUDED.inicio, vence_en=EXCLUDED.vence_en,
      revocado_en=EXCLUDED.revocado_en, actor_id=EXCLUDED.actor_id, motivo=EXCLUDED.motivo,
      referencia=EXCLUDED.referencia, actualizado_en=EXCLUDED.actualizado_en
  `, [datos.casaId, inicio, vence, revocado, datos.actorId, datos.motivo, datos.referencia, ahora]);
  return reciboOperacion(operacion, false);
}
