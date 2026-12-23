import { autorizarCasa } from './permisos.mjs';
import { PublicError } from './registro.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const estadosSolicitudes = ['pendiente','contactada','reservada','asistida','cancelada'];
const estadoSql = "CASE WHEN c.tipo='visita' THEN t.estado ELSE c.estado_contacto END";

export async function bandejaCasa(query, usuario, casaId, estado) {
  if (estado && !estadosSolicitudes.includes(estado)) throw new PublicError(400, 'Elige un estado válido.');
  const recurso = await autorizarCasa(usuario, casaId, 'leer', { consulta: query });
  const consultas = recurso.permisos.includes('recibir-consultas');
  const citas = recurso.permisos.includes('gestionar-citas');
  if (!consultas && !citas) throw new PublicError(403, 'No tienes permisos para gestionar interesados.');
  const { rows: solicitudes } = await query(`
    SELECT c.id::text AS referencia, c.tipo, c.nombre, c.correo, c.movil,
      ${estadoSql} AS estado, c.creado_en AS "creadoEn", t.inicio, t.fin
    FROM consultas c LEFT JOIN citas t ON t.consulta_id = c.id
    WHERE c.casa_id=$1 AND (($2 AND c.tipo='contacto') OR ($3 AND c.tipo='visita'))
      AND ($4::text IS NULL OR ${estadoSql}=$4)
    ORDER BY c.creado_en DESC,c.id DESC`,
    [casaId, consultas, citas, estado || null]);
  const avisos = citas ? (await query(
    'SELECT creada_en AS fecha, citas_pendientes AS pendientes FROM avisos_retiro WHERE casa_id=$1', [casaId])).rows : [];
  return { solicitudes, avisos };
}

export async function cambiarSolicitud(query, usuario, casaId, referencia, estado, ahora) {
  if (!uuid.test(referencia)) throw new PublicError(404, 'Solicitud no encontrada.');
  await autorizarCasa(usuario, casaId, 'leer', { consulta: query, bloquear: 'actualizar' });
  const { rows: [fila] } = await query(`
    SELECT c.tipo, ${estadoSql} AS estado, t.fin FROM consultas c
      LEFT JOIN citas t ON t.consulta_id=c.id WHERE c.id=$1 AND c.casa_id=$2 FOR UPDATE OF c`,
    [referencia, casaId]);
  if (!fila) throw new PublicError(404, 'Solicitud no encontrada.');
  await autorizarCasa(usuario, casaId, fila.tipo === 'contacto' ? 'consultas' : 'citas', { consulta: query });
  const destinos = fila.tipo === 'contacto' ? ['contactada'] : ['asistida', 'cancelada'];
  if (!destinos.includes(estado)) throw new PublicError(422, 'El estado no corresponde a esta solicitud.');
  if (fila.estado === estado) return { referencia, estado, repetida: true };
  const inicial = fila.tipo === 'contacto' ? 'pendiente' : 'reservada';
  if (estado === 'asistida' && fila.fin > ahora) throw new PublicError(409, 'Marca la asistencia al terminar la visita.');
  if (fila.estado !== inicial) throw new PublicError(409, 'La solicitud ya cambió de estado.');
  if (fila.tipo === 'contacto') {
    await query("UPDATE consultas SET estado_contacto='contactada' WHERE id=$1", [referencia]);
  } else {
    await query('UPDATE citas SET estado=$2,cancelada_en=$3 WHERE consulta_id=$1',
      [referencia, estado, estado === 'cancelada' ? ahora : null]);
  }
  return { referencia, estado, repetida: false };
}

export async function avisarRetiro(query, casaId, ahora) {
  await query(`
    INSERT INTO avisos_retiro(casa_id,creada_en,citas_pendientes)
    SELECT $1,$2,count(*)::int FROM citas WHERE casa_id=$1 AND estado='reservada' AND fin>$2
    HAVING count(*)>0
    ON CONFLICT (casa_id) DO NOTHING`, [casaId, ahora]);
}
