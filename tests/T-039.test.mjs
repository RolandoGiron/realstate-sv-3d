import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createPool } from '../app/db.mjs';
import { migrar, leerMigraciones } from '../tools/migrar.mjs';
import { resolverAcceso } from '../app/premium.mjs';

// T-039 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, casas, versiones, videos y referencias son ficticias.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-039.test.mjs.';
const INICIO = '2026-12-23T12:00:00.000Z';
const VENCE = '2026-12-23T13:00:00.000Z';
const ANTES = '2026-12-23T11:59:59.999Z';
const MEDIO = '2026-12-23T12:30:00.000Z';
const DESPUES = '2026-12-23T13:00:00.001Z';
const CASA_INEXISTENTE = '00000000-0000-4000-8000-000000000939';

async function conEsquema(trabajo) {
  const nombre = 't039_' + randomBytes(6).toString('hex');
  const admin = createPool(urlBase);
  const direccion = new URL(urlBase);
  direccion.searchParams.set('options', `-c search_path=${nombre},public`);
  const db = createPool({ connectionString: direccion.href, max: 8 });
  let creado = false;
  try {
    await admin.query(`CREATE SCHEMA "${nombre}"`);
    creado = true;
    await migrar(db);
    return await trabajo({ nombre, admin, db, url: direccion.href });
  } finally {
    await db.close().catch(() => {});
    if (creado) await admin.query(`DROP SCHEMA "${nombre}" CASCADE`).catch(() => {});
    await admin.close().catch(() => {});
  }
}

async function insertarCuenta(db, correo, rol = 'anunciante') {
  const { rows: [fila] } = await db.query(
    'INSERT INTO cuentas (correo, rol) VALUES ($1, $2) RETURNING id::text AS id',
    [correo, rol]
  );
  return fila.id;
}

async function insertarCasaPublicada(db, { cuentaId, adminId, titulo, videos }) {
  const responsableId = (await db.query(
    'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING id::text AS id',
    [cuentaId, 'Responsable ' + titulo]
  )).rows[0].id;
  const casaId = (await db.query(
    'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id::text AS id',
    [cuentaId, titulo]
  )).rows[0].id;
  const { rows: [version] } = await db.query(
    'SELECT id::text AS id, estado FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1',
    [casaId]
  );
  assert.equal(version.estado, 'borrador');
  const medios = [];
  for (const [indice, video] of videos.entries()) {
    const clave = `ensayo/${randomUUID()}/original.mp4`;
    const medioId = (await db.query(`
      INSERT INTO medios
        (casa_id, cuenta_id, version_id, tipo, nombre, bytes, clave, carga_id,
         estado, creado_en, actualizado_en)
      VALUES ($1, $2, $3, $4, $5, 2048, $6, 'ensayo', 'cargado', $7, $7)
      RETURNING id::text AS id
    `, [casaId, cuentaId, version.id, video.tipo, `video-${indice + 1}.mp4`, clave, INICIO])).rows[0].id;
    const salidas = {};
    for (const [nombre, valor] of Object.entries(video.salidas)) {
      salidas[nombre] = { clave: `ensayo/${randomUUID()}/${nombre}`, ...valor };
    }
    await db.query(`
      INSERT INTO trabajos_medios (medio_id, version_id, operacion, estado, resultado)
      VALUES ($1, $2, 'procesar-video', 'listo', $3::jsonb)
    `, [medioId, version.id, JSON.stringify({ salidas })]);
    medios.push({ id: medioId, tipo: video.tipo, salidas });
  }
  await db.query(`
    UPDATE versiones_anuncio
    SET estado = 'aprobada', responsable_id = $2, aprobada_en = $3, actualizado_en = $3
    WHERE id = $1
  `, [version.id, responsableId, INICIO]);
  await db.query(`
    UPDATE anuncios
    SET version_aprobada_id = $2, version_pendiente_id = NULL,
        disponible = true, situacion = 'activa', actualizado_en = $3
    WHERE casa_id = $1
  `, [casaId, version.id, INICIO]);
  const condiciones = {
    videos: medios.map(medio => ({ id: medio.id, estado: 'listo' }))
  };
  await db.query(`
    INSERT INTO solicitudes_revision
      (version_id, casa_id, actor_id, revision, enviada_en, condiciones)
    VALUES ($1, $2, $3, 1, $4, $5::jsonb)
  `, [version.id, casaId, cuentaId, INICIO, JSON.stringify(condiciones)]);
  await db.query(`
    INSERT INTO decisiones_revision (version_id, actor_id, decision, motivo, decidida_en)
    VALUES ($1, $2, 'aprobar', 'Revisión ficticia de ensayo.', $3)
  `, [version.id, adminId, INICIO]);
  return { cuentaId, casaId, versionId: version.id, responsableId, medios };
}

