import { PublicError } from './registro.mjs';
import { LIMITES_VIDEO } from './video.mjs';

const MIB = 1024 * 1024;
function limite(env, nombre, defecto, maximo) {
  if (!env[nombre]) return defecto;
  const n = Number(env[nombre]);
  if (!/^[1-9]\d*$/.test(env[nombre]) || !Number.isSafeInteger(n) || n > maximo) {
    throw new Error(nombre + ' debe ser un entero positivo dentro del límite técnico.');
  }
  return n;
}

export function limitesMedios(env = process.env) {
  const global = limite(env, 'MEDIOS_MAX_MIB_TOTAL', 6000, 9000);
  return {
    totalBytes: global * MIB,
    cuentaBytes: Math.min(limite(env, 'MEDIOS_MAX_MIB_CUENTA', 1200, 9000), global) * MIB,
    simultaneas: limite(env, 'MEDIOS_CARGAS_SIMULTANEAS', 3, 12),
    fotoBytes: 12 * MIB, videoBytes: LIMITES_VIDEO.bytes, videoSegundos: LIMITES_VIDEO.duracion
  };
}

export const presupuestoDerivados = tipo => (tipo === 'foto' ? 6 : 410) * MIB;

export async function reservarMedio(q, cuentaId, bytes, limites = limitesMedios(), { concurrente = true } = {}) {
  await q('SELECT id FROM control_consumo_medios FOR UPDATE');
  const { rows: [uso] } = await q(
    "SELECT coalesce(sum(reserva_bytes+bytes_guardados+bytes_derivados),0)::text AS total, coalesce(sum(reserva_bytes+bytes_guardados+bytes_derivados) FILTER (WHERE cuenta_id = $1),0)::text AS cuenta, count(*) FILTER (WHERE cuenta_id = $1 AND estado = 'subiendo')::int AS activas FROM medios",
    [cuentaId]
  );
  if (concurrente && uso.activas >= limites.simultaneas) throw new PublicError(409, 'Termina o cancela una carga antes de iniciar otra.');
  if (Number(uso.total) + bytes > limites.totalBytes || Number(uso.cuenta) + bytes > limites.cuentaBytes) {
    throw new PublicError(422, 'No hay espacio disponible dentro del límite de almacenamiento.');
  }
}

export async function metricasMedios(db) {
  const [medios, trabajos] = await Promise.all([
    db.query('SELECT coalesce(sum(reserva_bytes),0)::text AS reservados, coalesce(sum(bytes_guardados),0)::text AS originales, coalesce(sum(bytes_derivados),0)::text AS derivados FROM medios'),
    db.query("SELECT estado, count(*)::int AS total, greatest(0,extract(epoch FROM now()-min(creado_en)))::int AS antiguedad FROM trabajos_medios GROUP BY estado ORDER BY estado")
  ]);
  return { ...medios.rows[0], trabajos: trabajos.rows };
}

export async function candidatosLimpieza(db, antes) {
  const { rows } = await db.query(
    "SELECT m.id::text AS id, m.casa_id::text AS casa, m.reserva_bytes, m.bytes_guardados, m.bytes_derivados " +
    "FROM medios m JOIN versiones_anuncio v ON v.id=m.version_id " +
    "LEFT JOIN trabajos_medios j ON j.medio_id=m.id " +
    "WHERE m.limpiado_en IS NULL AND m.actualizado_en < $1 AND m.estado IN ('subiendo','cancelado') " +
    "AND v.estado = 'borrador' AND (j.id IS NULL OR j.estado IN ('fallido','requiere_revision','listo')) " +
    "AND NOT EXISTS (SELECT 1 FROM galeria_fotos g WHERE g.medio_id=m.id) " +
    "AND NOT EXISTS (SELECT 1 FROM solicitudes_revision s WHERE s.casa_id=m.casa_id AND coalesce(s.condiciones->'videos','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id',m.id::text))) " +
    "ORDER BY m.actualizado_en,m.id LIMIT 100",
    [antes]
  );
  return rows;
}

export async function limpiarMedios(pool, almacen, { ahora = new Date(), aplicar = false } = {}) {
  const antes = new Date(ahora.getTime() - 24 * 60 * 60 * 1000);
  const candidatos = await candidatosLimpieza(pool, antes);
  const resumen = { candidatos: candidatos.length, eliminados: 0, bytesRecuperados: 0, fallos: 0 };
  if (!aplicar) return resumen;
  for (const entrada of candidatos) {
    try {
      const bytesRecuperados = await pool.transaction(async q => {
        await q('SELECT id FROM casas WHERE id=$1 FOR UPDATE', [entrada.casa]);
        const { rows: [medio] } = await q('SELECT m.*, v.estado AS version_estado FROM medios m JOIN versiones_anuncio v ON v.id=m.version_id WHERE m.id=$1 FOR UPDATE OF m', [entrada.id]);
        if (!medio || medio.limpiado_en || new Date(medio.actualizado_en) >= antes ||
            !['subiendo','cancelado'].includes(medio.estado) || medio.version_estado !== 'borrador') return null;
        const { rows: [referencias] } = await q(
          "SELECT EXISTS(SELECT 1 FROM galeria_fotos WHERE medio_id=$1) OR EXISTS(SELECT 1 FROM solicitudes_revision s WHERE s.casa_id=$2 AND coalesce(s.condiciones->'videos','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id',$1::text))) AS usada",
          [medio.id, medio.casa_id]
        );
        if (referencias.usada) return null;
        const { rows: [trabajo] } = await q('SELECT estado, resultado FROM trabajos_medios WHERE medio_id=$1 FOR UPDATE', [medio.id]);
        if (['pendiente','ejecutando'].includes(trabajo?.estado)) return null;
        const { rows: [foto] } = await q('SELECT variantes FROM fotos_procesadas WHERE medio_id=$1', [medio.id]);
        if (medio.estado === 'subiendo') {
          await almacen.abortarCargaPorPartes({ clave: medio.clave, uploadId: medio.carga_id });
        }
        await almacen.eliminar({ clave: medio.clave });
        for (const variante of Object.values({ ...foto?.variantes, ...trabajo?.resultado?.salidas })) {
          await almacen.eliminar({ tipo: 'derivados', clave: variante.clave });
        }
        if (foto) await q('DELETE FROM fotos_procesadas WHERE medio_id=$1', [medio.id]);
        if (trabajo) await q("UPDATE trabajos_medios SET resultado=NULL, estado='fallido', error='LIMPIADO' WHERE medio_id=$1", [medio.id]);
        await q("UPDATE medios SET estado='cancelado', reserva_bytes=0, bytes_guardados=0, bytes_derivados=0, limpiado_en=$2, actualizado_en=$2 WHERE id=$1", [medio.id, ahora]);
        return Number(medio.bytes_guardados) + Number(medio.bytes_derivados);
      });
      if (bytesRecuperados !== null) {
        resumen.eliminados++;
        resumen.bytesRecuperados += bytesRecuperados;
      }
    } catch { resumen.fallos++; }
  }
  return resumen;
}
