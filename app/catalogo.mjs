import { esc } from './pagina.mjs';
import { etiquetaOperacion, formatearImporte } from '../public/moneda.js';

function tarjeta(casa, indice) {
  const zona = [casa.zona, casa.municipio, casa.departamento].filter(Boolean).join(', ');
  const precio = formatearImporte(casa.importeCentavos, 'venta');
  const unidad = casa.operacion === 'alquiler' ? 'USD al mes' : 'USD';
  return `<article><a class="inmueble" href="/casas/${esc(casa.alias)}">
    <div class="imagen-casa">
      ${casa.portada ? `<img src="${esc(casa.portada)}" alt="" ${indice > 2 ? 'loading="lazy"' : ''}>` : 'Sin portada'}
      <span>${etiquetaOperacion(casa.operacion) || 'Disponible'}</span>
    </div>
    <div class="resumen-casa">
      <strong>${precio ? precio + ' ' + unidad : 'Precio a consultar'}</strong>
      <h2>${esc(casa.titulo || 'Casa disponible')}</h2>
      <p>${esc(zona || 'El Salvador')}</p>
      <div>${casa.recorrido === 'video' ? 'Recorrido en video' : 'Fotografías'} <span aria-hidden="true">↗</span></div>
    </div>
  </a></article>`;
}

export function portal(titulo, contenido) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${esc(titulo)} · Casa Abierta</title><link rel="stylesheet" href="/casa.css"></head>
    <body><a class="skip" href="#contenido">Ir al contenido</a>
    <header class="top wrap cabecera-portal"><a class="brand" href="/"><span class="brand-mark"></span>Casa Abierta</a>
    <nav><a href="/ingresar">Ingresar</a><a class="button light" href="/publicar">Publicar casa</a></nav></header>
    <main class="wrap portal" id="contenido">${contenido}</main></body></html>`;
}

export function paginaCatalogo(resultado, error = '') {
  const titulo = 'Casas en El Salvador';
  const inicio = `<h1>${titulo}</h1>`;
  if (error) return portal(titulo, inicio + `<p role="alert">${esc(error)}</p><a href="">Reintentar</a> · <a href="/">Ver todas</a>`);
  const { casas, pagina, siguiente } = resultado;
  return portal(titulo, inicio + `
    ${casas.length ? `<section class="catalogo" aria-label="Casas disponibles">${casas.map(tarjeta).join('')}</section>`
      : '<p>Por ahora no hay casas disponibles en esta página.</p>'}
    <nav class="paginas" aria-label="Páginas">
      ${pagina > 1 ? `<a href="?pagina=${pagina - 1}">← Anterior</a>` : ''}
      ${siguiente ? `<a href="?pagina=${pagina + 1}">Siguiente →</a>` : ''}
    </nav>`);
}
