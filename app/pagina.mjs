import { consentText, consentVersion } from './config.mjs';
import { DEPARTAMENTOS_SV } from './territorio.mjs';
import { analizarImporte, etiquetaOperacion, etiquetaUnidad, formatearImporte, OPERACIONES } from '../public/moneda.js';

const entities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
export const esc = value => String(value ?? '').replace(/[&<>"']/g, letter => entities[letter]);
export function registroPage({house,origin}) {
  const preview = house.demostracion ? 'Demostración · ' : '';
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}Registro gratuito · Casa Abierta</title>
<meta name="description" content="Crea tu cuenta gratis en Casa Abierta para anunciar tu casa sin datos de pago.">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"><script type="module" src="/registro.js"></script></head><body>
<a class="skip" href="#registro-form">Ir al registro</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/registro" aria-current="page">Registro</a></nav></div></header>
<main class="contact" id="registro-form"><div class="wrap contact-grid">
<div class="contact-copy"><p class="kicker">Registro gratuito</p><h2>Crea tu cuenta para anunciar tu casa.</h2>
<p>Regístrate con tu correo y una contraseña. El registro es gratuito y no pedimos datos de pago.</p>
<p class="fine">Usa una contraseña de al menos 8 caracteres. ${house.demostracion?'Esta es una ficha de demostración: usa datos ficticios.':'Podrás verificar tu correo y completar tu perfil en los siguientes pasos.'}</p></div>
<div class="card"><form id="registro" method="post" action="/api/registro">
<label class="field">Correo electrónico<input type="email" name="correo" autocomplete="email" required maxlength="254" placeholder="persona@ejemplo.test"></label>
<label class="field">Contraseña<input type="password" name="contrasena" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="Mínimo 8 caracteres"></label>
<button class="button primary" type="submit" id="registro-submit">Crear cuenta gratis</button>
<p id="registro-msg" role="status" aria-live="polite"></p>
</form>
<noscript><p>Activa JavaScript para crear tu cuenta.${house.correoContacto?' También puedes escribir a '+esc(house.correoContacto)+'.':''}</p></noscript>
</div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Registro gratuito</span></footer>
</body></html>`;
}

export function ingresarPage({house,origin}) {
  const preview = house.demostracion ? 'Demostración · ' : '';
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}Ingresar · Casa Abierta</title>
<meta name="description" content="Inicia sesión en Casa Abierta para administrar tus propiedades.">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"><script type="module" src="/sesion.js"></script></head><body>
<a class="skip" href="#ingreso-form">Ir al ingreso</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/ingresar" aria-current="page">Ingresar</a><a href="/registro">Registro</a></nav></div></header>
<main class="contact" id="ingreso-form"><div class="wrap contact-grid">
<div class="contact-copy"><p class="kicker">Ingreso</p><h2>Entra a tu cuenta.</h2>
<p>Inicia sesión con el correo y la contraseña de tu cuenta para administrar tus propiedades.</p>
<p class="fine">${house.demostracion?'Esta es una ficha de demostración: usa datos ficticios.':'Si olvidaste tu contraseña, puedes solicitar un enlace de recuperación.'}</p></div>
<div class="card"><form id="ingreso" method="post" action="/api/sesiones" data-api="/api/sesiones">
<label class="field">Correo electrónico<input type="email" name="correo" autocomplete="username" required maxlength="254" placeholder="persona@ejemplo.test"></label>
<label class="field">Contraseña<input type="password" name="contrasena" autocomplete="current-password" required minlength="8" maxlength="128" placeholder="Tu contraseña"></label>
<button class="button primary" type="submit" id="ingreso-submit">Iniciar sesión</button>
<p id="ingreso-msg" role="status" aria-live="polite"></p>
</form>
<p class="fine"><a href="/recuperar">Olvidé mi contraseña</a> · <a href="/registro">Crear cuenta gratis</a></p>
<noscript><p>Activa JavaScript para iniciar sesión.${house.correoContacto?' También puedes escribir a '+esc(house.correoContacto)+'.':''}</p></noscript>
</div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Cuenta</span></footer>
</body></html>`;
}

export function panelPage({house, origin, usuario}) {
  const preview = house.demostracion ? 'Demostración · ' : '';
  const titulo = usuario?.rol === 'administrador' ? 'Panel administrativo' : 'Panel de anunciante';
  const verificacion = usuario?.correoVerificado
    ? 'Tu correo electrónico está verificado.'
    : 'Tu correo electrónico aún no está verificado.';
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}${esc(titulo)} · Casa Abierta</title>
<meta name="description" content="Panel privado de Casa Abierta.">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"></head><body>
<a class="skip" href="#panel">Ir al panel</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/panel" aria-current="page">Panel</a></nav></div></header>
<main class="contact" id="panel"><div class="wrap contact-grid">
<div class="contact-copy"><p class="kicker">${house.demostracion ? 'Demostración · ' : ''}Panel privado</p>
<h2>${esc(titulo)}</h2>
<p>Sesión activa para el rol ${esc(usuario?.rol || 'anunciante')}.</p></div>
<div class="card"><p>${esc(verificacion)}</p>
<p><a href="/mis-propiedades">Mis propiedades y perfil</a></p>
<p><a href="/">Volver a la portada</a></p></div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Panel privado</span></footer>
</body></html>`;
}

export function adminPage({house, origin, usuario, cola, metricas, solicitudesPremium = [], csrfToken}) {
  const preview = house.demostracion ? 'Demostración · ' : '';
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}Administración · Casa Abierta</title>
<meta name="description" content="Panel administrativo privado de Casa Abierta.">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"><script type="module" src="/moderacion.js"></script>
<script type="module" src="/premium-panel.js"></script></head><body>
<a class="skip" href="#admin">Ir a administración</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/admin" aria-current="page">Administración</a></nav></div></header>
<main class="contact" id="admin"><div class="wrap contact-grid">
<div class="contact-copy"><p class="kicker">${house.demostracion ? 'Demostración · ' : ''}Administración</p>
<h2>Panel administrativo</h2>
<p>Sesión administrativa activa para el rol ${esc(usuario?.rol || 'administrador')}.</p></div>
<div class="card"><h3>Revisiones pendientes</h3>
${cola.pendientes.length ? `<ul>${cola.pendientes.map(item =>
    `<li><a href="/admin/revisiones/${encodeURIComponent(item.id)}">${esc(item.titulo)}</a></li>`).join('')}</ul>` :
    '<p>No hay revisiones pendientes.</p>'}
<section><h3>Consumo de medios</h3>
<p>Reservados: ${esc(metricas.reservados)} bytes · Originales: ${esc(metricas.originales)} bytes · Derivados: ${esc(metricas.derivados)} bytes.</p>
<ul>${metricas.trabajos.map(f => `<li>${esc(f.estado)}: ${esc(f.total)} · antigüedad máxima ${esc(f.antiguedad)} s</li>`).join('')}</ul></section>
${colaPremium(solicitudesPremium, csrfToken)}
<h3>Reportes</h3>
${cola.reportes.length ? cola.reportes.map(reporte => `<form data-moderar method="post"
  action="/api/admin/reportes/${encodeURIComponent(reporte.id)}/atender" data-csrf="${esc(csrfToken)}">
<p>${esc(reporte.motivo)}</p><label>Acción <select name="accion">
<option value="cerrar">Cerrar reporte</option><option value="ocultar">Ocultar anuncio</option>
<option value="suspender">Suspender cuenta</option></select></label>
<label>Motivo <textarea name="motivo" required minlength="5" maxlength="500"></textarea></label>
<button type="submit">Guardar acción</button><p role="status"></p></form>`).join('') : '<p>No hay reportes pendientes.</p>'}
<p><a href="/">Volver a la portada</a></p></div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Administración</span></footer>
</body></html>`;
}

