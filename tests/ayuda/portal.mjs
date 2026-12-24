import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

import { peticion, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } from './borradores.mjs';
import { createApp } from '../../server.mjs';
export function conPortal(trabajo, { prepararVideo, leerMedio, esperaMedioMs, resumenR2 = null,
  reloj = () => new Date('2026-12-23T13:00:00Z'), antesDeConsultar } = {}) {
  return conEntorno(async (e) => {
    const imagenes = new Map();
    const almacenamiento = {
      async crearLecturaTemporal({ tipo, clave, ttlSegundos }) {
        assert.equal(tipo, 'derivados');
        assert.ok(clave.startsWith('ensayo/'));
        return imagenes.has(clave) ? { url: 'data:image/jpeg;base64,' + imagenes.get(clave) } : leerMedio(clave, ttlSegundos);
      },
    };
    const casas = [];
    const { pool } = e;
    const admin = await crearCuenta(e, 'admin-h4@example.test');
    await pool.query("UPDATE cuentas SET rol = 'administrador' WHERE id = $1", [admin.id]);
    const moderador = await abrirSesion(e, admin.correo);
    let json = e.json;
    const post = async (ruta, s, datos) => {
      const r = await json(ruta, 'POST', datos, { headers: { cookie: s.cookie, 'x-csrf-token': s.csrf } });
      const contenido = await r.json();
      assert.ok(r.ok, JSON.stringify(contenido));
      return contenido;
    };
    for (const indice of [1, 2]) {
      const c = await crearCuenta(e, 'casa' + indice + '@example.test');
      await pool.query('UPDATE cuentas SET correo_verificado_en=now() WHERE id=$1', [c.id]);
      const responsableId = await insertarResponsable(e, c.id);
      const s = await abrirSesion(e, c.correo);
      for (const titulo of indice === 1
        ? ['Casa con jardín en Santa Tecla', 'Villa con terraza']
        : ['Casa del bosque']) {
        const alquiler = titulo.includes('Villa');
        const r = await publicar(e, s, {
          titulo,
          descripcion: 'Sala y comedor con vista al jardín.',
          operacion: alquiler ? 'alquiler' : 'venta',
          importe: alquiler ? '750.00' : '125000.50',
          departamento: 'La Libertad',
          municipio: 'La Libertad Sur',
          zona: 'Santa Tecla',
          dormitorios: '3',
          banos: '2',
        });
        const v = await r.json();
        assert.equal(r.status, 201, JSON.stringify(v));
        casas.push({ ...v, cuentaId: c.id, responsableId, sesion: s, titulo });
        const id = randomUUID();
        const variantes = Object.fromEntries(
          ['portada', 'miniatura', 'social'].map((tipo) => [
            tipo,
            { clave: 'ensayo/' + id + '/' + tipo + '.jpg' },
          ]),
        );
        const archivo = alquiler ? 'compartir.jpg' : 'portada.jpg';
        for (const { clave } of Object.values(variantes)) {
          imagenes.set(clave, readFileSync('media/muestra/' + archivo).toString('base64'));
        }
        await pool.query(
          "INSERT INTO medios(id,casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,estado,creado_en,actualizado_en) VALUES ($1,$2,$3,$4,'foto','ensayo.jpg',1000,$5,'ensayo','cargado',now(),now())",
          [id, v.casaId, c.id, v.versionId, 'privado/' + id],
        );
        await pool.query('INSERT INTO fotos_procesadas VALUES ($1,$2,$3,$4)', [
          id,
          v.versionId,
          'f'.repeat(64),
          variantes,
        ]);
        await pool.query('INSERT INTO galeria_fotos VALUES ($1,$2,0,true)', [v.versionId, id]);
        if (prepararVideo && casas.length === 1) await prepararVideo(pool, casas[0]);
        await post('/api/casas/' + v.casaId + '/enviar', s, {
          ...v,
          responsableId,
          contacto: c.correo,
          horarios: [{ dia: 1, desde: '09:00', hasta: '11:00' }],
          autorizaciones: { anunciar: true, distribuirMedios: true, recibirContactos: true },
        });
        await post('/api/admin/revisiones/' + v.versionId + '/decision', moderador, {
          revision: v.revision,
          decision: 'aprobar',
          motivo: 'Revisión de ensayo.',
          comprobaciones: { responsable: true, derechos: true, privacidad: true, ubicacion: true, medios: true },
        });
      }
    }
    const settings = { ...e.settings, r2: resumenR2, house: { ...e.settings.house, demostracion: false } };
    const cuentasPool = antesDeConsultar ? {
      ...pool,
      transaction: trabajo => pool.transaction(query => trabajo(async (sql, valores) => {
        await antesDeConsultar(sql, valores);
        return query(sql, valores);
      }))
    } : pool;
    const server = createApp(settings, { cuentasPool, almacenamiento, correo: {}, esperaMedioMs, clock: reloj });

    try {
      const request = peticion(server);
      json = (ruta, method, datos, { ip, headers } = {}) => request(ruta, {
        method, ip, headers: { 'content-type': 'application/json', origin: settings.origin, ...headers },
        body: JSON.stringify(datos)
      });
      return await trabajo({ ...e, request, json, casas, post, moderador, server, configuracionPortal: settings });
    } finally {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      else server.emit('close');
    }
  });
}