async function insertarVigencia(db, {
  casaId, actorId, inicio = INICIO, venceEn = VENCE, revocadoEn = null,
  motivo = 'Habilitación Premium de ensayo.', referencia = 'op-' + randomUUID()
}) {
  await db.query(`
    INSERT INTO derechos_premium
      (casa_id, inicio, vence_en, revocado_en, actor_id, motivo, referencia, actualizado_en)
    VALUES ($1, $2::timestamptz, $3::timestamptz, $4::timestamptz, $5, $6, $7, $2::timestamptz)
  `, [casaId, inicio, venceEn, revocadoEn, actorId, motivo, referencia]);
  const accion = revocadoEn ? 'revocar' : 'activar';
  await db.query(`
    INSERT INTO historial_premium
      (casa_id, actor_id, accion, inicio, vence_en, revocado_en, motivo, referencia, registrado_en)
    VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::timestamptz, $7, $8, $4::timestamptz)
  `, [casaId, actorId, accion, inicio, venceEn, revocadoEn, motivo, referencia]);
  return referencia;
}

const salidas360 = {
  guiado: { duracion: 5 },
  portada: { ancho: 960, alto: 540 },
  esferico: { ancho: 4096, alto: 2048 }
};
const salidasPlano = {
  guiado: { duracion: 5 },
  portada: { ancho: 960, alto: 540 }
};

async function codigoError(promesa, codigo) {
  await assert.rejects(promesa, error => {
    assert.equal(error.code, codigo, error.message);
    return true;
  });
}

function linea(casa, instante, acceso) {
  return `${casa} ${instante} estado=${acceso.vigencia?.estado ?? 'ausente'} `
    + `premium=${acceso.premium ? 'si' : 'no'} gratuito=${acceso.acceso.gratuito ? 'si' : 'no'} `
    + `interactivo=${acceso.acceso.interactivo ? 'si' : 'no'} motivo=${acceso.motivo}`;
}