function colaPremium(solicitudes, csrfToken) {
  return `<section aria-labelledby="titulo-cola-premium"><h3 id="titulo-cola-premium">Solicitudes Premium</h3>
    ${solicitudes.length ? solicitudes.map(fila => {
      const ruta = '/api/admin/casas/' + encodeURIComponent(fila.casaId);
      return `<article><h4>${esc(fila.titulo)}</h4>
      ${fila.actual ? `<p><a href="/casas/${esc(fila.alias)}">Abrir ficha publicada</a></p>
      <form data-premium data-referencia data-csrf="${esc(csrfToken)}" method="post" action="${ruta}/premium">
        <input type="hidden" name="accion" value="activar">
        <input type="hidden" name="versionId" value="${esc(fila.versionId)}">
        <input type="hidden" name="solicitudId" value="${esc(fila.referencia)}">
        <p>Las fechas usan la zona horaria de este equipo.</p>
        <label class="field">Inicio<input type="datetime-local" name="inicio" required></label>
        <label class="field">Vencimiento<input type="datetime-local" name="venceEn" required></label>
        <label class="field">Motivo<textarea name="motivo" minlength="5" maxlength="500" required></textarea></label>
        <button type="submit">Activar Premium</button><p role="status"></p>
      </form>` : '<p>La versión de esta solicitud ya no está publicada.</p>'}
      <form data-premium data-csrf="${esc(csrfToken)}" method="post" action="${ruta}/solicitudes-premium/${esc(fila.referencia)}/corregir">
        <label class="field">Qué debe corregir el anunciante<textarea name="motivo" minlength="5" maxlength="500" required></textarea></label>
        <button type="submit">Pedir corrección</button><p role="status"></p>
      </form></article>`;
    }).join('') : '<p>No hay solicitudes Premium pendientes.</p>'}
  </section>`;
}

const ETIQUETA_PERFIL = { propietario: 'Propietario', corredor: 'Corredor', inmobiliaria: 'Inmobiliaria' };

function campoPerfil({ id, etiqueta, ayuda, control, valor = '', tipo = 'text', atributos = '' }) {
  return `<label class="field" for="perfil-${id}">${esc(etiqueta)}
${control === 'area'
    ? `<textarea id="perfil-${id}" name="${id}" rows="3" maxlength="500" aria-describedby="perfil-error-${id}"${atributos}>${esc(valor)}</textarea>`
    : control === 'select'
      ? `<select id="perfil-${id}" name="${id}" aria-describedby="perfil-error-${id}"${atributos}>${valor}</select>`
      : `<input id="perfil-${id}" name="${id}" type="${tipo}" value="${esc(valor)}" aria-describedby="perfil-error-${id}"${atributos}>`}
${ayuda ? `<span class="fine">${esc(ayuda)}</span>` : ''}</label>
<p class="field-error" id="perfil-error-${id}" role="status"></p>`;
}

function inventarioPrivado({ casas, pagina, siguiente }, csrfToken) {
  const estados = { borrador: 'Borrador', pendiente: 'En revisión', aprobada: 'Aprobada', rechazada: 'Requiere cambios' };
  const situaciones = { pausada: 'Pausada', vendida: 'Vendida', alquilada: 'Alquilada', retirada: 'Retirada' };
  const filas = casas.map(casa => {
    const id = encodeURIComponent(casa.id);
    const importe = formatearImporte(Number(casa.importe), casa.operacion) || 'Importe pendiente';
    const gestion = casa.aprobada && ['activa', 'pausada'].includes(casa.situacion)
      ? `<details><summary>Disponibilidad</summary>
<form data-moderar data-recargar method="post" action="/api/casas/${id}/disponibilidad" data-csrf="${esc(csrfToken)}">
<label>Acción <select name="accion"><option value="pausar">Pausar</option>
<option value="vender">Marcar como vendida</option><option value="alquilar">Marcar como alquilada</option>
<option value="retirar">Retirar</option></select></label>
<label>Motivo <textarea name="motivo" required minlength="5" maxlength="500"></textarea></label>
<button type="submit">Guardar disponibilidad</button><p role="status"></p></form></details>` : '';
    const editarPublicada = casa.aprobada && casa.estado === 'aprobada'
      ? `<form data-moderar data-destino="/mis-propiedades/${id}/editar" method="post"
  action="/api/casas/${id}/borrador" data-csrf="${esc(csrfToken)}">
<button type="submit">Preparar cambios</button><p role="status"></p></form>` : '';
    return `<li><strong>${esc(casa.titulo)}</strong>
<p>${esc(etiquetaOperacion(casa.operacion) || 'Operación pendiente')} · ${esc(importe)}</p>
<p>${casa.publica ? 'Visible al público' : situaciones[casa.situacion] || 'Sin publicación activa'} · ${esc(estados[casa.estado] || casa.estado)} · Revisión ${esc(casa.revision)}</p>
${casa.estado === 'borrador' ? `<a href="/mis-propiedades/${id}/editar">Editar borrador</a> · <a href="/mis-propiedades/${id}/previsualizar">Previsualizar</a>` : ''}
${casa.publica ? `<a href="/api/casas/${id}">Enlace público</a>` : ''}
${editarPublicada}
${casa.aprobada ? `<a href="/mis-propiedades?casa=${id}#interesados">Historial de consultas y citas</a>` : ''}
${gestion}</li>`;
  }).join('');
  return `<div id="mis-casas">${filas ? `<ul>${filas}</ul>` :
    `<p>${pagina === 1 ? 'Todavía no tienes propiedades.' : 'Esta página no tiene propiedades.'}</p>`}
${pagina > 1 || siguiente ? `<nav aria-label="Páginas de propiedades">
${pagina > 1 ? `<a href="?pagina=${pagina - 1}">Anterior</a>` : ''}
<span>Página ${pagina}</span>
${siguiente ? `<a href="?pagina=${pagina + 1}">Siguiente</a>` : ''}</nav>` : ''}</div>`;
}

