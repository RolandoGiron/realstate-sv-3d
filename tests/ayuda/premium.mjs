export async function insertarVideoPortal(pool, casa, tipo = 'video360') {
  const { rows: [medio] } = await pool.query(`
    INSERT INTO medios(casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,estado,creado_en,actualizado_en)
    VALUES ($1,$2,$3,$4,'ensayo.mp4',2000,$5,'ensayo','cargado',now(),now()) RETURNING id
  `, [casa.casaId, casa.cuentaId, casa.versionId, tipo, 'ensayo/original-' + casa.versionId]);
  const prefijo = 'ensayo/' + medio.id;
  const salidas = { guiado: { clave: prefijo + '/guiado.mp4', duracion: 6 },
    portada: { clave: prefijo + '/portada.jpg' } };
  if (tipo === 'video360') salidas.esferico = { clave: prefijo + '/esferico.mp4', duracion: 6 };
  await pool.query(`
    INSERT INTO trabajos_medios(medio_id,version_id,operacion,estado,resultado)
    VALUES ($1,$2,'procesar-video','listo',$3)
  `, [medio.id, casa.versionId, { salidas }]);
  return medio.id;
}

export function cabecerasSesion(sesion) {
  return { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf };
}
