import { huellaVideo, transmitir } from '/carga-reanudable.js';

const bloque = document.getElementById('carga-video');
if (bloque) {
  const { casa, version: versionId, csrf } = bloque.dataset;
  const archivo = document.getElementById('video-archivo');
  const tipo = document.getElementById('video-tipo');
  const aviso = document.getElementById('video-estado');
  const barra = document.getElementById('video-progreso');
  const acciones = document.getElementById('video-acciones');
  const vistas = document.getElementById('video-vista');
  let actual = null;
  let control = new AbortController();
  let timer;
  let abierto = true;
  let ocupado = false;

  async function api(url, method = 'GET', body, signal = control.signal) {
    const respuesta = await fetch(url, {
      method, signal,
      headers: { 'Content-Type':'application/json', 'X-CSRF-Token': csrf },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const datos = await respuesta.json();
    if (!respuesta.ok) throw new Error(datos.error || 'No se pudo confirmar la operación.');
    return datos;
  }

  function recurso() { return '/api/medios/' + encodeURIComponent(actual.medioId); }

  function boton(texto, tarea) {
    const elemento = document.createElement('button');
    elemento.type = 'button';
    elemento.textContent = texto;
    elemento.addEventListener('click', async () => {
      elemento.disabled = true;
      try { await tarea(); }
      catch (error) { if (abierto && error.name !== 'AbortError') aviso.textContent = error.message; }
      finally { elemento.disabled = false; }
    });
    return elemento;
  }

  function nuevaOperacion() {
    control.abort();
    control = new AbortController();
    clearTimeout(timer);
    return control.signal;
  }

  function mostrar() {
    clearTimeout(timer);
    acciones.replaceChildren();
    vistas.replaceChildren();
    archivo.disabled = ocupado;
    barra.hidden = true;
    if (!actual) {
      aviso.textContent = 'Selecciona un video para empezar.';
      return;
    }
    tipo.value = actual.tipo;
    const estados = { pendiente:'En cola', ejecutando:'Procesando video', listo:'Video listo',
      fallido:'Error de procesamiento', requiere_revision:'Proyección pendiente de revisión' };
    aviso.textContent = actual.estado === 'subiendo'
      ? 'Carga pendiente. Vuelve a elegir el mismo archivo: ' + actual.nombre
      : (estados[actual.procesamiento] || 'Video recibido') + ': ' + actual.nombre;
    if (actual.estado === 'subiendo' || actual.estado === 'cargado') {
      acciones.append(boton('Cancelar y reemplazar video', async () => {
        const id = recurso();
        const signal = nuevaOperacion();
        await api(id, 'DELETE', undefined, signal);
        actual = null;
        ocupado = false;
        mostrar();
      }));
    }
    if (actual.procesamiento === 'fallido' && actual.fallo === 'PROCESAMIENTO') {
      acciones.append(boton('Reintentar procesamiento', async () => {
        actual = await api(recurso() + '/reintentar', 'POST');
        mostrar();
      }));
    }
    if (actual.procesamiento === 'requiere_revision') {
      acciones.append(boton('Tratar como video convencional', async () => {
        actual = await api(recurso() + '/tipo', 'POST', { tipo: 'video' });
        mostrar();
      }));
    }
    for (const [nombre, url] of Object.entries(actual.vista || {})) {
      if (nombre === 'guiado') {
        const video = document.createElement('video');
        video.src = url;
        video.controls = true;
        video.playsInline = true;
        video.preload = 'metadata';
        if (actual.vista.portada) video.poster = actual.vista.portada;
        vistas.append(video);
      } else if (nombre !== 'portada') {
        const imagen = document.createElement('img');
        imagen.src = url;
        imagen.alt = nombre === 'costura' ? 'Vista de costura del panorama' : 'Orientación inicial del panorama';
        vistas.append(imagen);
      }
    }
    if (actual.estado === 'cargado' && !['fallido','listo','requiere_revision'].includes(actual.procesamiento)) {
      const signal = control.signal;
      const id = actual.medioId;
      timer = setTimeout(async () => {
        try {
          const respuesta = await api(recurso(), 'GET', undefined, signal);
          if (!abierto || signal.aborted || actual?.medioId !== id) return;
          actual = respuesta;
          mostrar();
        } catch (error) {
          if (abierto && !signal.aborted) {
            aviso.textContent = 'No se pudo consultar el progreso.';
            acciones.append(boton('Actualizar estado', async () => { actual = await api(recurso()); mostrar(); }));
          }
        }
      }, 3000);
    }
  }

  archivo.addEventListener('change', async () => {
    const elegido = archivo.files[0];
    archivo.value = '';
    if (!elegido || ocupado) return;
    if (!elegido.size || elegido.size > 200 * 1024 * 1024) {
      aviso.textContent = 'El video debe pesar entre 1 byte y 200 MB.';
      return;
    }
    if (actual && actual.estado !== 'subiendo') {
      aviso.textContent = 'Cancela el video actual antes de reemplazarlo.';
      return;
    }
    const signal = nuevaOperacion();
    ocupado = true;
    archivo.disabled = true;
    try {
      aviso.textContent = 'Comprobando el archivo…';
      const huella = await huellaVideo(elegido);
      if (signal.aborted) return;
      if (actual && (actual.huella !== huella || actual.bytes !== elegido.size)) {
        throw new Error('Selecciona el mismo archivo o cancela la carga anterior.');
      }
      if (!actual) actual = await api('/api/medios', 'POST', {
        casaId: casa, versionId, tipo: tipo.value, bytes: elegido.size, nombre: elegido.name, huella
      }, signal);
      if (signal.aborted) return;
      mostrar();
      barra.hidden = false;
      const id = actual.medioId;
      const resultado = await transmitir({
        archivo: elegido, estado: actual,
        api: (url, method, body) => api(url, method, body, signal),
        put: (url, body) => fetch(url, { method: 'PUT', body, signal }),
        informar: (hechos, total) => {
          barra.max = total; barra.value = hechos;
          aviso.textContent = 'Transferidos ' + hechos.toLocaleString() + ' de ' + total.toLocaleString() + ' bytes.';
        },
        confirmar: () => abierto && !signal.aborted && actual?.medioId === id
      });
      if (resultado && !signal.aborted) actual = resultado;
      if (!signal.aborted) mostrar();
    } catch (error) {
      if (!signal.aborted) {
        mostrar();
        aviso.textContent = error.message || 'Conexión interrumpida. Vuelve a elegir el mismo video.';
      }
    } finally {
      if (!signal.aborted) { ocupado = false; archivo.disabled = false; }
    }
  });

  window.addEventListener('pagehide', () => { abierto = false; nuevaOperacion(); });
  api('/api/medios?casaId=' + encodeURIComponent(casa)).then(({ videos }) => {
    if (!abierto) return;
    actual = videos.at(-1) ?? null;
    mostrar();
  }).catch(error => { if (abierto) aviso.textContent = error.message; });
}