const etiquetasBandeja = {
  pendiente:'Pendiente', contactada:'Contactada', reservada:'Reservada', asistida:'Asistida', cancelada:'Cancelada'
};

function bandejaPrivada(bandeja, csrfToken) {
  const { casas, casaId, estado, solicitudes, avisos } = bandeja;
  return `<section class="card" id="interesados" aria-labelledby="titulo-interesados">
    <h3 id="titulo-interesados">Interesados</h3>
    <form method="get" action="/mis-propiedades#interesados">
      <label class="field">Casa<select name="casa">
        ${casas.map(casa => `<option value="${esc(casa.id)}"${casa.id === casaId ? ' selected' : ''}>${esc(casa.titulo)}</option>`).join('')}
      </select></label>
      <label class="field">Estado<select name="estado"><option value="">Todos</option>
        ${Object.entries(etiquetasBandeja).map(([valor, etiqueta]) =>
          `<option value="${valor}"${valor === estado ? ' selected' : ''}>${etiqueta}</option>`).join('')}
      </select></label>
      <button type="submit" class="button primary">Filtrar</button>
    </form>
    ${avisos.map(a => `<p class="demo-note" role="status">Citas pendientes al retirar el anuncio: ${a.pendientes}.</p>`).join('')}
    ${solicitudes.length ? `<ul class="solicitudes-privadas">${solicitudes.map(s => {
      const opciones = s.estado === 'pendiente' ? ['contactada'] :
        s.estado === 'reservada' ? ['asistida', 'cancelada'] : [];
      const hora = s.inicio ? new Date(s.inicio).toLocaleString('es-SV',{timeZone:'America/El_Salvador'}) : '';
      return `<li><strong>${esc(s.nombre)}</strong> · ${etiquetasBandeja[s.estado] ?? 'Sin cita'}
      <p>${esc(s.correo)} · ${esc(s.movil)}</p>${hora ? `<p>Visita ${esc(hora)} (hora de El Salvador)</p>` : ''}
      ${opciones.length ? `<form data-moderar data-recargar data-metodo="PATCH" data-csrf="${esc(csrfToken)}"
        method="post" action="/api/casas/${esc(casaId)}/solicitudes/${esc(s.referencia)}">
        <label class="field">Actualizar estado<select name="estado">${opciones.map(valor =>
          `<option value="${valor}">${etiquetasBandeja[valor]}</option>`).join('')}</select></label>
        <button type="submit">Guardar estado</button><p role="status"></p>
      </form>` : ''}</li>`;
    }).join('')}</ul>` : '<p>No hay solicitudes para el filtro seleccionado.</p>'}
  </section>`;
}

function panelPremium(premium, csrfToken) {
  const estados = { pendiente: 'En revisión', aprobada: 'Aprobada', corregir: 'Requiere cambios' };
  const { casas, casaId, versionId, compatible, guia, portada, solicitudes, puedeSolicitar, vigencia } = premium;
  return `<section class="card" id="premium" aria-labelledby="titulo-premium">
    <h3 id="titulo-premium">Premium por casa</h3>
    <p>Necesitas una versión publicada con video 360° aprobado. Enviar la solicitud es gratuito.</p>
    <form method="get" action="/mis-propiedades#premium">
      <label class="field">Casa para Premium<select name="premiumCasa">${casas.map(casa =>
        `<option value="${esc(casa.id)}"${casa.id === casaId ? ' selected' : ''}>${esc(casa.titulo)}</option>`).join('')}</select></label>
      <button class="button light" type="submit">Ver recorrido y solicitudes</button>
    </form>
    ${guia ? `<p>Vista previa del recorrido aprobado</p>
      <video aria-label="Recorrido aprobado" width="320" controls playsinline preload="none"
        ${portada ? `poster="${esc(portada)}"` : ''} src="${esc(guia)}"></video>` : ''}
    ${compatible ? '' : '<p>Esta casa todavía necesita un video 360° aprobado.</p>'}
    ${vigencia === 'vigente' ? '<p>Premium está activo para esta casa.</p>' : ''}
    ${vigencia === 'futura' ? '<p>Premium está programado para esta casa.</p>' : ''}
    ${solicitudes.length ? `<ul>${solicitudes.map(fila => `<li>
      <strong>${estados[fila.estado]}</strong> · Ref. ${esc(fila.referencia.slice(0, 8))}
      ${fila.motivo ? `<p>${esc(fila.motivo)}</p>` : ''}</li>`).join('')}</ul>` : ''}
    ${puedeSolicitar ? `<form data-premium data-csrf="${esc(csrfToken)}"
      method="post" action="/api/casas/${esc(casaId)}/solicitudes-premium">
      <input type="hidden" name="versionId" value="${esc(versionId)}">
      <button class="button primary" type="submit">Solicitar Premium</button><p role="status"></p>
    </form>` : ''}
  </section>`;
}

