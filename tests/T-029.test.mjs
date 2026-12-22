import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { BYTES_PARTE, huellaVideo, transmitir } from '../public/carga-reanudable.js';

const archivo = new Blob([new Uint8Array(BYTES_PARTE + 3)]);
const carga = { medioId: 'ficticio' };
const partes = [
  { numeroParte: 1, bytes: BYTES_PARTE, url: '/parte/1' },
  { numeroParte: 2, bytes: 3, url: '/parte/2' }
];

test('un enlace vencido se renueva una vez y una respuesta tardía no finaliza una carga reemplazada', async () => {
  const envios = [];
  const progreso = [];
  let primerEnvio = true;
  const respuesta = await transmitir({
    archivo, estado: carga,
    api: async (ruta, _metodo, datos) => ruta.endsWith('finalizar') ? { estado: 'cargado' }
      : { partesRecibidas: [partes[0]], partes: datos.partes.length === 1 ? [{ ...partes[1], url: '/nueva/2' }] : [partes[1]] },
    put: async (url, body) => {
      envios.push([url, body.size]);
      if (primerEnvio) { primerEnvio = false; return { status: 403, ok: false }; }
      return { ok: true };
    },
    informar: n => progreso.push(n)
  });
  assert.deepEqual(respuesta, { estado: 'cargado' });
  assert.deepEqual(envios, [['/parte/2', 3], ['/nueva/2', 3]]);
  assert.deepEqual(progreso, [BYTES_PARTE, BYTES_PARTE + 3]);
  let activa = true;
  let finalizada = false;
  const tardia = await transmitir({
    archivo, estado: carga,
    api: async ruta => {
      if (ruta.endsWith('finalizar')) finalizada = true;
      return { partesRecibidas: [partes[0]], partes: [partes[1]] };
    },
    put: async () => { activa = false; return { ok: true }; },
    informar() {}, confirmar: () => activa
  });
  assert.equal(tardia, null);
  assert.equal(finalizada, false);
  assert.notEqual(await huellaVideo(archivo), await huellaVideo(new Blob([new Uint8Array(BYTES_PARTE), 'fin'])));
});

