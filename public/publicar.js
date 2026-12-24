// Formulario de publicación de T-016 y T-017. Envía POST /api/casas con el token CSRF de la
// sesión y actualiza la vista previa con el mismo módulo monetario que usa el servidor
// (/moneda.js), de modo que el importe mostrado es el que se guarda. Ante un 422 se
// conservan las entradas y cada mensaje se asocia a su campo; el foco pasa al primer
// campo con problema para poder corregirlo con el teclado. La ubicación que se muestra es
// solo la aproximada: el formulario no tiene campos para la dirección exacta ni para
// coordenadas, y el servidor rechaza esos datos si llegan en el cuerpo.

import {
  analizarImporte,
  etiquetaOperacion,
  etiquetaUnidad,
  formatearImporte
} from '/moneda.js';

const CAMPOS = [
  'titulo', 'descripcion', 'operacion', 'importe',
  'departamento', 'municipio', 'zona',
  'dormitorios', 'banos', 'parqueos',
  'areaTerrenoM2', 'areaConstruccionM2'
];

const ETIQUETAS_CANTIDAD = [
  ['dormitorios', 'dormitorios'],
  ['banos', 'baños'],
  ['parqueos', 'parqueos']
];

const form = document.getElementById('publicar-formulario');
const mensaje = document.getElementById('publicar-msg');
const boton = form?.querySelector('button[type="submit"]');
const previaOperacion = document.getElementById('previa-operacion');
const previaImporte = document.getElementById('previa-importe');
const previaUnidad = document.getElementById('previa-unidad');
const previaTitulo = document.getElementById('previa-titulo');
const previaDescripcion = document.getElementById('previa-descripcion');
const previaUbicacion = document.getElementById('previa-ubicacion');
const previaCaracteristicas = document.getElementById('previa-caracteristicas');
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

// Muestra solo los municipios del departamento elegido. Es una ayuda de teclado: el
// servidor vuelve a validar la combinación contra la fuente territorial.
function filtrarMunicipios() {
  const departamento = control('departamento');
  const municipio = control('municipio');
  const opciones = municipio?.options;
  if (!departamento || typeof departamento.value !== 'string') return;
  if (!opciones || typeof opciones.length !== 'number') return;
  const elegido = departamento.value.trim();
  for (const opcion of opciones) {
    const dueno = opcion.dataset?.departamento ?? '';
    const visible = elegido === '' || dueno === elegido;
    opcion.disabled = !visible;
    opcion.hidden = !visible;
  }
  const seleccionada = municipio.selectedOptions?.[0];
  if (seleccionada && seleccionada.disabled) municipio.value = '';
}

function textoUbicacion() {
  return ['departamento', 'municipio', 'zona']
    .map(campo => entradaDe(campo).trim())
    .filter(parte => parte !== '')
    .join(' · ');
}

function textoCaracteristicas() {
  const partes = [];
  for (const [campo, etiqueta] of ETIQUETAS_CANTIDAD) {
    const valor = entradaDe(campo).trim();
    if (valor !== '') partes.push(`${valor} ${etiqueta}`);
  }
  for (const [campo, etiqueta] of [['areaTerrenoM2', 'terreno'], ['areaConstruccionM2', 'construcción']]) {
    const valor = entradaDe(campo).trim();
    if (valor !== '') partes.push(`${etiqueta} ${valor} m²`);
  }
  return partes.join(' · ');
}

function actualizarPrevia() {
  const operacion = entradaDe('operacion');
  const { centavos } = analizarImporte(entradaDe('importe'));
  if (previaOperacion) previaOperacion.textContent = etiquetaOperacion(operacion);
  if (previaUnidad) previaUnidad.textContent = etiquetaUnidad(operacion);
  if (previaImporte) previaImporte.textContent = formatearImporte(centavos ?? 0, operacion) || '—';
  if (previaTitulo) previaTitulo.textContent = entradaDe('titulo').trim() || TITULO_VACIO;
  if (previaDescripcion) previaDescripcion.textContent = entradaDe('descripcion').trim();
  filtrarMunicipios();
  if (previaUbicacion) previaUbicacion.textContent = textoUbicacion();
  if (previaCaracteristicas) previaCaracteristicas.textContent = textoCaracteristicas();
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
// aceptado por el servidor. Los campos pendientes no llegan en `valores` y quedan vacíos.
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
  const borrador = form.dataset?.borrador ? JSON.parse(form.dataset.borrador) : null;
  if (borrador) {
    window.addEventListener('borrador-revision', evento => {
      if (evento.detail.versionId === borrador.versionId) borrador.revision = evento.detail.revision;
    });
  }
  const capturar = () => Object.fromEntries(CAMPOS.map(campo => [campo, entradaDe(campo)]));
  if (borrador) aplicarValores(borrador);
  actualizarPrevia();
  let guardados = borrador ? capturar() : null;
  form.addEventListener('input', actualizarPrevia);
  form.addEventListener('change', actualizarPrevia);

  form.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (boton?.disabled) return;
    if (boton) boton.disabled = true;
    mensaje.textContent = 'Guardando…';
    limpiarAvisos();
    try {
      const entradas = borrador ? capturar() : Object.fromEntries(new FormData(form).entries());
      const cambios = borrador
        ? Object.fromEntries(Object.entries(entradas).filter(([campo, valor]) => guardados[campo] !== valor))
        : entradas;
      if (borrador && !Object.keys(cambios).length) {
        mensaje.textContent = 'No hay cambios por guardar.';
        return;
      }
      const datos = borrador ? { ...cambios, versionId: borrador.versionId, revision: borrador.revision } : cambios;
      const respuesta = await fetch(form.dataset.api || form.action, {
        method: borrador ? 'PATCH' : 'POST',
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
        if (!borrador) aplicarValores(resultado.valores, resultado.campos);
        mensaje.textContent = resultado.error || 'Revisa los datos de la casa.';
        actualizarPrevia();
        primero?.focus();
        return;
      }
      if (!respuesta.ok) {
        throw new Error(resultado.error || 'No se pudo guardar la casa. Intenta de nuevo.');
      }
      if (borrador) {
        borrador.revision = resultado.revision;
        window.dispatchEvent(new CustomEvent('borrador-revision', {
          detail: { versionId: borrador.versionId, revision: resultado.revision }
        }));
        guardados = entradas;
      } else {
        form.reset();
      }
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