test('migración 022 registra derechos por casa, rechaza duplicados e intervalos vacíos y se reaplica sin cambios', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const migraciones = leerMigraciones();
    const migracion = migraciones.find(fila => fila.version === 22);
    assert.equal(migracion.nombre, 'derechos-premium');
    assert.ok(migraciones.length >= 22);

    const anunciante = await insertarCuenta(db, 'anunciante.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.t039@example.test', 'administrador');
    const a = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa A T-039', videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    const b = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa B T-039', videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    const referencia = await insertarVigencia(db, {
      casaId: a.casaId, actorId: admin, referencia: 'activacion-t039-001'
    });
    assert.equal(referencia, 'activacion-t039-001');
    const { rows: [fila] } = await db.query(`
      SELECT casa_id::text AS "casaId", inicio, vence_en AS "venceEn", revocado_en AS "revocadoEn",
             actor_id::text AS "actorId", motivo, referencia
      FROM derechos_premium WHERE casa_id = $1
    `, [a.casaId]);
    assert.equal(fila.casaId, a.casaId);
    assert.equal(fila.inicio.toISOString(), INICIO);
    assert.equal(fila.venceEn.toISOString(), VENCE);
    assert.equal(fila.revocadoEn, null);
    assert.equal(fila.actorId, admin);
    assert.equal(fila.motivo, 'Habilitación Premium de ensayo.');
    assert.equal(fila.referencia, 'activacion-t039-001');

    await codigoError(db.query(`
      INSERT INTO derechos_premium
        (casa_id, inicio, vence_en, actor_id, motivo, referencia, actualizado_en)
      VALUES ($1, $2, $3, $4, 'Intento duplicado de referencia.', 'activacion-t039-001', $2)
    `, [b.casaId, INICIO, VENCE, admin]), '23505');
    await codigoError(db.query(`
      INSERT INTO derechos_premium
        (casa_id, inicio, vence_en, actor_id, motivo, referencia, actualizado_en)
      VALUES ($1, $2, $2, $3, 'Intervalo vacío no permitido.', 'activacion-t039-vacia', $2)
    `, [b.casaId, INICIO, admin]), '23514');
    await codigoError(db.query(`
      INSERT INTO historial_premium
        (casa_id, actor_id, accion, inicio, vence_en, revocado_en, motivo, referencia, registrado_en)
      VALUES ($1, $2, 'revocar', $3, $4, NULL, 'Revocación sin instante.', 'historial-t039-mala', $3)
    `, [b.casaId, admin, INICIO, VENCE]), '23514');
    await codigoError(db.query(`
      INSERT INTO historial_premium
        (casa_id, actor_id, accion, inicio, vence_en, motivo, referencia, registrado_en)
      VALUES ($1, $2, 'activar', $3, $4, 'Referencia de historial duplicada.', 'activacion-t039-001', $3)
    `, [b.casaId, admin, INICIO, VENCE]), '23505');

    const fotosAntes = await Promise.all([
      db.query('SELECT * FROM derechos_premium ORDER BY casa_id'),
      db.query('SELECT * FROM historial_premium ORDER BY id')
    ]);
    const segunda = await migrar(db);
    assert.deepEqual(segunda.aplicadas, []);
    assert.deepEqual(segunda.previas, migraciones.map(fila => fila.version));
    const fotosDespues = await Promise.all([
      db.query('SELECT * FROM derechos_premium ORDER BY casa_id'),
      db.query('SELECT * FROM historial_premium ORDER BY id')
    ]);
    assert.deepEqual(fotosDespues, fotosAntes);
    t.diagnostic(`Migración 022: incluida en ${migraciones.length} versiones, reaplicación sin cambios. Una vigencia y un evento preservados; duplicados y revocación incoherente rechazados.`);
  });
});

test('A y B: activación en A solo habilita A durante [inicio, vence) y B conserva guiado gratuito', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db, url }) => {
    const anunciante = await insertarCuenta(db, 'cuenta.ab.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.ab.t039@example.test', 'administrador');
    const a = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa A Premium T-039',
      videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    const b = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa B Guiada T-039',
      videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    await insertarVigencia(db, { casaId: a.casaId, actorId: admin, referencia: 'solo-casa-a-t039' });

    const instantes = [ANTES, INICIO, MEDIO, VENCE, DESPUES];
    const matriz = [];
    for (const instante of instantes) {
      const accesoA = await resolverAcceso(a.casaId, new Date(instante), { db });
      const accesoB = await resolverAcceso(b.casaId, new Date(instante), { db });
      matriz.push(linea('A', instante, accesoA));
      matriz.push(linea('B', instante, accesoB));
      assert.equal(accesoA.casaId, a.casaId);
      assert.equal(accesoB.casaId, b.casaId);
      assert.equal(accesoA.versionId, a.versionId);
      assert.equal(accesoB.versionId, b.versionId);
      assert.deepEqual(accesoA.derivados, { guiado: true, portada: true, esferico: true });
      assert.deepEqual(accesoB.derivados, { guiado: true, portada: true, esferico: true });
      assert.equal(accesoA.acceso.gratuito, true);
      assert.equal(accesoB.acceso.gratuito, true);
      assert.equal(accesoB.premium, false);
      assert.equal(accesoB.acceso.interactivo, false);
      assert.equal(accesoB.vigencia, null);
      assert.equal(accesoB.motivo, 'vigencia_ausente');
      if (instante === ANTES) {
        assert.equal(accesoA.premium, false);
        assert.equal(accesoA.vigencia.estado, 'futura');
        assert.equal(accesoA.acceso.interactivo, false);
        assert.equal(accesoA.motivo, 'vigencia_futura');
      } else if (instante === INICIO || instante === MEDIO) {
        assert.equal(accesoA.premium, true);
        assert.equal(accesoA.vigencia.estado, 'vigente');
        assert.equal(accesoA.acceso.interactivo, true);
        assert.equal(accesoA.motivo, 'vigencia_activa');
      } else {
        assert.equal(accesoA.premium, false);
        assert.equal(accesoA.vigencia.estado, 'vencida');
        assert.equal(accesoA.acceso.interactivo, false);
        assert.equal(accesoA.motivo, 'vigencia_vencida');
      }
    }
    // La firma de dos argumentos usa DATABASE_URL y el reloj inyectado.
    const anterior = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    try {
      const dosArgumentos = await resolverAcceso(a.casaId, new Date(MEDIO));
      assert.equal(dosArgumentos.casaId, a.casaId);
      assert.equal(dosArgumentos.premium, true);
      assert.equal(dosArgumentos.acceso.interactivo, true);
    } finally {
      if (anterior === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = anterior;
    }
    // El reloj inyectable también acepta una función que devuelve el instante UTC.
    const conReloj = await resolverAcceso(a.casaId, () => new Date(MEDIO), { db });
    assert.equal(conReloj.premium, true);
    assert.equal(conReloj.acceso.interactivo, true);
    assert.equal(conReloj.consultadoEn, MEDIO);
    const conRelojOpciones = await resolverAcceso(a.casaId, undefined, {
      db, reloj: () => new Date(VENCE)
    });
    assert.equal(conRelojOpciones.premium, false);
    assert.equal(conRelojOpciones.acceso.interactivo, false);

    await assert.rejects(resolverAcceso('no-es-uuid', new Date(MEDIO), { db }), error =>
      error.status === 404 && /Casa no encontrada/.test(error.message));
    await assert.rejects(resolverAcceso(CASA_INEXISTENTE, new Date(MEDIO), { db }), error =>
      error.status === 404 && /Casa no encontrada/.test(error.message));
    t.diagnostic('Matriz permisos T-039: ' + matriz.join(' | '));
  });
});

