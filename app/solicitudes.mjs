import { createHash } from 'node:crypto';
import { availableSlots } from './agenda.mjs';
import { consentText, consentVersion, responsableConsentimientoCasa, zone } from './config.mjs';
import { obtenerCasaPublica } from './propiedades.mjs';
import { PublicError, validateEntry } from './registro.mjs';

const minutos = hora => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3));
const horaLocal = instante => new Date(instante.getTime() - 6 * 3600000).toISOString().slice(0, 16);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function horariosDisponibles(query, casa, visitas, ahora) {
  const { rows: [solicitud] } = await query(
    'SELECT condiciones FROM solicitudes_revision WHERE version_id = $1', [casa.versionId]);
  const semanal = {};
  for (const { dia, desde, hasta } of solicitud?.condiciones.horarios ?? []) {
    const turnos = semanal[dia % 7] ??= [];
    for (let n = minutos(desde); n + visitas.duracionMin <= minutos(hasta); n += visitas.duracionMin) {
      turnos.push(String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'));
    }
  }
  const { rows: ocupados } = await query(`
    SELECT inicio, fin FROM citas WHERE responsable_id = $1 AND estado = 'reservada'
      AND fin > $2 AND inicio < $2::timestamptz + ($3 + 1) * interval '1 day'`,
    [casa.responsableId, ahora, visitas.diasVisibles]);
  const horarios = availableSlots({ ...visitas, semanal }, [], ahora).filter(({ inicio, fin }) => {
    const comienzo = Date.parse(inicio);
    const cierre = Date.parse(fin);
    return !ocupados.some(cita => comienzo < cita.fin.getTime() && cierre > cita.inicio.getTime());
  });
  return { zona: zone, versionId: casa.versionId, duracion: visitas.duracionMin, horarios };
}

export async function horariosCasa(query, casaId, visitas, ahora) {
  const casa = await obtenerCasaPublica({ query }, casaId, { ficha: true });
  return horariosDisponibles(query, casa, visitas, ahora);
}

function comprobante(fila, repetida) {
  return { referencia: fila.referencia, repetida, tipo: fila.tipo,
    estado: fila.estado ?? 'pendiente', horario: fila.inicio ? horaLocal(fila.inicio) : null,
    duracion: fila.inicio ? (fila.fin - fila.inicio) / 60000 : null };
}

async function recibida(query, casaId, solicitud, huella, input) {
  const { rows: [fila] } = await query(`
    SELECT c.id::text AS referencia, c.huella, c.tipo, c.version_id::text, t.estado, t.inicio, t.fin,
      EXISTS (SELECT 1 FROM importaciones_piloto i JOIN versiones_anuncio v ON v.id = c.version_id
              WHERE i.casa_id = c.casa_id AND i.responsable_id = c.responsable_id AND v.numero = 1) AS importada
    FROM consultas c LEFT JOIN citas t ON t.consulta_id = c.id
    WHERE c.casa_id = $1 AND c.solicitud = $2 AND NOT starts_with(current_schema(), 'muestra_')
      AND NOT EXISTS (SELECT 1 FROM solicitudes_revision s WHERE s.version_id = c.version_id
                      AND s.condiciones->>'medioMuestra' IS NOT NULL)`, [casaId, solicitud]);
  if (!fila) return null;
  const recibo = comprobante(fila, true);
  const formatoLegado = fila.importada && input.versionId == null && input.duracion == null;
  if (fila.huella !== huella || (input.versionId != null && input.versionId !== fila.version_id)
    || (fila.tipo === 'visita' && !formatoLegado && (input.versionId !== fila.version_id || input.duracion !== recibo.duracion))) {
    throw new PublicError(409, 'La solicitud cambió. Inicia otra.');
  }
  return recibo;
}

export async function registrarSolicitudCasa(query, casaId, input, visitas, reloj) {
  if (!uuid.test(casaId)) throw new PublicError(404, 'Casa no encontrada.');
  // Los bloqueos coordinan con suspensión, aprobación y baja del anuncio.
  await query('SELECT cu.id FROM cuentas cu JOIN casas c ON c.cuenta_id = cu.id WHERE c.id = $1 FOR SHARE OF cu', [casaId]);
  await query('SELECT casa_id FROM anuncios WHERE casa_id = $1 FOR SHARE', [casaId]);
  const entrada = validateEntry(input);
  const huella = createHash('sha256').update(JSON.stringify(entrada)).digest('hex');
  const anterior = () => recibida(query, casaId, entrada.solicitud, huella, input);
  const previa = await anterior();
  if (previa) return previa;
  const casa = await obtenerCasaPublica({ query }, casaId, { ficha: true });
  let turno;
  if (entrada.tipo === 'visita') {
    await query('SELECT id FROM responsables WHERE id = $1 FOR NO KEY UPDATE', [casa.responsableId]);
    const reservada = await anterior();
    if (reservada) return reservada;
    if (input.versionId !== casa.versionId || input.duracion !== visitas.duracionMin) {
      throw new PublicError(409, 'La ficha o la duración cambió. Consulta los horarios vigentes.');
    }
  }
  const ahora = reloj();
  if (entrada.tipo === 'visita') {
    const { horarios } = await horariosDisponibles(query, casa, visitas, ahora);
    turno = horarios.find(slot => slot.id === entrada.horario);
    if (!turno) throw new PublicError(409, 'Ese horario ya no está disponible. Elige otro.');
  }
  if (input.versionId != null && input.versionId !== casa.versionId) {
    throw new PublicError(409, 'La ficha cambió. Recarga la página para continuar.');
  }
  const { rows: [nueva] } = await query(`
    INSERT INTO consultas (solicitud,casa_id,version_id,responsable_id,huella,tipo,nombre,correo,movil,
      consentimiento,aviso,fuente,medio,campana,contenido,creado_en)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
    ON CONFLICT (casa_id, solicitud) DO NOTHING RETURNING id::text AS referencia, tipo`, [
    entrada.solicitud, casaId, casa.versionId, casa.responsableId, huella, entrada.tipo, entrada.nombre,
    entrada.correo, entrada.movil, consentText({ responsable: responsableConsentimientoCasa }), consentVersion,
    entrada.fuente, entrada.medio, entrada.campana, entrada.contenido, ahora
  ]);
  if (!nueva) {
    const repetida = await anterior();
    if (repetida) return repetida;
    throw new PublicError(409, 'La solicitud cambió. Inicia otra.');
  }
  if (turno) {
    try {
      const { rows: [cita] } = await query(`
        INSERT INTO citas (consulta_id,casa_id,responsable_id,inicio,fin,creado_en)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING estado,inicio,fin`,
      [nueva.referencia, casaId, casa.responsableId, turno.inicio, turno.fin, ahora]);
      return comprobante({ ...nueva, ...cita }, false);
    } catch (error) {
      if (error.code === '23P01') throw new PublicError(409, 'Ese horario ya no está disponible. Elige otro.');
      throw error;
    }
  }
  return comprobante(nueva, false);
}
