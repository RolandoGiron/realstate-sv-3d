import { randomUUID } from 'node:crypto';

export async function encolarVideo(q, medio, ahora) {
  if (!['video', 'video360'].includes(medio.tipo)) return;
  await q(
    "INSERT INTO trabajos_medios (medio_id,version_id,operacion,disponible_en,creado_en) VALUES ($1,$2,'procesar-video',$3,$3) ON CONFLICT DO NOTHING",
    [medio.id, medio.version_id, ahora]
  );
}

// El identificador de turno cambia al recuperar un trabajo vencido. El nombre del
// proceso solo sirve para operación; el turno impide que uno anterior guarde resultados.
export async function reclamarVideo(pool, propietario, ahora, plazoSeg = 60) {
  return pool.transaction(async q => {
    await q(
      "UPDATE trabajos_medios SET estado = 'fallido', propietario = NULL, turno = NULL, vence_en = NULL, error = 'INTENTOS_AGOTADOS' WHERE estado = 'ejecutando' AND vence_en <= $1 AND intentos >= 3",
      [ahora]
    );
    const { rows: [trabajo] } = await q(
      "WITH siguiente AS (SELECT id FROM trabajos_medios WHERE intentos < 3 AND ((estado = 'pendiente' AND disponible_en <= $1) OR (estado = 'ejecutando' AND vence_en <= $1)) ORDER BY creado_en,id FOR UPDATE SKIP LOCKED LIMIT 1) " +
      "UPDATE trabajos_medios j SET estado = 'ejecutando', propietario = $2, turno = $3, vence_en = $4, intentos = intentos + 1 FROM siguiente WHERE j.id = siguiente.id RETURNING j.*",
      [ahora, propietario, randomUUID(), new Date(ahora.getTime() + plazoSeg * 1000)]
    );
    return trabajo ?? null;
  });
}

export async function renovarVideo(pool, trabajo, ahora, plazoSeg = 60) {
  const { rowCount } = await pool.query(
    "UPDATE trabajos_medios SET vence_en = $4 WHERE id = $1 AND turno = $2 AND vence_en > $3 AND estado = 'ejecutando'",
    [trabajo.id, trabajo.turno, ahora, new Date(ahora.getTime() + plazoSeg * 1000)]
  );
  return rowCount === 1;
}

export async function cerrarVideo(pool, trabajo, medio, resultado, ahora) {
  return pool.transaction(async q => {
    // Mantiene el orden medio → trabajo que usa la corrección de tipo.
    const { rows: [vigente] } = await q("SELECT tipo, estado FROM medios WHERE id = $1 FOR UPDATE", [medio.id]);
    if (vigente?.tipo !== medio.tipo || vigente.estado !== 'cargado') return false;
    const { rowCount } = await q(
      "UPDATE trabajos_medios SET estado = $4, resultado = $5::jsonb, error = $6, propietario = NULL, turno = NULL, vence_en = NULL WHERE id = $1 AND turno = $2 AND vence_en > $3 AND estado = 'ejecutando'",
      [trabajo.id, trabajo.turno, ahora, resultado.estado, JSON.stringify(resultado), resultado.codigo ?? null]
    );
    if (rowCount !== 1) return false;
    const bytesDerivados = Object.values(resultado.salidas ?? {}).reduce((total, salida) => total + (salida.bytes ?? 0), 0);
    await q('UPDATE medios SET diagnostico_video = $2::jsonb, actualizado_en = $3, reserva_bytes = 0, bytes_derivados = $4 WHERE id = $1',
      [medio.id, JSON.stringify(resultado.diagnostico), ahora, bytesDerivados]);
    return true;
  });
}

export async function reintentarVideo(pool, trabajo, ahora) {
  await pool.query(
    "UPDATE trabajos_medios SET estado = CASE WHEN intentos >= 3 THEN 'fallido' ELSE 'pendiente' END, propietario = NULL, turno = NULL, vence_en = NULL, disponible_en = $4, error = 'PROCESAMIENTO' WHERE id = $1 AND turno = $2 AND vence_en > $3 AND estado = 'ejecutando'",
    [trabajo.id, trabajo.turno, ahora, new Date(ahora.getTime() + 5000 * trabajo.intentos)]
  );
}