export function misPropiedadesPage({house, origin, usuario, perfil, inventario, bandeja, premium, csrfToken}) {
  const preview = house.demostracion ? 'Demostración · ' : '';
  const publico = perfil?.publico ?? {};
  const privado = perfil?.privado ?? {};
  const verificado = Boolean(perfil?.correoVerificado);
  const opciones = ['<option value="">Selecciona un perfil</option>']
    .concat(Object.entries(ETIQUETA_PERFIL).map(([valor, etiqueta]) =>
      `<option value="${valor}"${publico.tipo === valor ? ' selected' : ''}>${etiqueta}</option>`))
    .join('');
  const verificacion = verificado
    ? '<p>Tu correo electrónico está verificado.</p>'
    : `<p id="verificacion-pendiente">Tu correo electrónico aún no está verificado. Revisa tu bandeja o pide otro enlace.</p>
<form id="verificacion-reenvio" method="post" action="/api/verificacion/solicitar" data-api="/api/verificacion/solicitar">
<input type="hidden" name="correo" value="${esc(perfil?.correo || '')}">
<button class="button primary" type="submit">Enviar otro correo de verificación</button>
<p id="verificacion-msg" role="status" aria-live="polite"></p>
</form>`;
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}Mis propiedades · Casa Abierta</title>
<meta name="description" content="Panel privado del anunciante en Casa Abierta.">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"><script type="module" src="/perfil.js"></script><script type="module" src="/moderacion.js"></script>
<script type="module" src="/premium-panel.js"></script></head><body>
<a class="skip" href="#perfil">Ir a tu perfil</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/mis-propiedades" aria-current="page">Mis propiedades</a></nav></div></header>
<main class="contact" id="mis-propiedades"><div class="wrap panel">
<div class="contact-copy"><p class="kicker">${house.demostracion ? 'Demostración · ' : ''}Panel del anunciante</p>
<h2>Mis propiedades</h2>
<p>Elige tu perfil y completa los datos que usarás para publicar. Tu cuenta es la de la sesión activa (${esc(usuario?.rol || 'anunciante')}).</p>
<p class="fine">${house.demostracion ? 'Esta es una ficha de demostración: usa datos ficticios.' : 'Puedes cambiar estos datos cuando quieras.'}</p></div>
<div class="panel-cards">
<section class="card" aria-labelledby="titulo-correo"><h3 id="titulo-correo">Correo de la cuenta</h3>
<p>Correo registrado: <strong id="perfil-correo">${esc(perfil?.correo || '')}</strong></p>
${verificacion}</section>
<section class="card" aria-labelledby="titulo-perfil"><h3 id="titulo-perfil">Perfil del anunciante</h3>
<form id="perfil" method="post" action="/api/perfil" data-api="/api/perfil" data-metodo="PATCH">
<fieldset class="grupo"><legend>Datos públicos</legend>
<p class="fine">Estos datos pueden aparecer en tus anuncios.</p>
${campoPerfil({ id: 'nombreVisible', etiqueta: 'Nombre visible', ayuda: 'Cómo te verán las personas interesadas.', valor: publico.nombreVisible ?? '', atributos: ' minlength="2" maxlength="80" autocomplete="organization" required' })}
${campoPerfil({ id: 'tipo', etiqueta: 'Tipo de perfil', control: 'select', valor: opciones, atributos: ' required' })}
${campoPerfil({ id: 'descripcionPublica', etiqueta: 'Descripción pública', ayuda: 'Opcional. Hasta 500 caracteres.', control: 'area', valor: publico.descripcionPublica ?? '' })}
</fieldset>
<fieldset class="grupo"><legend>Datos privados de contacto</legend>
<p class="fine">No se muestran al público: solo se usan para que te contacten sobre tus casas.</p>
${campoPerfil({ id: 'contactoCorreo', etiqueta: 'Correo de contacto', ayuda: 'Opcional. Si lo dejas vacío se usa el correo de tu cuenta.', valor: privado.contactoCorreo ?? '', tipo: 'email', atributos: ' maxlength="254" autocomplete="email"' })}
${campoPerfil({ id: 'contactoMovil', etiqueta: 'Móvil de contacto', ayuda: 'Opcional. Con código de país, por ejemplo +503 7000 0000.', valor: privado.contactoMovil ?? '', tipo: 'tel', atributos: ' maxlength="36" autocomplete="tel"' })}
</fieldset>
<button class="button primary" type="submit" id="perfil-submit">Guardar perfil</button>
<p id="perfil-msg" role="status" aria-live="polite"></p>
</form>
<noscript><p>Activa JavaScript para guardar tu perfil.</p></noscript></section>
<section class="card" aria-labelledby="titulo-casas"><h3 id="titulo-casas">Tus casas</h3>
${inventarioPrivado(inventario, csrfToken)}
<p><a href="/publicar">Publicar una casa</a></p></section>
${bandeja ? bandejaPrivada(bandeja, csrfToken) : ''}
${premium ? panelPremium(premium, csrfToken) : ''}
</div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Panel del anunciante</span></footer>
</body></html>`;
}

function campoPublicar({ id, etiqueta, ayuda, control, valor = '', tipo = 'text', atributos = '' }) {
  return `<label class="field" for="publicar-${id}">${esc(etiqueta)}
${control === 'area'
    ? `<textarea id="publicar-${id}" name="${id}" rows="4" aria-describedby="publicar-error-${id}"${atributos}>${esc(valor)}</textarea>`
    : control === 'select'
      ? `<select id="publicar-${id}" name="${id}" aria-describedby="publicar-error-${id}"${atributos}>${valor}</select>`
      : `<input id="publicar-${id}" name="${id}" type="${tipo}" value="${esc(valor)}" aria-describedby="publicar-error-${id}"${atributos}>`}
