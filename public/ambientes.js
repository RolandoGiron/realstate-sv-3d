const editor = document.querySelector('[data-editor-ambientes]');
if (editor) {
  const panel = editor.closest('#ambientes');
  const lista = editor.querySelector('[data-lista-ambientes]');
  const agregar = editor.querySelector('[data-agregar-ambiente]');
  const guardar = editor.querySelector('[type=submit]');
  const aviso = editor.querySelector('[role=status]');
  const plantilla = panel.querySelector('template');
  const video = panel.querySelector('[data-previsualizar-escena]');
  const opciones = new Map();
  const filas = new Map();
  let revision;
  let escenaActual;
  let cargando = false;
  const campo = (fila, nombre) => fila.querySelector('[name=' + nombre + ']');

  function actualizarDestinos() {
    for (const [id, fila] of filas) {
      const select = campo(fila, 'destinos');
      const antes = new Set([...select.selectedOptions].map(opcion => opcion.value));
      select.replaceChildren(...Array.from(filas.entries())
        .filter(([otro]) => otro !== id)
        .map(([otro, elemento]) => new Option(campo(elemento, 'nombre').value || 'Ambiente sin nombre', otro, false, antes.has(otro))));
    }
  }

  function actualizarEscenas(fila, recursoId) {
    const select = campo(fila, 'recursoId');
    const anterior = recursoId ?? select.value;
    select.replaceChildren(new Option('Elige un video', ''), ...Array.from(opciones.values())
      .map(escena => new Option(escena.nombre, escena.id)));
    select.value = opciones.has(anterior) ? anterior : '';
    campo(fila, 'tiempoMs').max = opciones.has(select.value) ? opciones.get(select.value).duracionMs - 1 : '';
  }

  function crearFila(ambiente = {}) {
    const id = ambiente.id ?? crypto.randomUUID();
    const fila = plantilla.content.firstElementChild.cloneNode(true);
    fila.enlacesGuardados = ambiente.enlaces ?? [];
    for (const nombre of ['nombre', 'tiempoMs', 'rumbo', 'inclinacion']) {
      campo(fila, nombre).value = ambiente[nombre] ?? (nombre === 'nombre' ? '' : 0);
    }
    actualizarEscenas(fila, ambiente.recursoId);
    lista.append(fila);
    filas.set(id, fila);
    campo(fila, 'nombre').addEventListener('input', actualizarDestinos);
    campo(fila, 'recursoId').addEventListener('change', () => actualizarEscenas(fila));
    fila.querySelector('[data-quitar-ambiente]').addEventListener('click', () => {
      fila.remove();
      filas.delete(id);
      actualizarDestinos();
      agregar.disabled = !opciones.size || cargando;
      agregar.focus();
    });
    fila.querySelector('[data-ver-escena]').addEventListener('click', () => {
      const escena = opciones.get(campo(fila, 'recursoId').value);
      if (!escena) { aviso.textContent = 'Elige un video de este borrador.'; return; }
      escenaActual = escena.id;
      video.src = escena.url;
      video.hidden = false;
      video.addEventListener('loadedmetadata', () => {
        if (escenaActual === escena.id) video.currentTime = Number(campo(fila, 'tiempoMs').value) / 1000;
      }, { once: true });
      video.focus();
    });
    fila.querySelector('[data-marcar-tiempo]').addEventListener('click', () => {
      const recursoId = campo(fila, 'recursoId').value;
      if (!recursoId || escenaActual !== recursoId || video.readyState < 1) {
        aviso.textContent = 'Abre el video del ambiente para marcar el tiempo.';
        return;
      }
      campo(fila, 'tiempoMs').value = Math.min(Math.floor(video.currentTime * 1000), opciones.get(recursoId).duracionMs - 1);
      aviso.textContent = '';
    });
    return fila;
  }

  async function api(method, datos) {
    const respuesta = await fetch(editor.action, { method,
      ...(datos && { headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': editor.dataset.csrf },
        body: JSON.stringify(datos) })
    });
    const cuerpo = await respuesta.json();
    if (!respuesta.ok) throw new Error(cuerpo.error || 'No se pudieron cargar los ambientes.');
    return cuerpo;
  }

  async function cargar(primeraVez = false) {
    if (cargando) return;
    cargando = true;
    agregar.disabled = guardar.disabled = true;
    try {
      const datos = await api('GET');
      opciones.clear();
      datos.escenas.forEach(escena => opciones.set(escena.id, escena));
      if (primeraVez) {
        revision = datos.revision;
        for (const ambiente of datos.ambientes) crearFila(ambiente);
        actualizarDestinos();
        for (const fila of filas.values()) {
          const destinos = new Set(fila.enlacesGuardados.map(enlace => enlace.destinoId));
          for (const opcion of campo(fila, 'destinos').options) opcion.selected = destinos.has(opcion.value);
        }
      } else {
        for (const fila of filas.values()) actualizarEscenas(fila);
      }
      aviso.textContent = opciones.size ? '' : 'Sube un video 360° y espera hasta que esté listo.';
    } catch (error) {
      aviso.textContent = error.message;
    } finally {
      cargando = false;
      agregar.disabled = !opciones.size || filas.size >= 30;
      guardar.disabled = !revision;
    }
  }

  window.addEventListener('borrador-revision', evento => {
    if (evento.detail.versionId === editor.dataset.version) revision = evento.detail.revision;
  });
  panel.querySelector('[data-actualizar-escenas]').addEventListener('click', () => cargar(revision == null));
  agregar.addEventListener('click', () => {
    const fila = crearFila();
    actualizarDestinos();
    agregar.disabled = filas.size >= 30;
    campo(fila, 'nombre').focus();
  });
  editor.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (guardar.disabled || !editor.reportValidity()) return;
    guardar.disabled = true;
    const ambientes = Array.from(filas, ([id, fila]) => ({ id, nombre: campo(fila, 'nombre').value,
      recursoId: campo(fila, 'recursoId').value, tiempoMs: Number(campo(fila, 'tiempoMs').value),
      rumbo: Number(campo(fila, 'rumbo').value), inclinacion: Number(campo(fila, 'inclinacion').value),
      enlaces: [...campo(fila, 'destinos').selectedOptions].map(opcion =>
        fila.enlacesGuardados.find(enlace => enlace.destinoId === opcion.value) ?? { destinoId: opcion.value })
    }));
    try {
      const resultado = await api('PUT', { revision, ambientes });
      for (const ambiente of resultado.ambientes) filas.get(ambiente.id).enlacesGuardados = ambiente.enlaces;
      window.dispatchEvent(new CustomEvent('borrador-revision', {
        detail: { versionId: editor.dataset.version, revision: resultado.revision }
      }));
      aviso.textContent = 'Ambientes guardados.';
    } catch (error) {
      aviso.textContent = error.message;
    } finally {
      guardar.disabled = false;
    }
  });
  cargar(true);
}
