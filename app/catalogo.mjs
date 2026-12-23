import { responsableConsentimientoCasa } from './config.mjs';
import { DEPARTAMENTOS_SV } from './territorio.mjs';
import { esc, formularioContacto } from './pagina.mjs';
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

export function portal(titulo, contenido, cabecera = '') {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${esc(titulo)} · Casa Abierta</title><link rel="stylesheet" href="/casa.css">${cabecera}</head>
    <body><a class="skip" href="#contenido">Ir al contenido</a>
    <header class="top wrap cabecera-portal"><a class="brand" href="/catalogo"><span class="brand-mark"></span>Casa Abierta</a>
    <nav><a href="/ingresar">Ingresar</a><a class="button light" href="/publicar">Publicar casa</a></nav></header>
    <main class="wrap portal" id="contenido">${contenido}</main></body></html>`;
}

function formulario(filtros, ruta) {
  function selector(nombre, texto, opciones) {
    return `<label class="field">${texto}<select name="${nombre}"><option value="">Cualquiera</option>
      ${opciones.map(([valor, etiqueta]) => `<option value="${esc(valor)}"${valor === filtros[nombre] ? ' selected' : ''}>${esc(etiqueta)}</option>`).join('')}
    </select></label>`;
  }
  function numero(nombre, texto, precio = false) {
    return `<label class="field">${texto}<input name="${nombre}" type="number" min="0"
      ${precio ? 'step="0.01" max="99999999999.99" inputmode="decimal"' : 'step="1" max="99" inputmode="numeric"'}
      value="${esc(filtros[nombre])}"></label>`;
  }
  return `<form class="filtros" method="get" action="${esc(ruta)}" aria-label="Buscar casas">
    ${selector('operacion', 'Operación', [['venta','Venta · total'], ['alquiler','Alquiler · mensual']])}
    ${selector('departamento', 'Departamento', DEPARTAMENTOS_SV.map(d => [d.nombre, d.nombre]))}
    ${selector('municipio', 'Municipio', DEPARTAMENTOS_SV.flatMap(d => d.municipios.map(m => [m, m])))}
    ${selector('recorrido', 'Recorrido', [['fotos','Solo fotos'], ['video','Video guiado']])}
    ${numero('precioMin', 'Desde (USD)', true)}${numero('precioMax', 'Hasta (USD)', true)}
    ${numero('habitaciones', 'Habitaciones mín.')}${numero('banos', 'Baños mín.')}
    <div><button class="button primary" type="submit">Buscar casas</button><a href="${esc(ruta)}">Limpiar búsqueda</a></div>
  </form>`;
}

export function paginaCatalogo(resultado, error = '', ruta = '/') {
  const titulo = 'Casas en El Salvador';
  const inicio = `<h1>${titulo}</h1>`;
  if (error) return portal(titulo, inicio + `<p role="alert">${esc(error)}</p><a href="">Reintentar</a> · <a href="${esc(ruta)}">Ver todas</a>`);
  const { casas, pagina, siguiente, filtros } = resultado;
  const enlace = numero => esc('?' + new URLSearchParams({ ...filtros, pagina: numero }));
  return portal(titulo, inicio + `
    ${formulario(filtros, ruta)}
    ${casas.length ? `<section class="catalogo" aria-label="Casas disponibles">${casas.map(tarjeta).join('')}</section>`
      : '<p>Por ahora no hay casas para esta búsqueda en esta página.</p>'}
    <nav class="paginas" aria-label="Páginas">
      ${pagina > 1 ? `<a href="${enlace(pagina - 1)}">← Anterior</a>` : ''}
      ${siguiente ? `<a href="${enlace(pagina + 1)}">Siguiente →</a>` : ''}
    </nav>`);
}

export function vistaVideo360() {
  return `<section class="video-publico" data-recorrido-360 aria-label="Recorrido 360°">
    <button class="button primary" type="button" data-abrir-360>Recorrer en 360°</button>
    <div data-panel-360 hidden>
      <h3 data-ambiente-activo tabindex="-1"></h3>
      <div class="escena-360">
        <canvas aria-label="Panorama del video. Usa las flechas para mirar y más o menos para el zoom." tabindex="0"></canvas>
        <div data-puntos-360></div>
      </div>
      <video hidden playsinline preload="none"></video>
      <div class="controles-360">
        <button type="button" data-reproducir-360 disabled>Reproducir</button>
        <label>Posición del video<input type="range" min="0" max="0" step="any" value="0" data-tiempo-360 disabled></label>
        <button type="button" data-cerrar-360>Cerrar recorrido</button>
      </div>
      <div class="controles-360" role="group" aria-label="Mirada y zoom">
        <button type="button" data-vista-360="izquierda">Girar a la izquierda</button>
        <button type="button" data-vista-360="derecha">Girar a la derecha</button>
        <button type="button" data-vista-360="acercar">Acercar</button>
        <button type="button" data-vista-360="alejar">Alejar</button>
        <button type="button" data-vista-360="centrar">Centrar vista</button>
      </div>
      <nav aria-label="Ambientes del recorrido" data-ambientes-360></nav>
    </div>
    <p role="status" data-estado-360></p>
  </section>`;
}

export function paginaFicha(casa, visitas, origen) {
  const titulo = casa.titulo || 'Casa disponible';
  const canonica = new URL('/casas/' + casa.alias, origen);
  const distribuir = new URL(canonica);
  distribuir.search = new URLSearchParams({ utm_source: 'compartido', utm_medium: 'referido', utm_campaign: 'casa' });
  const whatsapp = new URL('https://wa.me/');
  whatsapp.searchParams.set('text', distribuir.href);
  const descripcion = casa.descripcion || titulo;
  const social = casa.social ? new URL(canonica.pathname + '/compartir.jpg', canonica) : null;
  const meta = `<link rel="canonical" href="${esc(canonica.href)}">
    <meta name="description" content="${esc(descripcion)}">
    <meta property="og:type" content="website">
    <meta property="og:title" content="${esc(titulo)}">
    <meta property="og:description" content="${esc(descripcion)}">
    <meta property="og:url" content="${esc(canonica.href)}">
    ${social ? `<meta property="og:image" content="${esc(social.href)}">` : ''}
    <script type="module" src="/casa.js"></script>`;
  const ubicacion = [casa.zona, casa.municipio, casa.departamento].filter(Boolean).join(', ');
  const caracteristicas = [
    ['Habitaciones', casa.dormitorios], ['Baños', casa.banos], ['Parqueos', casa.parqueos],
    ['Terreno', casa.areaTerrenoM2, ' m²'], ['Construcción', casa.areaConstruccionM2, ' m²']
  ].filter(([, valor]) => valor != null);
  const fecha = casa.fecha.toLocaleDateString('es-SV', { dateStyle: 'long', timeZone: 'America/El_Salvador' });
  return portal(titulo, `<article class="ficha" data-casa="${casa.casaId}" data-version="${casa.versionId}">
    <a href="/">← Ver catálogo</a>
    <h1>${esc(titulo)}</h1>
    <div class="compartir-ficha" data-compartir-casa="${esc(distribuir.href)}">
      <a class="button light" href="${esc(whatsapp.href)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
      <button class="button light" type="button" data-compartir hidden>Compartir</button>
      <button class="button light" type="button" data-copiar>Copiar enlace</button>
      <input type="url" hidden readonly aria-label="Enlace para compartir" value="${esc(distribuir.href)}">
      <p role="status"></p>
    </div>
    <div class="detalle">
      ${casa.portada ? `<section aria-label="Fotografías">
        <img class="portada" src="${esc(casa.portada)}" alt="Portada de ${esc(titulo)}">
        <div class="miniaturas">${casa.fotos.slice(1).map((url, i) =>
          `<a href="${esc(url)}"><img src="${esc(url)}" alt="Ver foto ${i + 2}" loading="lazy"></a>`).join('')}</div>
      </section>` : ''}
      <section aria-label="Información de la casa">
        ${casa.operacion ? `<p class="kicker">${etiquetaOperacion(casa.operacion)}</p>` : ''}
        ${casa.importeCentavos != null ? `<p class="precio">${formatearImporte(casa.importeCentavos, 'venta')} USD${casa.operacion === 'alquiler' ? ' al mes' : ''}</p>` : ''}
        ${ubicacion ? `<p>${esc(ubicacion)}</p>` : ''}
        <dl>${caracteristicas.map(([nombre,valor,unidad = '']) =>
          `<div><dt>${nombre}</dt><dd>${esc(valor)}${unidad}</dd></div>`).join('')}</dl>
        <p class="descripcion">${esc(casa.descripcion)}</p>
        <p class="fine">Actualizada el <time datetime="${casa.fecha.toISOString()}">${esc(fecha)}</time></p>
      </section>
    </div>
    ${casa.video ? `<section class="video-publico" aria-label="Recorrido">
      <button class="button primary" type="button" data-video>Ver recorrido en video</button>
      <video controls playsinline preload="none" tabindex="0" hidden></video>
      <p role="status" data-aviso-video></p>
    </section>` : ''}
    ${casa.interactivo ? vistaVideo360() : ''}
    <section class="contacto-ficha" aria-labelledby="contactar-titulo">
      <h2 id="contactar-titulo">Contactar al anunciante</h2>
      ${formularioContacto({ responsable: responsableConsentimientoCasa, visitas }, '', casa.agenda, '/api/casas/' + casa.casaId + '/solicitudes')}
    </section>
  </article>`, meta);
}