${ayuda ? `<span class="fine">${esc(ayuda)}</span>` : ''}</label>
<p class="field-error" id="publicar-error-${id}" role="status"></p>`;
}

// T-017: el formulario solo pide la ubicación aproximada y las características comparables.
// La dirección exacta y las coordenadas no existen como campos: el servidor las rechaza si
// llegan en el cuerpo. Las listas salen de la fuente territorial versionada.
function opcionesUbicacion() {
  const departamentos = '<option value="">Selecciona un departamento</option>'
    + DEPARTAMENTOS_SV.map(departamento =>
      `<option value="${esc(departamento.nombre)}">${esc(departamento.nombre)}</option>`).join('');
  const municipios = '<option value="">Selecciona un municipio</option>'
    + DEPARTAMENTOS_SV.map(departamento =>
      `<optgroup label="${esc(departamento.nombre)}" data-departamento="${esc(departamento.nombre)}">`
      + departamento.municipios.map(municipio =>
        `<option value="${esc(municipio)}" data-departamento="${esc(departamento.nombre)}">${esc(municipio)}</option>`).join('')
      + '</optgroup>').join('');
  return { departamentos, municipios };
}

// T-016: formulario de venta y alquiler. La cuenta llega resuelta desde la sesión y el token
// CSRF se deriva de la cookie; el anuncio se guarda como borrador privado en POST /api/casas.
// El importe y la vista previa comparten el formato monetario de public/moneda.js, que el
// navegador importa para actualizar la vista previa mientras se escribe.
export function publicarPage({ house, origin, usuario, csrfToken = '', borrador = null, limitesCarga = null }) {
  const preview = house.demostracion ? 'Demostración · ' : '';
  const inicial = borrador ? borrador.operacion : OPERACIONES[0];
  const api = borrador ? `/api/casas/${encodeURIComponent(borrador.casaId)}` : '/api/casas';
  const operaciones = OPERACIONES.map(valor =>
    `<label><input type="radio" name="operacion" value="${valor}"${valor === inicial ? ' checked' : ''}> ${esc(etiquetaOperacion(valor))} · ${esc(etiquetaUnidad(valor))}</label>`
  ).join('');
  const { departamentos, municipios } = opcionesUbicacion();
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}Publicar una casa · Casa Abierta</title>
<meta name="description" content="Formulario privado para anunciar una casa en venta o alquiler en Casa Abierta.">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"><script type="module" src="/publicar.js"></script><script type="module" src="/galeria.js"></script><script type="module" src="/carga-video.js"></script>
${borrador ? '<script type="module" src="/ambientes.js"></script>' : ''}</head><body>
<a class="skip" href="#publicar-formulario">Ir al formulario de publicación</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/mis-propiedades">Mis propiedades</a><a href="/publicar" aria-current="page">Publicar</a></nav></div></header>
<main class="contact" id="publicar"><div class="wrap panel">
<div class="contact-copy"><p class="kicker">${house.demostracion ? 'Demostración · ' : ''}Publicar una casa</p>
<h2>Elige la operación y el importe.</h2>
<p>Indica si vendes la casa o la alquilas y escribe el importe en dólares. En la venta se guarda el importe total y en el alquiler la renta mensual.</p>
<p class="fine">${house.demostracion
    ? 'Esta es una ficha de demostración: usa datos ficticios.'
    : `La casa se guarda como borrador privado de tu cuenta (${esc(usuario?.rol || 'anunciante')}) hasta que la envíes a revisión.`}</p>
<p><a href="/mis-propiedades">Volver a mis propiedades</a>${borrador ? ` · <a href="/mis-propiedades/${encodeURIComponent(borrador.casaId)}/previsualizar">Previsualizar borrador</a>` : ""}</p></div>
<div class="panel-cards">
<section class="card" aria-labelledby="titulo-anuncio"><h3 id="titulo-anuncio">Datos del anuncio</h3>
<form id="publicar-formulario" method="post" action="${api}" data-api="${api}" data-csrf="${esc(csrfToken)}"${borrador ? ` data-borrador="${esc(JSON.stringify(borrador))}"` : ''}>
<fieldset class="modes" aria-describedby="publicar-error-operacion"><legend>¿Qué ofreces?</legend>
${operaciones}</fieldset>
<p class="field-error" id="publicar-error-operacion" role="status"></p>
<fieldset class="grupo"><legend>Anuncio</legend>
${campoPublicar({ id: 'titulo', etiqueta: 'Título', ayuda: 'Entre 1 y 120 caracteres.', atributos: ' required maxlength="120" autocomplete="off"' })}
${campoPublicar({ id: 'descripcion', etiqueta: 'Descripción', ayuda: 'Opcional. Hasta 10000 caracteres.', control: 'area', atributos: ' maxlength="10000"' })}
${campoPublicar({ id: 'importe', etiqueta: 'Importe en dólares', ayuda: 'Escribe el importe con punto decimal y hasta dos decimales, por ejemplo 1250.50.', tipo: 'text', atributos: `${borrador ? '' : ' required'} inputmode="decimal" autocomplete="off"` })}
</fieldset>
<fieldset class="grupo"><legend>Ubicación aproximada</legend>
<p class="fine">Solo se publica la ubicación aproximada. No escribas la dirección exacta ni coordenadas.</p>
${campoPublicar({ id: 'departamento', etiqueta: 'Departamento', control: 'select', valor: departamentos, ayuda: 'Elige uno de los 14 departamentos.' })}
${campoPublicar({ id: 'municipio', etiqueta: 'Municipio', control: 'select', valor: municipios, ayuda: 'Elige un municipio del departamento seleccionado.' })}
${campoPublicar({ id: 'zona', etiqueta: 'Zona aproximada', ayuda: 'Hasta 120 caracteres: colonia, barrio o sector, sin la dirección exacta.', atributos: ' maxlength="120" autocomplete="off"' })}
</fieldset>
<fieldset class="grupo"><legend>Características</legend>
<p class="fine">Deja vacío lo que aún no sepas. El cero es un dato informado: si no hay parqueos, escribe 0.</p>
${campoPublicar({ id: 'dormitorios', etiqueta: 'Dormitorios', ayuda: 'Número entero entre 0 y 99.', atributos: ' inputmode="numeric" autocomplete="off"' })}
${campoPublicar({ id: 'banos', etiqueta: 'Baños', ayuda: 'Número entero entre 0 y 99.', atributos: ' inputmode="numeric" autocomplete="off"' })}
${campoPublicar({ id: 'parqueos', etiqueta: 'Parqueos', ayuda: 'Número entero entre 0 y 99. Escribe 0 si no tiene.', atributos: ' inputmode="numeric" autocomplete="off"' })}
${campoPublicar({ id: 'areaTerrenoM2', etiqueta: 'Superficie de terreno en metros cuadrados', ayuda: 'Mayor que cero y con hasta dos decimales, por ejemplo 120.50.', atributos: ' inputmode="decimal" autocomplete="off"' })}
${campoPublicar({ id: 'areaConstruccionM2', etiqueta: 'Superficie de construcción en metros cuadrados', ayuda: 'Mayor que cero y con hasta dos decimales, por ejemplo 85.75.', atributos: ' inputmode="decimal" autocomplete="off"' })}
</fieldset>
<button class="button primary" type="submit" id="publicar-submit">Guardar borrador</button>
<p id="publicar-msg" role="status" aria-live="polite"></p>
</form>
<noscript><p>Activa JavaScript para guardar la casa.</p></noscript>
${borrador ? `<section id="galeria-fotos" data-casa="${esc(borrador.casaId)}"
  data-version="${esc(borrador.versionId)}" data-csrf="${esc(csrfToken)}">
<h3>Fotos de la casa</h3><p>JPG, PNG o WebP. Hasta 12 MB por foto.</p>
<label>Elegir fotos <input id="galeria-archivos" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
<ol id="galeria-lista"></ol><p id="galeria-mensaje" role="status" aria-live="polite"></p></section><section id="carga-video" data-casa="${esc(borrador.casaId)}" data-version="${esc(borrador.versionId)}" data-csrf="${esc(csrfToken)}">
<h3>Video del anuncio</h3><p>MP4, MOV o WebM, hasta ${limitesCarga.videoBytes / 1048576} MiB y ${limitesCarga.videoSegundos / 60} minutos. Se permiten ${limitesCarga.simultaneas} cargas simultáneas por cuenta.</p>
<label>Proyección <select id="video-tipo"><option value="video">Video convencional</option><option value="video360">Video 360°</option></select></label>
<label>Seleccionar video <input id="video-archivo" type="file" accept=".mp4,.mov,.webm" disabled></label>
<p id="video-estado" role="status" aria-live="polite"></p>
<progress id="video-progreso" value="0" max="1" aria-label="Bytes transferidos" hidden></progress>
<div id="video-acciones"></div><div id="video-vista"></div></section>` : ''}</section>
${borrador ? editarAmbientes(borrador, csrfToken) : ''}
<section class="card" aria-labelledby="titulo-previa"><h3 id="titulo-previa">Vista previa del anuncio</h3>
<p class="kicker" id="previa-operacion">${esc(etiquetaOperacion(inicial))}</p>
<p class="precio" id="previa-importe">—</p>
<p class="fine" id="previa-unidad">${esc(etiquetaUnidad(inicial))}</p>
<p id="previa-titulo">Título de tu anuncio</p>
<p id="previa-descripcion"></p>
<p class="fine" id="previa-ubicacion"></p>
<p class="fine" id="previa-caracteristicas"></p>
</section>
</div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Publicar una casa</span></footer>
</body></html>`;
}

