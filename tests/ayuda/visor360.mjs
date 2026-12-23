import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { vistaVideo360 } from '../../app/catalogo.mjs';

const archivos = new Set(['/casa.js','/casa.css','/visor-video.js','/navegacion-360.js','/proyeccion.js','/mirada.js']);
const villa = '11111111-1111-1111-1111-111111111111';

export const sinChromium = !(process.env.T034_CHROME && process.env.T034_PLAYWRIGHT);

export async function conVisor360(trabajo, opciones = {}, escenasDePrueba, renovar) {
  const video = execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x160:rate=24','-t','5','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',
    '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'], { timeout: 15000 });
  let ilegible = false;
  const interactivo = escenasDePrueba ?? {
    escenas: [{ recursoId: 'video-sintetico', tipo: 'video360', url: '/esferico.mp4' }],
    ambientes: [{ recursoId: 'video-sintetico', rumbo: 37, inclinacion: 12 }]
  };
  const servidor = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/casa.css">
        <script type="module" src="/casa.js"></script></head><body>
        <main class="ficha" data-casa="${villa}" data-version="version-1">
        <h1>Casa de ensayo</h1><section aria-label="Fotos de la casa"><p>Galería de ensayo</p></section>
        ${vistaVideo360()}<section style="min-height: 130vh"><p>Contacto de ensayo</p></section>
        </main></body></html>`);
    }
    if (archivos.has(path)) {
      res.writeHead(200, { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript' });
      return res.end(readFileSync('public' + path));
    }
    if (path === `/api/casas/${villa}/recorrido`) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const escenas = interactivo.escenas.map(({ recursoId, tipo }) => ({ recursoId, tipo }));
      return res.end(JSON.stringify({ versionId: 'version-1', guiado: null, interactivo: { ...interactivo, escenas } }));
    }
    const autorizacion = /^\/api\/casas\/[^/]+\/recorrido\/recursos\/([^/]+)$/.exec(path);
    if (req.method === 'POST' && autorizacion) {
      const escena = interactivo.escenas.find(fila => fila.recursoId === autorizacion[1]);
      if (!escena) return res.writeHead(404).end();
      const { estado = 200, venceEnUTC } = renovar?.() ?? {};
      res.writeHead(estado, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ url: ilegible ? '/ilegible.mp4' : escena.url, venceEnUTC }));
    }
    if (path === '/ilegible.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end('Archivo de ensayo no decodificable');
    }
    if (path === '/error-red.mp4') return res.writeHead(503).end();
    if (['/esferico.mp4', '/lento.mp4', '/segundo-lento.mp4'].includes(path)) {
      const responder = () => {
        const rango = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
        if (rango) {
          const desde = Number(rango[1]);
          const hasta = Math.min(rango[2] ? Number(rango[2]) : video.length - 1, video.length - 1);
          if (desde > hasta) return res.writeHead(416, { 'Content-Range': `bytes */${video.length}` }).end();
          res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': hasta - desde + 1,
            'Content-Range': `bytes ${desde}-${hasta}/${video.length}`, 'Accept-Ranges': 'bytes' });
          return res.end(video.subarray(desde, hasta + 1));
        }
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': video.length, 'Accept-Ranges': 'bytes' });
        return res.end(video);
      };
      if (path !== '/esferico.mp4') return setTimeout(responder, 650);
      return responder();
    }
    res.writeHead(404).end();
  });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const { chromium } = await import(process.env.T034_PLAYWRIGHT);
  const navegador = await chromium.launch({ executablePath: process.env.T034_CHROME,
    args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  try {
    const pagina = await navegador.newPage({ viewport: { width: 780, height: 720 }, ...opciones });
    pagina.setDefaultTimeout(7000);
    await pagina.addInitScript(() => {
      const estado = globalThis.pruebaGl = { fotogramas: 0, recursos: {}, angulos: [], optica: [] };
      const proto = WebGLRenderingContext.prototype;
      for (const nombre of ['Texture', 'Buffer', 'Program']) {
        const crear = proto['create' + nombre];
        const eliminar = proto['delete' + nombre];
        const activos = new Set();
        estado.recursos[nombre] = 0;
        proto['create' + nombre] = function (...args) {
          const recurso = crear.apply(this, args);
          if (recurso) activos.add(recurso);
          estado.recursos[nombre] = activos.size;
          return recurso;
        };
        proto['delete' + nombre] = function (recurso) {
          activos.delete(recurso);
          estado.recursos[nombre] = activos.size;
          return eliminar.call(this, recurso);
        };
      }
      for (const nombre of ['texImage2D', 'texSubImage2D', 'uniform2f', 'uniform4f']) {
        const original = proto[nombre];
        proto[nombre] = function (...args) {
          if (nombre === 'uniform2f') estado.angulos = args.slice(1);
          else if (nombre === 'uniform4f') estado.optica = args.slice(1);
          else estado.fotogramas++;
          return original.apply(this, args);
        };
      }
    });
    await pagina.goto('http://127.0.0.1:' + servidor.address().port);
    return await trabajo(pagina, () => { ilegible = true; });
  } finally {
    await navegador.close();
    await new Promise(resolve => servidor.close(resolve));
  }
}
