import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as esperar } from 'node:timers/promises';
import sharp from 'sharp';
import { consentVersion } from '../app/config.mjs';

const destino = process.env.T038_ORIGEN;
const app = 'realstate-sv-3d-ensayo-app-1';
const base = 'realstate-sv-3d-ensayo-postgres-1';

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }).trim();
}

function sqlPreparacion(correo, admin) {
  // El identificador se genera aquí y la base es el servicio privado del proyecto de ensayo.
  assert.match(correo, /^h4-[a-f0-9-]+-(?:A|B|M)@example\.test$/);
  const correoNormalizado = correo.toLowerCase();
  const sql = admin
    ? `UPDATE cuentas SET rol = 'administrador' WHERE correo = '${correoNormalizado}' RETURNING id`
    : `INSERT INTO responsables (cuenta_id, nombre)
       SELECT id, 'Responsable ficticio' FROM cuentas WHERE correo = '${correoNormalizado}' RETURNING id`;
  const id = docker('exec', base, 'sh', '-ec',
    'exec psql -XAtq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"', 'psql', sql);
  assert.match(id, /^[a-f0-9-]{36}$/);
  return id;
}

test('ensayo VPS: HTTPS, registro, medios reanudados, catálogo, aislamiento y primera visita', {
  skip: !destino && 'Define T038_ORIGEN para ejecutar con el despliegue de ensayo del VPS.',
  timeout: 180000
}, async t => {
  const origen = new URL(destino).origin;
  assert.match(origen, /^https:\/\/realstate-ensayo\./);
  assert.equal(docker('exec', app, 'node', '-e',
    "console.log(process.env.SITE_ORIGIN); if (process.env.R2_ENTORNO !== 'ensayo' || process.env.SMTP_URL) process.exit(1)"), origen);
  const id = randomUUID();
  const contrasena = 'Casa-Abierta-Ensayo-' + randomUUID();

  async function api(ruta, { metodo = 'GET', sesion, datos, codigo = 200, cabeceras = {} } = {}) {
    const respuesta = await fetch(origen + ruta, {
      method: metodo, redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: {
        ...cabeceras,
        ...(sesion && { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf }),
        ...(datos && { 'Content-Type': 'application/json', Origin: origen })
      },
      body: datos && JSON.stringify(datos)
    });
    if (codigo !== null) assert.equal(respuesta.status, codigo, metodo + ' ' + ruta);
    return respuesta;
  }

  async function post(ruta, datos, sesion, codigo = 200) {
    return (await api(ruta, { metodo: 'POST', datos, sesion, codigo })).json();
  }

  async function registrar(letra, admin = false) {
    const correo = `h4-${id}-${letra}@example.test`;
    await post('/api/registro', { correo, contrasena }, null, 202);
    await post('/api/verificacion/solicitar', { correo }, null, 202);
    const token = docker('exec', app, 'node', '-e', `
      const fs = require('node:fs/promises');
      const { setTimeout } = require('node:timers/promises');
      const para = process.argv[1].toLowerCase();
      async function buscar() {
        for (let intento = 0; intento < 30; intento++) {
          const texto = await fs.readFile('/app/data/correo-simulado.ndjson', 'utf8').catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return '';
          });
          const mensaje = texto.trim().split('\\n').filter(Boolean)
            .map(linea => JSON.parse(linea)).findLast(fila => fila.para === para);
          const enlace = mensaje?.texto.match(/https:\\/\\/[^\\s]+/g)?.find(url => url.includes('/verificar?'));
          if (enlace) {
            console.log(new URL(enlace).searchParams.get('token'));
            return;
          }
          await setTimeout(200);
        }
        process.exitCode = 1;
      }
      buscar();
    `, correo);
    assert.ok(token.length >= 24, 'Existe un token en el buzón local para la cuenta ficticia');
    await post('/api/verificacion/confirmar', { token });
    const responsable = sqlPreparacion(correo, admin);
    const ingreso = await api('/api/sesiones', { metodo: 'POST', datos: { correo, contrasena } });
    const { csrfToken } = await ingreso.json();
    return { cookie: ingreso.headers.get('set-cookie').split(';')[0], csrf: csrfToken, responsable, correo };
  }

  async function subir(casa, tipo, bytes, contraria) {
    const extension = tipo === 'foto' ? 'jpg' : 'mp4';
    const { medioId, partes } = await post('/api/medios', {
      casaId: casa.casaId, versionId: casa.versionId, tipo, bytes: bytes.length, nombre: 'ensayo.' + extension
    }, casa.sesion, 201);
    const ruta = '/api/medios/' + medioId;
    const put = async (parte, inicio) => {
      const respuesta = await fetch(parte.url, {
        method: 'PUT', body: bytes.subarray(inicio, inicio + parte.bytes), signal: AbortSignal.timeout(25000)
      });
      assert.equal(respuesta.status, 200, 'PUT parte ' + parte.numeroParte);
      await respuesta.text();
    };
    await put(partes[0], 0);
    if (tipo === 'video') {
      assert.equal(partes.length, 2);
      await api(ruta, { sesion: contraria, codigo: 404 });
      await post(ruta + '/finalizar', {}, casa.sesion, 409);
      const renovada = await post(ruta + '/renovar', { partes: [1, 2] }, casa.sesion);
      assert.deepEqual(renovada.partesRecibidas.map(parte => parte.numeroParte), [1]);
      assert.deepEqual(renovada.partes.map(parte => parte.numeroParte), [2]);
      await put(renovada.partes[0], partes[0].bytes);
    }
    await post(ruta + '/finalizar', {}, casa.sesion);
    if (tipo === 'foto') {
      await post(casa.api + '/galeria', { versionId: casa.versionId, medioId }, casa.sesion);
    } else {
      for (let intento = 0; intento < 60; intento++) {
        const medio = await (await api(ruta, { sesion: casa.sesion })).json();
        assert.notEqual(medio.procesamiento, 'fallido', 'El trabajador rechazó el video de ensayo');
        if (medio.procesamiento === 'listo') return;
        await esperar(1000);
      }
      assert.fail('El trabajador no terminó antes del plazo');
    }
  }

  const redireccion = await fetch(origen.replace('https:', 'http:') + '/salud', {
    redirect: 'manual', signal: AbortSignal.timeout(10000)
  });
  assert.ok([301, 302, 307, 308].includes(redireccion.status));
  assert.equal(redireccion.headers.get('location'), origen + '/salud');
  assert.deepEqual(await (await api('/salud')).json(), { estado: 'ok' });
  const demo = await (await api('/')).text();
  assert.match(demo, /Casa de muestra/);
  assert.match(demo, /href="\/catalogo"/);

  const anuncianteA = await registrar('A');
  const anuncianteB = await registrar('B');
  const moderador = await registrar('M', true);
  const casos = [
    { sesion: anuncianteA, titulo: 'Casa de ensayo con video', color: '#276750' },
    { sesion: anuncianteA, titulo: 'Casa de ensayo con terraza', color: '#e88944' },
    { sesion: anuncianteB, titulo: 'Casa de ensayo con jardín', color: '#3252af' }
  ];
  const casas = [];
  let terminado = false;
  t.after(async () => {
    if (terminado) return;
    for (const casa of casas.filter(casa => casa.ficha)) {
      await post(casa.api + '/disponibilidad', {
        accion: 'retirar', motivo: 'Limpieza de una prueba de ensayo incompleta.'
      }, casa.sesion).catch(() => {});
    }
  });
  for (const [indice, caso] of casos.entries()) {
    const operacion = indice === 1 ? 'alquiler' : 'venta';
    const importe = (indice === 1 ? 20000 : 95000) + parseInt(id.slice(0, 4), 16);
    const alta = await post('/api/casas', {
      titulo: caso.titulo, descripcion: 'Propiedad ficticia con sala y patio para validar el portal.',
      operacion, importe: importe.toFixed(2), departamento: 'La Libertad', municipio: 'La Libertad Sur',
      zona: 'Santa Tecla', dormitorios: '3', banos: '2'
    }, caso.sesion, 201);
    const casa = { ...caso, ...alta, operacion, importe, api: '/api/casas/' + alta.casaId };
    casas.push(casa);
    await api(casa.api, { codigo: 404 });
    await api(casa.api + '/borrador', { sesion: indice < 2 ? anuncianteB : anuncianteA, codigo: 404 });
    const jpeg = await sharp({ create: { width: 640, height: 420, channels: 3, background: caso.color } }).jpeg().toBuffer();
    await subir(casa, 'foto', jpeg);
    if (indice === 0) {
      const video = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
        'testsrc2=size=320x180:rate=24', '-t', '6', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p',
        '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'], { timeout: 20000 });
      const relleno = Buffer.alloc(8 * 1024 * 1024);
      relleno.writeUInt32BE(relleno.length);
      relleno.write('free', 4);
      await subir(casa, 'video', Buffer.concat([video, relleno]), anuncianteB);
    }
    await post(casa.api + '/enviar', {
      versionId: casa.versionId, revision: casa.revision, responsableId: caso.sesion.responsable,
      contacto: caso.sesion.correo, horarios: [{ dia: 1, desde: '09:00', hasta: '12:00' }],
      autorizaciones: { anunciar: true, distribuirMedios: true, recibirContactos: true }
    }, caso.sesion, 201);
    await api(casa.api, { codigo: 404 });
    await post('/api/admin/revisiones/' + casa.versionId + '/decision', {
      revision: casa.revision, decision: 'aprobar', motivo: 'Aprobación con datos ficticios.',
      comprobaciones: { responsable: true, derechos: true, privacidad: true, ubicacion: true, medios: true }
    }, moderador);
    const publica = await (await api(casa.api)).json();
    casa.ficha = '/casas/' + publica.alias;
    const html = await (await api(casa.ficha)).text();
    assert.ok(html.includes(casa.titulo));
    assert.ok(!html.includes(caso.sesion.correo));
    const compartir = await api(casa.ficha + '/compartir.jpg');
    assert.equal(compartir.headers.get('content-type'), 'image/jpeg');
    assert.ok((await compartir.arrayBuffer()).byteLength > 0);
  }

  const [a, b, c] = casas;
  const filtros = `?operacion=alquiler&precioMin=${b.importe}&precioMax=${b.importe}&municipio=La+Libertad+Sur`;
  const catalogo = await (await api('/catalogo' + filtros)).text();
  assert.match(catalogo, /action="\/catalogo"/);
  assert.ok(catalogo.includes(b.ficha));
  assert.ok(!catalogo.includes(a.ficha) && !catalogo.includes(c.ficha));
  const recorrido = await (await api(a.api + '/recorrido')).json();
  assert.equal(recorrido.interactivo, null);
  const parcial = await api(recorrido.guiado.url, { cabeceras: { Range: 'bytes=0-127' }, codigo: 206 });
  assert.equal((await parcial.arrayBuffer()).byteLength, 128);
  await api(recorrido.guiado.url.replace(/guiado$/, 'original'), { codigo: 404 });

  const { horarios, duracion } = await (await api(a.api + '/horarios')).json();
  const [turno] = horarios;
  assert.ok(turno?.id.endsWith('T09:00'));
  const solicitud = {
    solicitud: randomUUID(), tipo: 'visita', horario: turno.id, nombre: 'Visitante ficticio',
    duracion, correo: 'visita-h4@example.test', movil: '+50370000000', autorizo: true, aviso: consentVersion
  };
  const enviar = (casa, datos) => api(casa.api + '/solicitudes', {
    metodo: 'POST', datos: { ...datos, versionId: casa.versionId }, codigo: null
  });
  const contacto = await enviar(a, { ...solicitud, tipo: 'contacto', solicitud: randomUUID() });
  assert.equal(contacto.status, 201);
  const { referencia: contactoId } = await contacto.json();
  await api(a.api + '/solicitudes/' + contactoId, {
    metodo: 'PATCH', datos: { estado: 'contactada' }, sesion: anuncianteA
  });
  const contactadas = await (await api(a.api + '/solicitudes?estado=contactada', { sesion: anuncianteA })).json();
  assert.deepEqual(contactadas.solicitudes.map(fila => fila.referencia), [contactoId]);
  const competencia = await Promise.all([enviar(a, solicitud), enviar(b, solicitud)]);
  assert.deepEqual(competencia.map(respuesta => respuesta.status).sort(), [201, 409]);
  const ganadora = competencia[0].status === 201 ? a : b;
  const recibo = await competencia.find(respuesta => respuesta.status === 201).json();
  assert.equal((await enviar(c, solicitud)).status, 201);
  const reintento = await enviar(ganadora, solicitud);
  assert.equal(reintento.status, 200);
  assert.equal((await reintento.json()).referencia, recibo.referencia);
  await api(ganadora.api + '/solicitudes', { sesion: anuncianteB, codigo: 404 });
  await api(ganadora.api + '/solicitudes/' + recibo.referencia, {
    metodo: 'PATCH', datos: { estado: 'cancelada' }, sesion: anuncianteB, codigo: 404
  });

  if (ganadora !== b) {
    const { horarios: restantes } = await (await api(b.api + '/horarios')).json();
    assert.equal((await enviar(b, { ...solicitud, solicitud: randomUUID(), horario: restantes[0].id })).status, 201);
  }
  await post(b.api + '/disponibilidad', { accion: 'retirar', motivo: 'Ensayo de baja del hito 4.' }, b.sesion);
  await api(b.ficha, { codigo: 404 });
  await api(b.ficha + '/compartir.jpg', { codigo: 404 });
  await api(b.api + '/horarios', { codigo: 404 });
  const historial = await (await api(b.api + '/solicitudes', { sesion: anuncianteA })).json();
  assert.deepEqual(historial.avisos.map(aviso => aviso.pendientes), [1]);
  await api(a.ficha);
  await api(c.ficha);
  terminado = true;
  t.diagnostic('HTTPS y redirección, 3 cuentas verificadas en buzón local, 3 casas aprobadas, 2 partes R2 reanudadas, trabajador listo, rango 206, contacto 201, competencia 201/409 y otro responsable 201. Cruces y baja 404.');
  t.diagnostic('Fichas de ensayo con video y fotos: ' + a.ficha + ' y ' + c.ficha);
});