function editarAmbientes(borrador, csrfToken) {
  const ruta = '/api/casas/' + encodeURIComponent(borrador.casaId)
    + '/versiones/' + encodeURIComponent(borrador.versionId) + '/ambientes';
  return `<section class="card" id="ambientes">
  <h3>Ambientes del recorrido 360°</h3>
  <p>Marca el tiempo y la orientación inicial de cada ambiente. Puedes enlazarlo con otros ambientes de este borrador.</p>
  <button class="button light" type="button" data-actualizar-escenas>Actualizar videos listos</button>
  <video data-previsualizar-escena aria-label="Vista privada del video 360°" controls playsinline preload="metadata" hidden></video>
  <form data-editor-ambientes action="${esc(ruta)}" data-version="${esc(borrador.versionId)}" data-csrf="${esc(csrfToken)}">
    <div data-lista-ambientes></div>
    <button class="button light" type="button" data-agregar-ambiente disabled>Añadir ambiente</button>
    <button class="button primary" type="submit" disabled>Guardar ambientes</button>
    <p role="status"></p>
  </form>
  <template data-plantilla-ambiente><fieldset class="grupo">
    <legend>Ambiente</legend>
    <label class="field">Nombre<input name="nombre" required minlength="2" maxlength="80"></label>
    <label class="field">Video 360°<select name="recursoId" required></select></label>
    <div class="controles-360">
      <button type="button" data-ver-escena>Ver video</button>
      <button type="button" data-marcar-tiempo>Marcar tiempo actual</button>
    </div>
    <label class="field">Tiempo (ms)<input name="tiempoMs" type="number" min="0" step="1" required></label>
    <label class="field">Rumbo (°)<input name="rumbo" type="number" min="-180" max="180" step="0.1" required></label>
    <label class="field">Inclinación (°)<input name="inclinacion" type="number" min="-84" max="84" step="0.1" required></label>
    <label class="field">Enlazar con<select name="destinos" multiple></select></label>
    <button type="button" data-quitar-ambiente>Quitar ambiente</button>
  </fieldset></template>
  </section>`;
}

function cuentaPage({title, kicker, heading, copy, form, origin}) {
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Casa Abierta</title>
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/casa.css"><script type="module" src="/cuenta.js"></script></head><body>
<a class="skip" href="#cuenta-form">Ir al formulario</a>
<header><div class="wrap top"><a class="brand" href="/"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación"><a href="/">Inicio</a><a href="/registro">Registro</a></nav></div></header>
<main class="contact" id="cuenta-form"><div class="wrap contact-grid">
<div class="contact-copy"><p class="kicker">${esc(kicker)}</p><h2>${esc(heading)}</h2>
<p>${esc(copy)}</p></div>
<div class="card">${form}
<noscript><p>Activa JavaScript para completar este paso.</p></noscript>
</div>
</div></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(origin)} · Cuenta</span></footer>
</body></html>`;
}

export function verificacionPage({house, origin, token = ''}) {
  const conToken = typeof token === 'string' && token.length > 0;
  const form = conToken
    ? `<form id="verificacion" method="post" action="/api/verificacion/confirmar" data-api="/api/verificacion/confirmar" data-limpiar="1">
<input type="hidden" name="token" value="${esc(token)}">
<button class="button primary" type="submit">Confirmar mi correo</button>
<p id="cuenta-msg" role="status" aria-live="polite"></p>
</form>`
    : `<form id="verificacion" method="post" action="/api/verificacion/solicitar" data-api="/api/verificacion/solicitar">
<label class="field">Correo electrónico<input type="email" name="correo" autocomplete="email" required maxlength="254" placeholder="persona@ejemplo.test"></label>
<button class="button primary" type="submit">Enviar enlace de verificación</button>
<p id="cuenta-msg" role="status" aria-live="polite"></p>
</form>`;
  return cuentaPage({
    title: 'Verificar correo',
    kicker: house.demostracion ? 'Demostración · Verificación' : 'Verificación',
    heading: conToken ? 'Confirma tu correo electrónico.' : 'Pide un enlace para verificar tu correo.',
    copy: conToken
      ? 'Este paso confirma el correo de tu cuenta. El enlace solo funciona una vez y caduca a las 24 horas.'
      : 'Escribe el correo de tu cuenta y te enviaremos un enlace si está registrado.',
    form,
    origin
  });
}

export function recuperacionPage({house, origin, token = ''}) {
  const conToken = typeof token === 'string' && token.length > 0;
  const form = conToken
    ? `<form id="recuperacion" method="post" action="/api/recuperacion/confirmar" data-api="/api/recuperacion/confirmar" data-limpiar="1">
<input type="hidden" name="token" value="${esc(token)}">
<label class="field">Nueva contraseña<input type="password" name="contrasena" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="Mínimo 8 caracteres"></label>
<button class="button primary" type="submit">Guardar nueva contraseña</button>
<p id="cuenta-msg" role="status" aria-live="polite"></p>
</form>`
    : `<form id="recuperacion" method="post" action="/api/recuperacion/solicitar" data-api="/api/recuperacion/solicitar">
<label class="field">Correo electrónico<input type="email" name="correo" autocomplete="email" required maxlength="254" placeholder="persona@ejemplo.test"></label>
<button class="button primary" type="submit">Enviar enlace de recuperación</button>
<p id="cuenta-msg" role="status" aria-live="polite"></p>
</form>`;
  return cuentaPage({
    title: 'Recuperar contraseña',
    kicker: house.demostracion ? 'Demostración · Recuperación' : 'Recuperación',
    heading: conToken ? 'Elige una nueva contraseña.' : 'Recupera el acceso a tu cuenta.',
    copy: conToken
      ? 'Al guardar la nueva contraseña se cerrarán las sesiones anteriores. El enlace solo funciona una vez y caduca a la hora.'
      : 'Escribe el correo de tu cuenta y te enviaremos un enlace si está registrado.',
    form,
    origin
  });
}

export function formularioContacto(house, privacy = '', agenda = true, destino = '/api/solicitudes') {
  return `<div class="card"><form id="lead" method="post" action="${esc(destino)}">${agenda ? `<fieldset class="modes"><legend>¿Cómo prefieres continuar?</legend>
<label><input type="radio" name="tipo" value="contacto" checked> Que me contacten</label><label><input type="radio" name="tipo" value="visita"> Agendar visita</label></fieldset>
<div id="slotbox" hidden><label class="field">Horario en El Salvador<select name="horario" id="horario"><option value="">Selecciona un horario</option></select></label>
<p class="fine" id="slot-info" role="status">Visitas de ${house.visitas.duracionMin} minutos.</p></div>` : '<input type="hidden" name="tipo" value="contacto">' }
<label class="field">Nombre<input name="nombre" autocomplete="name" required minlength="2" maxlength="100" placeholder="Tu nombre"></label>
<label class="field">Correo electrónico<input type="email" name="correo" autocomplete="email" required maxlength="254" placeholder="tu@correo.com"></label>
<label class="field">Móvil con código de país<input type="tel" name="movil" autocomplete="tel" required maxlength="36" placeholder="+503 7000 0000"></label>
<label class="trap" aria-hidden="true">Empresa<input name="empresa" autocomplete="off" tabindex="-1"></label>
<label class="agree"><input type="checkbox" name="autorizo" required value="${consentVersion}"><span>${esc(consentText(house))}</span></label>
<details class="privacy"><summary>Uso de mis datos</summary><p>El propietario recibe tu solicitud y el canal por el que llegaste.${privacy}</p></details>
<button class="button primary" type="submit" id="submit">Solicitar contacto <span aria-hidden="true">↗</span></button>
<p id="form-msg" role="alert"></p></form>
<div id="success" tabindex="-1" hidden><p class="kicker">Tu solicitud</p><h3 id="thanks"></h3><p id="receipt"></p><div id="calendar"></div><button class="text-button" type="button" id="again">Volver al formulario</button></div>
<noscript><p>Activa JavaScript para reservar o registrar tus datos.${house.correoContacto?' También puedes escribir a '+esc(house.correoContacto)+'.':''}</p></noscript></div>`;
}

export function page({house,origin, accesoCatalogo = false}) {
  const title = esc(house.titulo);
  const preview = house.demostracion ? 'Demostración · ' : '';
  const photo = esc(house.portada);
  const privacy = house.correoContacto ? ` Puedes consultar o solicitar la eliminación de tus datos en <a href="mailto:${esc(house.correoContacto)}">${esc(house.correoContacto)}</a>.` : ' En esta demostración usa datos ficticios.';
  const price = house.precioUSD ? new Intl.NumberFormat('es-SV',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(house.precioUSD) : '';
  return `<!doctype html><html lang="es-SV"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${preview}${title} · Casa Abierta</title><meta name="description" content="${esc(house.descripcion)}">
