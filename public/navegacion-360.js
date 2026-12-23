import { radianes } from './mirada.js';
import { crearVisorVideo, liberarVideo, prepararVideo360 } from './visor-video.js';

export function proyectarPunto(punto, mirada, aspecto) {
  const azimut = radianes(punto.rumbo);
  const elevacion = radianes(punto.inclinacion);
  const x = Math.sin(azimut) * Math.cos(elevacion);
  const y = Math.sin(elevacion);
  const z = -Math.cos(azimut) * Math.cos(elevacion);
  const giroX = Math.cos(mirada.giro) * x + Math.sin(mirada.giro) * z;
  const giroZ = -Math.sin(mirada.giro) * x + Math.cos(mirada.giro) * z;
  const vistaY = Math.cos(mirada.inclinacion) * y + Math.sin(mirada.inclinacion) * giroZ;
  const vistaZ = -Math.sin(mirada.inclinacion) * y + Math.cos(mirada.inclinacion) * giroZ;
  if (vistaZ >= 0 || aspecto <= 0) return null;
  const mitad = Math.tan(radianes(mirada.campo) / 2);
  const px = giroX / (-vistaZ * mitad * aspecto);
  const py = vistaY / (-vistaZ * mitad);
  if (Math.abs(px) > 1 || Math.abs(py) > 1) return null;
  return { x: (px + 1) / 2, y: (1 - py) / 2 };
}

export function iniciarNavegacion360(panel, datos, { avisar, alFallar, obtenerFuente }) {
  const lienzo = panel.querySelector('canvas');
  const capa = panel.querySelector('[data-puntos-360]');
  const lista = panel.querySelector('[data-ambientes-360]');
  const titular = panel.querySelector('[data-ambiente-activo]');
  const escenas = new Map(datos.escenas.filter(escena => escena.tipo === 'video360')
    .map(escena => [escena.recursoId, escena]));
  const ambientes = new Map((datos.ambientes ?? []).map(ambiente => [ambiente.id, ambiente]));
  const puntos = new Map();
  let seleccionado;
  let salto;
  let cerrado = false;
  let fuenteActiva;
  let temporizador;

  function actualizarPuntos(mirada) {
    for (const [boton, enlace] of puntos) {
      const posicion = proyectarPunto(enlace, mirada, lienzo.clientWidth / lienzo.clientHeight);
      boton.hidden = !posicion;
      if (posicion) {
        boton.style.left = (100 * posicion.x) + '%';
        boton.style.top = (100 * posicion.y) + '%';
      }
    }
  }

  const visor = crearVisorVideo(panel, alFallar, actualizarPuntos);

  function botonDestino(destinoId, visual) {
    const boton = document.createElement('button');
    const nombre = ambientes.get(destinoId)?.nombre;
    boton.type = 'button';
    boton.textContent = nombre || 'Ambiente no disponible';
    if (visual) boton.setAttribute('aria-label', 'Punto hacia ' + boton.textContent);
    else boton.setAttribute('aria-label', 'Ir a ' + boton.textContent);
    boton.addEventListener('click', () => navegar(ambientes.get(destinoId)));
    return boton;
  }

  function mostrarAmbiente(ambiente) {
    titular.textContent = ambiente.nombre || 'Recorrido';
    puntos.clear();
    capa.replaceChildren();
    lista.replaceChildren();
    for (const enlace of ambiente.enlaces ?? []) {
      const visual = botonDestino(enlace.destinoId, true);
      visual.hidden = true;
      capa.append(visual);
      puntos.set(visual, enlace);
      lista.append(botonDestino(enlace.destinoId, false));
    }
    lista.hidden = !lista.childElementCount;
  }

  function programarRenovacion() {
    clearTimeout(temporizador);
    const vence = Date.parse(fuenteActiva?.venceEnUTC);
    if (!Number.isFinite(vence) || cerrado) return;
    const restante = vence - Date.now();
    const margen = Math.min(10000, Math.max(500, restante / 3));
    temporizador = setTimeout(renovar, Math.max(0, restante - margen));
  }

  async function renovar() {
    salto?.abort();
    const pendiente = new AbortController();
    salto = pendiente;
    let candidato;
    try {
      if (Date.parse(fuenteActiva.venceEnUTC) <= Date.now()) throw new Error('El enlace venció.');
      const escena = escenas.get(seleccionado.recursoId);
      const fuente = await obtenerFuente(escena, pendiente.signal);
      candidato = await prepararVideo360(fuente.url, Math.floor(visor.tiempoActual() * 1000), pendiente.signal);
      if (pendiente.signal.aborted) {
        liberarVideo(candidato);
        return;
      }
      visor.cambiar(candidato, seleccionado, { conservarMirada: true });
      fuenteActiva = fuente;
      programarRenovacion();
    } catch {
      if (candidato) liberarVideo(candidato);
      if (!pendiente.signal.aborted && !cerrado) alFallar('El permiso para el recorrido 360° cambió.');
    }
  }

  async function navegar(ambiente, inicial = false) {
    clearTimeout(temporizador);
    salto?.abort();
    const pendiente = new AbortController();
    salto = pendiente;
    const escena = escenas.get(ambiente?.recursoId);
    if (!escena) {
      avisar('El ambiente ya no está disponible.');
      programarRenovacion();
      return false;
    }
    avisar('Abriendo ' + (ambiente.nombre || 'el recorrido') + '…');
    let candidato;
    try {
      const fuente = await obtenerFuente(escena, pendiente.signal);
      if (pendiente.signal.aborted) return false;
      if (inicial && !ambiente.tiempoMs) {
        seleccionado = ambiente;
        mostrarAmbiente(ambiente);
        visor.abrir({ url: fuente.url, rumbo: ambiente.rumbo, inclinacion: ambiente.inclinacion });
      } else {
        candidato = await prepararVideo360(fuente.url, ambiente.tiempoMs ?? 0, pendiente.signal);
        if (pendiente.signal.aborted) {
          liberarVideo(candidato);
          return false;
        }
        visor.cambiar(candidato, ambiente, { reanudar: inicial ? false : undefined });
        candidato = undefined;
        seleccionado = ambiente;
        mostrarAmbiente(ambiente);
        visor.redibujar();
      }
      fuenteActiva = fuente;
      programarRenovacion();
      avisar('');
      if (!inicial) titular.focus({ preventScroll: true });
      return true;
    } catch (error) {
      if (candidato) liberarVideo(candidato);
      if (pendiente.signal.aborted || cerrado) return false;
      if (inicial) throw error;
      avisar('No se pudo abrir el destino. Sigue disponible ' + (seleccionado?.nombre || 'el recorrido actual') + '.');
      programarRenovacion();
      return false;
    }
  }

  return {
    abrir() {
      const primera = [...ambientes.values()].find(ambiente => escenas.has(ambiente.recursoId));
      return navegar(primera ?? { recursoId: escenas.keys().next().value, tiempoMs: 0 }, true);
    },
    cerrar() {
      cerrado = true;
      clearTimeout(temporizador);
      salto?.abort();
      visor.cerrar();
      capa.replaceChildren();
      lista.replaceChildren();
      puntos.clear();
      titular.textContent = '';
    }
  };
}