test('cuenta suspendida oculta la casa aunque exista una vigencia activa', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const anunciante = await insertarCuenta(db, 'suspendida.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.susp.t039@example.test', 'administrador');
    const casa = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa suspendida T-039',
      videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    await insertarVigencia(db, { casaId: casa.casaId, actorId: admin, referencia: 'susp-t039' });
    const activa = await resolverAcceso(casa.casaId, new Date(MEDIO), { db });
    assert.equal(activa.acceso.interactivo, true);
    await db.query(
      "UPDATE cuentas SET estado = 'suspendida', suspendida_en = $2::timestamptz WHERE id = $1",
      [anunciante, MEDIO]
    );
    await assert.rejects(resolverAcceso(casa.casaId, new Date(MEDIO), { db }), error => {
      assert.equal(error.status, 404);
      assert.match(error.message, /Casa no encontrada/);
      assert.equal(error.casaId, undefined);
      return true;
    });
    t.diagnostic('Cuenta suspendida: casa oculta con 404; sin datos de casa ni acceso entregados.');
  });
});

test('casa retirada queda oculta aunque tenga vigencia Premium activa', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const anunciante = await insertarCuenta(db, 'retirada.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.ret.t039@example.test', 'administrador');
    const casa = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa retirada T-039',
      videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    await insertarVigencia(db, { casaId: casa.casaId, actorId: admin, referencia: 'ret-t039' });
    assert.equal((await resolverAcceso(casa.casaId, new Date(MEDIO), { db })).acceso.interactivo, true);
    await db.query(
      "UPDATE anuncios SET situacion = 'retirada', disponible = false, actualizado_en = $2::timestamptz WHERE casa_id = $1",
      [casa.casaId, MEDIO]
    );
    await assert.rejects(resolverAcceso(casa.casaId, new Date(MEDIO), { db }), error => {
      assert.equal(error.status, 404);
      assert.match(error.message, /Casa no encontrada/);
      return true;
    });
    t.diagnostic('Casa retirada: visible antes de retirar, oculta con 404 después y sin acceso interactivo.');
  });
});