${house.demostracion ? '<meta name="robots" content="noindex,nofollow">' : ''}
<link rel="canonical" href="${esc(origin)}/"><meta property="og:type" content="website"><meta property="og:locale" content="es_LA">
<meta property="og:url" content="${esc(origin)}/"><meta property="og:title" content="${preview}${title}">
<meta property="og:description" content="${esc(house.descripcion)}"><meta property="og:image" content="${esc(origin + house.imagenSocial)}">
<meta property="og:image:alt" content="${preview}${title}"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#213d33"><link rel="stylesheet" href="/casa.css"><script type="module" src="/casa.js"></script></head><body>
<a class="skip" href="#visita">Ir a contacto y visitas</a>
<header><div class="wrap top"><a class="brand" href="#inicio"><i class="brand-mark" aria-hidden="true"></i>Casa Abierta</a>
<nav aria-label="Navegación">${accesoCatalogo ? '<a href="/catalogo">Catálogo</a>' : ''}<a href="#recorrido">Recorrido</a><a href="#visita">Visitas</a><button class="share" id="share" type="button">Compartir <span aria-hidden="true">↗</span></button></nav></div></header>
<main id="inicio"><section class="hero" aria-labelledby="title">
<img fetchpriority="high" class="hero-photo" src="${photo}" alt="${house.demostracion?'Interior de una casa de muestra':title}">
<div class="shade"></div><div class="wrap hero-inner">
<p class="hero-meta">${house.demostracion?'Casa de muestra':'Casa en venta'} <span></span> ${esc(house.zona)}</p>
<h1 id="title">${title}</h1><p class="hero-description">${esc(house.descripcion)}</p>
<div class="buttons"><a class="button light" href="#recorrido">Ver recorrido 360° <span aria-hidden="true">↓</span></a><a class="button outline-light" data-book href="#visita">Agendar una visita</a></div>
</div></section>
<div id="share-info" class="wrap" role="status"></div>
${price || house.detalles.length ? `<div class="wrap facts">${price?'<strong>'+esc(price)+'</strong>':''}${house.detalles.map(d=>'<span>'+esc(d)+'</span>').join('')}</div>`:''}
<section class="wrap tour-section" id="recorrido" aria-labelledby="tourtitle">
<div class="section-head"><div><p class="kicker">Recorrido virtual</p><h2 id="tourtitle">Mira a tu alrededor.</h2></div>
<p>Arrastra para mirar desde cada punto. También puedes abrir el recorrido en el navegador de tu Meta Quest.</p></div>
<div class="tour" id="tour" tabindex="-1">
<img id="backdrop" src="${esc(house.ambientes[0].foto)}" loading="lazy" alt="${esc(house.ambientes[0].nombre)}">
<canvas id="pano" aria-label="Panorama interactivo. Usa las flechas para mirar." tabindex="0" hidden></canvas>
<span class="scene-tag" id="scene-tag">${esc(house.ambientes[0].nombre)}</span>
<button class="launch" id="launch" type="button"><span aria-hidden="true">▷</span> Abrir en 360°</button>
<div class="tour-tools" id="tour-tools" hidden><button id="left" type="button" aria-label="Girar a la izquierda">←</button><button id="right" type="button" aria-label="Girar a la derecha">→</button><button id="reset-view" type="button">Centrar</button><button id="vr" type="button" hidden>Entrar en VR</button><button id="close-view" type="button">Cerrar</button></div></div>
<div class="scene-foot"><label>Ambiente <select id="scene">${house.ambientes.map((s,i)=>`<option value="${i}">${esc(s.nombre)}</option>`).join('')}</select></label><span id="tour-msg" role="status"></span></div>
</section>
<section class="contact" id="visita" aria-labelledby="visittitle"><div class="wrap contact-grid">
<div class="contact-copy"><p class="kicker">Contacto directo</p><h2 id="visittitle">Conócela en persona.</h2>
<p>Elige un horario o deja tus datos para que el propietario te contacte sobre esta casa.</p>
<p class="location">${esc(house.zona)}<br><small>El propietario comparte el punto de encuentro en privado.</small></p>
${house.demostracion?'<p class="demo-note">Ficha de demostración. Usa datos ficticios para probar el formulario y la agenda.</p>':''}</div>
${formularioContacto(house, privacy)}
</div></section></main><footer class="wrap"><span class="brand">Casa Abierta</span><span>${esc(house.zona)} · ${house.demostracion?'Demostración':'Venta directa'}</span></footer>
</body></html>`;
}

export function previsualizarPage({ borrador, responsables, medio, fotos = [], videos = [], ambientes = [], csrfToken }) {
  const id = encodeURIComponent(borrador.casaId);
  const dias = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const horarios = Array.from({ length: 4 }, (_, i) => `<fieldset><legend>Horario ${i + 1}</legend>
<label>Día <select name="dia"><option value="">Sin asignar</option>${dias.map((dia, n) =>
    `<option value="${n + 1}">${dia}</option>`).join('')}</select></label>
<label>Desde <input name="desde" type="time"></label><label>Hasta <input name="hasta" type="time"></label></fieldset>`).join('');
  return `<!doctype html><html lang="es-SV"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Vista previa · Casa Abierta</title><link rel="stylesheet" href="/casa.css">