test('navegador móvil: se corta la segunda parte, se recarga y solo se transfieren tres bytes', {
  skip: !process.env.T029_CHROME ? 'Define T029_CHROME con Chromium o Chrome' : false
}, async t => {
  const perfil = await mkdtemp(join(tmpdir(), 'casa-chrome-'));
  const activos = new Set();
  const envios = [];
  let medio;
  let corte = true;
  let finalizada = false;
  let cancelada = false;
  let informar;
  const resultadoNavegador = new Promise(resolver => { informar = resolver; });
  const modulos = new Map(await Promise.all(['carga-video.js','carga-reanudable.js'].map(async nombre =>
    ['/' + nombre, await readFile(new URL('../public/' + nombre, import.meta.url))])));
  const html = [
    '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">',
    '<section id=carga-video data-casa=casa data-version=version data-csrf=ficticio>',
    '<select id=video-tipo><option value=video>Video</option></select><input type=file id=video-archivo disabled>',
    '<p id=video-estado role=status></p><progress id=video-progreso></progress>',
    '<div id=video-acciones></div><div id=video-vista></div></section><output id=resultado></output>',
    '<script type=module src=/carga-video.js></script><script type=module src=/accion.js></script>'
  ].join('');
  const accion = [
    "const input = document.getElementById('video-archivo');",
    "const aviso = document.getElementById('video-estado');",
    "const segunda = sessionStorage.getItem('fase') === 'segunda';",
    "const esperar = predicado => new Promise((resolver,rechazar) => { let n=0; const t=setInterval(()=>{if(predicado()){clearInterval(t);resolver()}else if(++n>280){clearInterval(t);rechazar(Error(aviso.textContent))}},25); });",
    "try {",
    "await esperar(() => !input.disabled);",
    "const datos=new DataTransfer(); datos.items.add(new File([new Uint8Array(8388611)], 'sintetico.mp4',{type:'video/mp4'}));",
    "input.files=datos.files; input.dispatchEvent(new Event('change'));",
    "if (!segunda) { await esperar(() => !input.disabled && /conexión|fetch|interrump/i.test(aviso.textContent)); sessionStorage.setItem('fase','segunda'); location.reload(); }",
    "else { await esperar(() => /Video listo/.test(aviso.textContent)); document.querySelector('#video-acciones button').click(); await esperar(() => /Selecciona un video/.test(aviso.textContent)); await fetch('/resultado',{method:'POST',body:'CARGA_REANUDADA'}); }",
    "} catch (e) { await fetch('/resultado',{method:'POST',body:'ERROR: '+e.message}); }"
  ].join('\n');

  const server = createServer(async (req, res) => {
    const ruta = new URL(req.url, 'http://127.0.0.1').pathname;
    const enviar = data => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(data)); };
    if (ruta === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); return res.end(html); }
    if (ruta === '/accion.js' || modulos.has(ruta)) {
      res.setHeader('Content-Type','text/javascript'); return res.end(modulos.get(ruta) ?? accion);
    }
    if (ruta.startsWith('/parte/')) {
      const n = Number(ruta.at(-1));
      let bytes = 0;
      for await (const chunk of req) bytes += chunk.length;
      envios.push([n, bytes, corte]);
      if (n === 2 && corte) { req.socket.destroy(); return; }
      activos.add(n);
      return res.end();
    }
    if (req.method === 'GET') {
      if (medio) corte = false;
      return enviar({ videos: medio ? [{ ...medio }] : [] });
    }
    let datos = '';
    for await (const chunk of req) datos += chunk;
    if (ruta === '/resultado') { informar(datos); return res.end(); }
    if (req.method === 'DELETE') { cancelada = true; return enviar({ estado:'cancelado' }); }
    if (ruta === '/api/medios') {
      medio = { ...JSON.parse(datos), medioId: 'ficticio', estado: 'subiendo' };
      return enviar(medio);
    }
    if (ruta.endsWith('/renovar')) {
      const solicitadas = JSON.parse(datos).partes;
      return enviar({ partesRecibidas: partes.filter(p => activos.has(p.numeroParte)),
        partes: partes.filter(p => !activos.has(p.numeroParte) && solicitadas.includes(p.numeroParte)) });
    }
    if (ruta.endsWith('/finalizar')) {
      finalizada = true; medio.estado = 'cargado'; medio.procesamiento = 'listo';
      return enviar(medio);
    }
    res.statusCode = 404; enviar({});
  });
  let chrome;
  let timer;
  try {
    await new Promise(resolver => server.listen(0, '127.0.0.1', resolver));
    chrome = spawn(process.env.T029_CHROME, [
      '--headless=new','--disable-gpu','--no-first-run','--disable-background-networking',
      '--window-size=390,844','--user-data-dir=' + perfil, 'http://127.0.0.1:' + server.address().port
    ], { windowsHide: true, stdio: 'ignore' });
    const agotado = new Promise((_, rechazar) => {
      timer = setTimeout(() => rechazar(new Error('El navegador no informó el resultado.')), 30000);
    });
    const salida = once(chrome, 'exit').then(([code]) => { throw new Error('Chrome salió antes de terminar: ' + code); });
    const resultado = await Promise.race([resultadoNavegador, agotado, salida]);
    assert.equal(resultado, 'CARGA_REANUDADA');
    assert.equal(cancelada, true);
    assert.equal(finalizada, true);
    assert.deepEqual(envios.filter(e => e[0] === 1), [[1, BYTES_PARTE, true]]);
    assert.ok(envios.some(e => e[0] === 2 && e[2]));
    assert.deepEqual(envios.filter(e => !e[2]), [[2, 3, false]]);
    t.diagnostic('Primera parte de 8 MiB reutilizada; después de recargar solo se retransmitieron tres bytes.');
  } finally {
    clearTimeout(timer);
    if (chrome && chrome.exitCode === null) chrome.kill();
    server.closeAllConnections();
    await new Promise(resolver => server.close(resolver));
    await rm(perfil, { recursive: true, force: true }).catch(() => {});
  }
});