test('video plano con vigencia activa ofrece solo contenido gratuito elegible', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const anunciante = await insertarCuenta(db, 'plano.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.plano.t039@example.test', 'administrador');
    const casa = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa video plano T-039',
      videos: [{ tipo: 'video', salidas: salidasPlano }]
    });
    await insertarVigencia(db, { casaId: casa.casaId, actorId: admin, referencia: 'plano-t039' });
    const acceso = await resolverAcceso(casa.casaId, new Date(MEDIO), { db });
    assert.equal(acceso.vigencia.estado, 'vigente');
    assert.equal(acceso.premium, true);
    assert.deepEqual(acceso.derivados, { guiado: true, portada: true, esferico: false });
    assert.equal(acceso.acceso.gratuito, true);
    assert.equal(acceso.acceso.interactivo, false);
    assert.equal(acceso.motivoInteractivo, 'derivado_interactivo_no_aprobado');
    await db.query('UPDATE trabajos_medios SET resultado=$2 WHERE medio_id=$1',
      [casa.medios[0].id, { salidas: salidas360 }]);
    const resultadoResidual = await resolverAcceso(casa.casaId, new Date(MEDIO), { db });
    assert.equal(resultadoResidual.acceso.interactivo, false);
    t.diagnostic('Video plano: vigencia vigente, guiado gratuito disponible y acceso interactivo denegado por falta de derivado esférico.');
  });
});

test('la transacción conserva la precisión PostgreSQL y exige aprobación del derivado', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const anunciante = await insertarCuenta(db, 'precision.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.precision.t039@example.test', 'administrador');
    const casa = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa precisión T-039',
      videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    await insertarVigencia(db, {
      casaId: casa.casaId, actorId: admin, referencia: 'precision-t039',
      inicio: '2026-12-23T12:00:00.000500Z', venceEn: '2026-12-23T13:00:00.000500Z'
    });
    const acceso = instante => db.transaction(consulta => resolverAcceso(casa.casaId, instante, consulta));
    await assert.rejects(acceso('2026-12-23T12:00:00'), /zona horaria/);
    assert.equal((await acceso(INICIO)).vigencia.estado, 'futura');
    assert.equal((await acceso('2026-12-23T12:00:00.001Z')).acceso.interactivo, true);
    assert.equal((await acceso(VENCE)).acceso.interactivo, true);
    assert.equal((await acceso('2026-12-23T13:00:00.001Z')).vigencia.estado, 'vencida');
    await assert.rejects(
      db.query("UPDATE derechos_premium SET vence_en='infinity' WHERE casa_id=$1", [casa.casaId]),
      { code: '23514' }
    );
    await db.query('DELETE FROM decisiones_revision WHERE version_id=$1', [casa.versionId]);
    assert.deepEqual((await acceso(MEDIO)).acceso, { gratuito: false, interactivo: false });
    t.diagnostic('Se rechazan fechas sin zona e infinitas. Las fronteras con microsegundos se resuelven en SQL. Una consulta transaccional autoriza solo derivados con decisión aprobatoria.');
  });
});