<script type="module" src="/enviar.js"></script></head><body>
<main class="wrap panel"><p><a href="/mis-propiedades">Mis propiedades</a> · <a href="/mis-propiedades/${id}/editar">Editar borrador</a></p>
<h1>${esc(borrador.titulo)}</h1><p>${esc(borrador.descripcion)}</p>
<p>${esc(etiquetaOperacion(borrador.operacion))} · ${esc(formatearImporte(analizarImporte(borrador.importe).centavos, borrador.operacion) || 'Importe pendiente')}</p>
<p>${[borrador.departamento, borrador.municipio, borrador.zona].filter(Boolean).map(esc).join(' · ')}</p>
<dl>${[['Dormitorios', borrador.dormitorios], ['Baños', borrador.banos], ['Parqueos', borrador.parqueos],
    ['Terreno (m²)', borrador.areaTerrenoM2], ['Construcción (m²)', borrador.areaConstruccionM2]]
      .map(([titulo, valor]) => `<dt>${titulo}</dt><dd>${esc(valor ?? 'Pendiente')}</dd>`).join('')}</dl>
${medio && !fotos.length && !videos.length ? `<figure><img src="${esc(medio)}" alt="Foto de muestra"><figcaption>Medio ficticio de ensayo</figcaption></figure>` : fotos.length || videos.length ? '' : '<p>Agrega medios antes de enviar el anuncio.</p>'}
${fotos.length ? `<section><h2>Fotos del borrador</h2><ul>${fotos.map(foto =>
  `<li><img src="${esc(foto.url)}" alt="${esc(foto.nombre)}">${foto.portada ? ' · Portada' : ''}</li>`).join('')}</ul></section>` : ''}
${videos.map(fila => fila.vista?.guiado
  ? `<video src="${esc(fila.vista.guiado)}" controls playsinline preload="metadata"></video>`
  : `<p>${esc(fila.nombre)} · ${fila.procesamiento === 'requiere_revision' ? 'Proyección pendiente de revisión' : 'Procesamiento pendiente'}</p>`).join('')}
${ambientes.length ? `<section><h2>Ambientes del borrador</h2><ul>${ambientes.map(ambiente =>
  `<li>${esc(ambiente.nombre)} · ${esc(ambiente.tiempoMs / 1000)} s · rumbo ${esc(ambiente.rumbo)}° · inclinación ${esc(ambiente.inclinacion)}°</li>`).join('')}</ul></section>` : ''}
<section class="card"><h2>Enviar a revisión</h2>
<form id="enviar-revision" method="post" action="/api/casas/${id}/enviar"
  data-version="${esc(borrador.versionId)}" data-revision="${esc(borrador.revision)}" data-csrf="${esc(csrfToken)}">
<label class="field">Responsable <select name="responsableId" required><option value="">Elige un responsable</option>${responsables.map(r =>
    `<option value="${esc(r.id)}">${esc(r.nombre)}</option>`).join('')}</select></label>
<label class="field">Correo de contacto <input name="contacto" type="email" required maxlength="254"></label>
<h3>Horarios de visita (El Salvador)</h3>${horarios}
<p><label><input type="checkbox" name="anunciar" required> Tengo autorización para anunciar esta casa.</label></p>
<p><label><input type="checkbox" name="distribuirMedios" required> Tengo permiso para distribuir estos medios.</label></p>
<p><label><input type="checkbox" name="recibirContactos" required> Acepto recibir contactos sobre este anuncio.</label></p>
<button class="button primary" type="submit"${medio || fotos.length || videos.some(v => ['listo','requiere_revision'].includes(v.procesamiento)) ? '' : ' disabled'}>Enviar a revisión</button>
<p id="envio-msg" role="status" aria-live="polite"></p></form></section></main></body></html>`;
}

export function revisionPage({ revision, csrfToken }) {
  const { condiciones } = revision;
  const horarios = condiciones.horarios.map(h => '<li>Día ' + esc(h.dia) + ' · ' + esc(h.desde) + ' a ' + esc(h.hasta) + '</li>').join('');
  const controles = { responsable: 'Responsable', derechos: 'Derechos y autorizaciones', privacidad: 'Privacidad del texto',
    ubicacion: 'Ubicación aproximada', medios: 'Medios' };
  return `<!doctype html><html lang="es-SV"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Revisar anuncio · Casa Abierta</title><link rel="stylesheet" href="/casa.css">
<script type="module" src="/moderacion.js"></script></head><body><main class="wrap panel">
<p><a href="/admin">Volver a administración</a></p>
<h1>${esc(revision.titulo)}</h1><p>${esc(revision.descripcion)}</p>
<p>${esc(revision.departamento)} · ${esc(revision.municipio)} · ${esc(revision.zona)}</p>
<p>${esc(etiquetaOperacion(revision.operacion))} · ${esc(formatearImporte(Number(revision.importe), revision.operacion))}</p>
<p>Responsable: ${esc(condiciones.responsable.nombre)} · ${esc(condiciones.contacto)}</p>
<ul>${horarios}</ul>
<p>Autorizaciones registradas: ${Object.entries(condiciones.autorizaciones).filter(([, valor]) => valor === true).map(([campo]) => esc(campo)).join(', ')}</p>
${condiciones.medioMuestra === '/media/muestra/portada.jpg' ? '<img src="/media/muestra/portada.jpg" alt="Foto de muestra">' : ''}
${(condiciones.fotos || []).map(f => `<img width="240" src="/api/admin/revisiones/${encodeURIComponent(revision.versionId)}/fotos/${encodeURIComponent(f.id)}" alt="${f.portada ? 'Portada' : 'Foto del anuncio'}">`).join('')}
${(condiciones.videos || []).map(v => v.estado === 'listo'
  ? `<video src="/api/medios/${encodeURIComponent(v.id)}/vista/guiado" controls playsinline preload="metadata"></video>`
  : `<p>La proyección 360° no se pudo confirmar. Revisa las vistas y pide una corrección.</p>
<img width="240" src="/api/medios/${encodeURIComponent(v.id)}/vista/orientacion" alt="Orientación inicial">
<img width="240" src="/api/medios/${encodeURIComponent(v.id)}/vista/costura" alt="Costura del panorama">`).join('')}
${revision.decision ? `<p>Decisión: ${esc(revision.decision)} · ${esc(revision.motivo)}</p>` :
    `<form data-moderar method="post" action="/api/admin/revisiones/${encodeURIComponent(revision.versionId)}/decision"
  data-csrf="${esc(csrfToken)}" data-revision="${esc(revision.revision)}">
<label>Decisión <select name="decision"><option value="corregir">Pedir correcciones</option><option value="aprobar">Aprobar</option></select></label>
<label>Motivo <textarea name="motivo" required minlength="5" maxlength="500"></textarea></label>
<fieldset><legend>Comprobaciones para aprobar</legend>${Object.entries(controles).map(([campo, nombre]) =>
    `<label><input type="checkbox" name="${campo}"> ${nombre}</label>`).join('')}</fieldset>
<button type="submit">Guardar decisión</button><p role="status"></p></form>`}
</main></body></html>`;
}
