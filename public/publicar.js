// Formulario de publicación de T-016. Envía POST /api/casas con el token CSRF de la sesión
// y actualiza la vista previa con el mismo módulo monetario que usa el servidor
// (/moneda.js), de modo que el importe mostrado es el que se guarda. Ante un 422 se
// conservan las entradas y cada mensaje se asocia a su campo; el foco pasa al primer
// campo con problema para poder corregirlo con el teclado.

import {
  analizarImporte,
  etiquetaOperacion,
  etiquetaUnidad,
  formatearImporte
} from '/moneda.js';

const CAMPOS = ['titulo', 'descripcion', 'operacion', 'importe'];

const form = document.getElementById('publicar-formulario');
const mensaje = document.getElementById('publicar-msg');
const boton = form?.querySelector('button[type="submit"]');
const previaOperacion = document.getElementById('previa-operacion');
const previaImporte = document.getElementById('previa-importe');
const previaUnidad = document.getElementById('previa-unidad');
const previaTitulo = document.getElementById('previa-titulo');
const previaDescripcion = document.getElementById('previa-descripcion');
const TITULO_VACIO = 'Título de tu anuncio';

function control(nombre) {
  return form?.elements.namedItem(nombre) ?? null;
}

function avisoDe(nombre) {
  return document.getElementById('publicar-error-' + nombre);
}

function entradaDe(nombre) {
  const entrada = control(nombre);
  return entrada && typeof entrada.value === 'string' ? entrada.value : '';
}

// Un grupo de radios no es un elemento: el estado de error se marca en cada opción.
function marcarInvalido(entrada, invalido) {
  if (!entrada) return;
  const opciones = typeof entrada.setAttribute === 'function' ? [entrada] : [...entrada];
  for (const opcion of opciones) {
    if (invalido) opcion.setAttribute('aria-invalid', 'true');
    else opcion.removeAttribute('aria-invalid');
  }
}

// Devuelve el elemento que puede recibir el foco: el campo o la primera opción del grupo.
function elementoEnfocable(entrada) {
  if (!entrada) return null;
  return typeof entrada.focus === 'function' ? entrada : entrada[0] ?? null;
}

function actualizarPrevia() {
  const operacion = entradaDe('operacion');
  const { centavos } = analizarImporte(entradaDe('importe'));
  if (previaOperacion) previaOperacion.textContent = etiquetaOperacion(operacion);
  if (previaUnidad) previaUnidad.textContent = etiquetaUnidad(operacion);
  if (previaImporte) previaImporte.textContent = formatearImporte(centavos ?? 0, operacion) || '—';
  if (previaTitulo) previaTitulo.textContent = entradaDe('titulo').trim() || TITULO_VACIO;
  if (previaDescripcion) previaDescripcion.textContent = entradaDe('descripcion').trim();
}

function limpiarAvisos() {
  for (const nombre of CAMPOS) {
    const aviso = avisoDe(nombre);
    if (aviso) aviso.textContent = '';
    marcarInvalido(control(nombre), false);
  }
}

function mostrarAvisos(campos) {
  let primero = null;
  for (const nombre of CAMPOS) {
    const texto = campos?.[nombre] || '';
    const aviso = avisoDe(nombre);
    if (aviso) aviso.textContent = texto;
    const entrada = control(nombre);
    if (!entrada) continue;
    marcarInvalido(entrada, Boolean(texto));
    if (texto) primero ??= elementoEnfocable(entrada);
  }
  return primero;
}

// Un campo con mensaje conserva lo que la persona escribió; el resto vuelve al valor
// aceptado por el servidor.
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

if (form && mensaje) {
  actualizarPrevia();
  form.addEventListener('input', actualizarPrevia);
  form.addEventListener('change', actualizarPrevia);

  form.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (boton?.disabled) return;
    if (boton) boton.disabled = true;
    mensaje.textContent = 'Guardando…';
    limpiarAvisos();
    try {
      const datos = Object.fromEntries(new FormData(form).entries());
      const respuesta = await fetch(form.dataset.api || form.action, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': form.dataset.csrf || ''
        },
        body: JSON.stringify(datos)
      });
      const resultado = await leerJson(respuesta);
      if (respuesta.status === 422) {
        const primero = mostrarAvisos(resultado.campos);
        aplicarValores(resultado.valores, resultado.campos);
        mensaje.textContent = resultado.error || 'Revisa los datos de la casa.';
        actualizarPrevia();
        primero?.focus();
        return;
      }
      if (!respuesta.ok) {
        throw new Error(resultado.error || 'No se pudo guardar la casa. Intenta de nuevo.');
      }
      form.reset();
      actualizarPrevia();
      mensaje.textContent = `Guardamos tu casa como borrador privado (revisión ${resultado.revision}).`;
    } catch (error) {
      mensaje.textContent = error instanceof TypeError
        ? 'Se interrumpió la conexión. Intenta de nuevo.'
        : error.message;
    } finally {
      if (boton) boton.disabled = false;
    }
  });
}