test('borrador pendiente no sustituye la versión publicada ni habilita derivados privados', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const anunciante = await insertarCuenta(db, 'pendiente.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.pend.t039@example.test', 'administrador');
    const casa = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa publicada plana T-039',
      videos: [{ tipo: 'video', salidas: salidasPlano }]
    });
    await insertarVigencia(db, { casaId: casa.casaId, actorId: admin, referencia: 'pend-t039' });

    const responsable = casa.responsableId;
    const v2 = (await db.query(`
      INSERT INTO versiones_anuncio
        (casa_id, cuenta_id, numero, estado, titulo, descripcion, responsable_id, creado_en, actualizado_en)
      VALUES ($1, $2, 2, 'pendiente', 'Edición pendiente privada', 'No debe publicarse.', $3, $4, $4)
      RETURNING id::text AS id
    `, [casa.casaId, anunciante, responsable, MEDIO])).rows[0].id;
    const medioPendiente = (await db.query(`
      INSERT INTO medios
        (casa_id, cuenta_id, version_id, tipo, nombre, bytes, clave, carga_id,
         estado, creado_en, actualizado_en)
      VALUES ($1, $2, $3, 'video360', 'pendiente.mp4', 4096, $4, 'ensayo', 'cargado', $5, $5)
      RETURNING id::text AS id
    `, [casa.casaId, anunciante, v2, `ensayo/${randomUUID()}/pendiente.mp4`, MEDIO])).rows[0].id;
    const salidasPendientes = Object.fromEntries(
      Object.entries(salidas360).map(([nombre, valor]) => [
        nombre, { clave: `ensayo/${randomUUID()}/${nombre}`, ...valor }
      ])
    );
    await db.query(`
      INSERT INTO trabajos_medios (medio_id, version_id, operacion, estado, resultado)
      VALUES ($1, $2, 'procesar-video', 'listo', $3::jsonb)
    `, [medioPendiente, v2, JSON.stringify({ salidas: salidasPendientes })]);
    await db.query(`
      INSERT INTO solicitudes_revision
        (version_id, casa_id, actor_id, revision, enviada_en, condiciones)
      VALUES ($1, $2, $3, 1, $4, $5::jsonb)
    `, [v2, casa.casaId, anunciante, MEDIO, JSON.stringify({
      videos: [{ id: medioPendiente, estado: 'listo' }]
    })]);
    await db.query(
      'UPDATE anuncios SET version_pendiente_id = $2, actualizado_en = $3::timestamptz WHERE casa_id = $1',
      [casa.casaId, v2, MEDIO]
    );
    await db.query(`
      UPDATE versiones_anuncio SET responsable_id = $2 WHERE id = $1
    `, [v2, responsable]);

    const acceso = await resolverAcceso(casa.casaId, new Date(MEDIO), { db });
    assert.equal(acceso.versionId, casa.versionId);
    assert.notEqual(acceso.versionId, v2);
    assert.deepEqual(acceso.derivados, { guiado: true, portada: true, esferico: false });
    assert.equal(acceso.premium, true);
    assert.equal(acceso.acceso.gratuito, true);
    assert.equal(acceso.acceso.interactivo, false);
    const { rows: [anuncio] } = await db.query(
      'SELECT version_aprobada_id::text AS aprobada, version_pendiente_id::text AS pendiente FROM anuncios WHERE casa_id = $1',
      [casa.casaId]
    );
    assert.equal(anuncio.aprobada, casa.versionId);
    assert.equal(anuncio.pendiente, v2);
    t.diagnostic('Borrador pendiente: versión publicada ' + casa.versionId.slice(0, 8) + ' conserva guiado y sin esférico; versión pendiente ' + v2.slice(0, 8) + ' ignorada.');
  });
});

test('revocación acorta la vigencia con inicio inclusivo y fin exclusivo', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ db }) => {
    const anunciante = await insertarCuenta(db, 'revocada.t039@example.test');
    const admin = await insertarCuenta(db, 'admin.rev.t039@example.test', 'administrador');
    const casa = await insertarCasaPublicada(db, {
      cuentaId: anunciante, adminId: admin, titulo: 'Casa revocada T-039',
      videos: [{ tipo: 'video360', salidas: salidas360 }]
    });
    await insertarVigencia(db, {
      casaId: casa.casaId, actorId: admin, inicio: INICIO, venceEn: VENCE,
      revocadoEn: MEDIO, referencia: 'revocacion-t039'
    });
    const antesRevocar = '2026-12-23T12:29:59.999Z';
    const activa = await resolverAcceso(casa.casaId, new Date(antesRevocar), { db });
    assert.equal(activa.premium, true);
    assert.equal(activa.vigencia.estado, 'vigente');
    assert.equal(activa.acceso.interactivo, true);
    const revocada = await resolverAcceso(casa.casaId, new Date(MEDIO), { db });
    assert.equal(revocada.premium, false);
    assert.equal(revocada.vigencia.estado, 'revocada');
    assert.equal(revocada.vigencia.revocadoEn, MEDIO);
    assert.equal(revocada.acceso.gratuito, true);
    assert.equal(revocada.acceso.interactivo, false);
    assert.equal(revocada.motivo, 'vigencia_revocada');
    t.diagnostic('Revocación: activa a ' + antesRevocar + '; revocada en ' + MEDIO + ' con fin exclusivo y guiado gratuito conservado.');
  });
});
