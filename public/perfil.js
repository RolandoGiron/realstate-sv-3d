// Panel del anunciante. El perfil se guarda con PATCH /api/perfil y la cuenta se resuelve
// en el servidor desde la sesión: aquí nunca se envía un identificador de cuenta.
// Ante un 422 se conservan los valores válidos que devuelve el servidor y cada mensaje
// se asocia a su campo; los campos con error conservan lo que la persona escribió.

const CAMPOS = ['tipo', 'nombreVisible', 'descripcionPublica', 'contactoCorreo', 'contactoMovil'];

const form = document.getElementById('perfil');
const mensaje = document.getElementById('perfil-msg');
const boton = form?.querySelector('button[type="submit"]');
const reenvio = document.getElementById('verificacion-reenvio');
const mensajeVerificacion = document.getElementById('verificacion-msg');
let tokenCsrf = null;

function control(nombre) {
  return form?.elements.namedItem(nombre) ?? null;
}

function avisoDe(nombre) {
  return document.getElementById('perfil-error-' + nombre);
}

function limpiarAvisos() {
  for (const nombre of CAMPOS) {
    const aviso = avisoDe(nombre);
    if (aviso) aviso.textContent = '';
    control(nombre)?.removeAttribute('aria-invalid');
  }
}

function mostrarAvisos(campos) {
  for (const nombre of CAMPOS) {
    const texto = campos?.[nombre] || '';
    const aviso = avisoDe(nombre);
    if (aviso) aviso.textContent = texto;
    const entrada = control(nombre);
    if (!entrada) continue;
    if (texto) entrada.setAttribute('aria-invalid', 'true');
    else entrada.removeAttribute('aria-invalid');
  }
}

// Solo se sobrescriben los campos sin error: un campo con mensaje conserva la entrada
// para que la persona pueda corregirla sin volver a escribirla.
function aplicarValores(valores, campos = {}) {
  if (!valores) return;
  for (const nombre of CAMPOS) {
    if (campos?.[nombre]) continue;
    const entrada = control(nombre);
    if (!entrada || !Object.hasOwn(valores, nombre)) continue;
    const valor = valores[nombre];
    entrada.value = valor === null || valor === undefined ? '' : String(valor);
  }
}

async function leerJson(respuesta) {
  try { return await respuesta.json(); } catch { return {}; }
}

async function cargarToken() {
  const respuesta = await fetch('/api/perfil', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' }
  });
  const datos = await leerJson(respuesta);
  tokenCsrf = typeof datos.csrfToken === 'string' ? datos.csrfToken : null;
  return respuesta.ok ? datos.perfil ?? null : null;
}

if (form && mensaje) {
  // La vista ya trae los valores del servidor; esta lectura solo aporta el token CSRF.
  cargarToken().catch(() => {});

  form.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (boton?.disabled || !form.reportValidity()) return;
    if (boton) boton.disabled = true;
    mensaje.textContent = 'Guardando…';
    limpiarAvisos();
    try {
      if (!tokenCsrf) await cargarToken();
      const datos = Object.fromEntries(new FormData(form).entries());
      const respuesta = await fetch(form.dataset.api || form.action, {
        method: form.dataset.metodo || 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': tokenCsrf || ''
        },
        body: JSON.stringify(datos)
      });
      const resultado = await leerJson(respuesta);
      if (respuesta.status === 422) {
        mostrarAvisos(resultado.campos);
        aplicarValores(resultado.valores, resultado.campos);
        mensaje.textContent = resultado.error || 'Revisa los datos del perfil.';
        return;
      }
      if (!respuesta.ok) {
        throw new Error(resultado.error || 'No se pudo guardar el perfil. Intenta de nuevo.');
      }
      const guardado = resultado.perfil ?? {};
      aplicarValores({ ...(guardado.publico ?? {}), ...(guardado.privado ?? {}) });
      mensaje.textContent = resultado.mensaje || 'Perfil guardado.';
    } catch (error) {
      mensaje.textContent = error instanceof TypeError
        ? 'Se interrumpió la conexión. Intenta de nuevo.'
        : error.message;
    } finally {
      if (boton) boton.disabled = false;
    }
  });
}

if (reenvio && mensajeVerificacion) {
  const botonVerificacion = reenvio.querySelector('button[type="submit"]');
  reenvio.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (botonVerificacion?.disabled) return;
    if (botonVerificacion) botonVerificacion.disabled = true;
    mensajeVerificacion.textContent = 'Enviando…';
    try {
      const datos = Object.fromEntries(new FormData(reenvio).entries());
      const respuesta = await fetch(reenvio.dataset.api || reenvio.action, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(datos)
      });
      const resultado = await leerJson(respuesta);
      if (!respuesta.ok) {
        throw new Error(resultado.error || 'No se pudo enviar el correo. Intenta de nuevo.');
      }
      mensajeVerificacion.textContent = resultado.mensaje || 'Solicitud recibida.';
    } catch (error) {
      mensajeVerificacion.textContent = error instanceof TypeError
        ? 'Se interrumpió la conexión. Intenta de nuevo.'
        : error.message;
    } finally {
      if (botonVerificacion) botonVerificacion.disabled = false;
    }
  });
}
