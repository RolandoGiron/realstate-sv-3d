const galeria = document.getElementById('galeria-fotos');

if (galeria) {
  const selector = document.getElementById('galeria-archivos');
  const lista = document.getElementById('galeria-lista');
  const mensaje = document.getElementById('galeria-mensaje');
  const { casa, version: versionId, csrf } = galeria.dataset;
  const ruta = '/api/casas/' + encodeURIComponent(casa) + '/galeria';
  let fotos = [];
  let ocupado = false;

  async function api(url, method = 'GET', cuerpo) {
    const respuesta = await fetch(url, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
    const datos = await respuesta.json();
    if (!respuesta.ok) throw new Error(datos.error || 'No se pudo guardar la galería.');
    return datos;
  }

  async function operar(tarea) {
    if (ocupado) return;
    ocupado = true;
    selector.disabled = true;
    lista.querySelectorAll('button').forEach(boton => { boton.disabled = true; });
    try {
      await tarea();
      mensaje.textContent = 'Galería guardada.';
    } catch (error) {
      mensaje.textContent = error.message || 'No se pudo completar el cambio.';
    } finally {
      ocupado = false;
      selector.disabled = false;
      mostrar();
    }
  }

  function boton(texto, foto, ejecutar, disabled = false) {
    const elemento = document.createElement('button');
    elemento.type = 'button';
    elemento.textContent = texto;
    elemento.setAttribute('aria-label', texto + ': ' + foto.nombre);
    elemento.disabled = disabled;
    elemento.addEventListener('click', () => operar(ejecutar));
    return elemento;
  }

  async function cambiar(ids, portada = fotos.find(foto => foto.portada)?.id) {
    const { fotos: nuevas } = await api(ruta, 'PATCH', {
      versionId, fotos: ids, portada: ids.includes(portada) ? portada : null
    });
    fotos = nuevas;
  }

  function mostrar() {
    lista.replaceChildren(...fotos.map((foto, i) => {
      const item = document.createElement('li');
      const imagen = document.createElement('img');
      imagen.src = foto.url;
      imagen.alt = foto.nombre;
      imagen.width = 160;
      const texto = document.createElement('p');
      texto.textContent = foto.nombre + (foto.portada ? ' · Portada' : '');
      const mover = delta => {
        const ids = fotos.map(f => f.id);
        [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]];
        return cambiar(ids);
      };
      item.append(imagen, texto,
        boton('Subir en el orden', foto, () => mover(-1), i === 0),
        boton('Bajar en el orden', foto, () => mover(1), i === fotos.length - 1),
        boton('Usar como portada', foto, () => cambiar(fotos.map(f => f.id), foto.id), foto.portada),
        boton('Retirar foto', foto, () => cambiar(fotos.filter(f => f.id !== foto.id).map(f => f.id)))
      );
      return item;
    }));
  }

  async function cargar(archivo) {
    const carga = await api('/api/medios', 'POST', {
      casaId: casa, versionId, tipo: 'foto', nombre: archivo.name, bytes: archivo.size
    });
    const recurso = '/api/medios/' + encodeURIComponent(carga.medioId);
    try {
      let offset = 0;
      for (const parte of carga.partes) {
        const subida = await fetch(parte.url, { method: 'PUT', body: archivo.slice(offset, offset + parte.bytes) });
        if (!subida.ok) throw new Error('Se interrumpió la carga de ' + archivo.name + '.');
        offset += parte.bytes;
      }
      await api(recurso + '/finalizar', 'POST');
    } catch (error) {
      await api(recurso, 'DELETE').catch(() => {});
      throw error;
    }
    try {
      const resultado = await api(ruta, 'POST', { versionId, medioId: carga.medioId });
      fotos = resultado.fotos;
    } catch (error) {
      await api(recurso, 'DELETE').catch(() => {});
      throw error;
    }
  }

  selector.addEventListener('change', () => {
    const archivos = [...selector.files];
    selector.value = '';
    operar(async () => {
      for (const archivo of archivos) {
        mensaje.textContent = 'Subiendo y optimizando ' + archivo.name + '…';
        await cargar(archivo);
      }
    });
  });

  selector.disabled = true;
  api(ruta).then(datos => {
    fotos = datos.fotos;
    mostrar();
    selector.disabled = false;
  }).catch(error => { mensaje.textContent = error.message; });
}
