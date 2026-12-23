import { identity, programFor } from './proyeccion.js';
import { ajustarCampo, girar, miradaInicial, radianes } from './mirada.js';

export function crearVisorVideo(panel, alFallar) {
  const canvas = panel.querySelector('canvas');
  const video = panel.querySelector('video');
  const reproducir = panel.querySelector('[data-reproducir-360]');
  const tiempo = panel.querySelector('[data-tiempo-360]');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
  if (!gl) throw new Error('El navegador no admite WebGL.');

  const programa = programFor(gl);
  const buffer = gl.createBuffer();
  if (!buffer) {
    gl.deleteProgram(programa);
    throw new Error('El navegador no pudo reservar el panorama.');
  }
  gl.useProgram(programa);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
  const posicion = gl.getAttribLocation(programa, 'p');
  gl.enableVertexAttribArray(posicion);
  gl.vertexAttribPointer(posicion, 2, gl.FLOAT, false, 0, 0);
  const uniform = nombre => gl.getUniformLocation(programa, nombre);
  const optica = uniform('optics');
  const angulos = uniform('angles');
  gl.uniform1i(uniform('pano'), 0);
  gl.uniformMatrix3fv(uniform('rotation'), false, identity);

  const eventos = new AbortController();
  const opciones = { signal: eventos.signal };
  const porFotograma = typeof video.requestVideoFrameCallback === 'function';
  let callback = null;
  let imagen = false;
  let centro = miradaInicial();
  let mirada = { ...centro };
  let ancho = 0;
  let alto = 0;
  let textura;

  function dibujar() {
    if (!imagen || eventos.signal.aborted) return;
    const escala = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.max(1, Math.round(canvas.clientWidth * escala));
    const h = Math.max(1, Math.round(canvas.clientHeight * escala));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const campo = Math.tan(radianes(mirada.campo) / 2);
    gl.viewport(0, 0, w, h);
    gl.uniform4f(optica, campo * w / h, campo, 0, 0);
    gl.uniform2f(angulos, mirada.giro, mirada.inclinacion);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function fotograma() {
    if (eventos.signal.aborted || video.readyState < 2 || gl.isContextLost()) return;
    try {
      if (video.videoWidth !== ancho || video.videoHeight !== alto) {
        ancho = video.videoWidth;
        alto = video.videoHeight;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ancho, alto, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Textura no disponible.');
      imagen = true;
      tiempo.value = String(video.currentTime);
      dibujar();
    } catch {
      alFallar('No se pudo mostrar el video 360°.');
    }
  }

  function detenerFotogramas() {
    if (callback === null) return;
    if (porFotograma) video.cancelVideoFrameCallback(callback);
    else cancelAnimationFrame(callback);
    callback = null;
  }

  function seguir() {
    if (callback !== null || video.paused || video.ended || eventos.signal.aborted) return;
    const siguiente = () => {
      callback = null;
      fotograma();
      seguir();
    };
    callback = porFotograma ? video.requestVideoFrameCallback(siguiente) : requestAnimationFrame(siguiente);
  }

  video.addEventListener('loadedmetadata', () => {
    if (!Number.isFinite(video.duration)) return alFallar('No se pudo leer la duración del video.');
    tiempo.max = String(video.duration);
    tiempo.disabled = false;
    reproducir.disabled = false;
  }, opciones);
  for (const evento of ['loadeddata', 'seeked']) video.addEventListener(evento, fotograma, opciones);
  video.addEventListener('playing', () => {
    reproducir.textContent = 'Pausar';
    seguir();
  }, opciones);
  for (const evento of ['pause', 'ended']) video.addEventListener(evento, () => {
    reproducir.textContent = 'Reproducir';
    detenerFotogramas();
  }, opciones);
  video.addEventListener('error', () => alFallar('El video 360° no se pudo reproducir.'), opciones);
  canvas.addEventListener('webglcontextlost', () => alFallar('El navegador cerró la vista 360°.'), opciones);

  reproducir.addEventListener('click', () => {
    if (video.paused) video.play().catch(() => {
      if (!eventos.signal.aborted) alFallar('El navegador no pudo iniciar el video 360°.');
    });
    else video.pause();
  }, opciones);
  tiempo.addEventListener('input', () => { video.currentTime = Number(tiempo.value); }, opciones);

  function desplazar(horizontal, vertical) {
    girar(mirada, horizontal, vertical);
    dibujar();
  }
  function zoom(campo) {
    ajustarCampo(mirada, campo);
    dibujar();
  }
  function centrar() {
    mirada = { ...centro };
    dibujar();
  }
  const acciones = {
    izquierda: () => desplazar(-radianes(23)),
    derecha: () => desplazar(radianes(23)),
    acercar: () => zoom(mirada.campo - 5), alejar: () => zoom(mirada.campo + 5), centrar
  };
  for (const boton of panel.querySelectorAll('[data-vista-360]')) {
    boton.addEventListener('click', acciones[boton.getAttribute('data-vista-360')], opciones);
  }
  const teclas = {
    ArrowLeft: () => desplazar(-0.12),
    ArrowRight: () => desplazar(0.12),
    ArrowUp: () => desplazar(0, 0.12),
    ArrowDown: () => desplazar(0, -0.12),
    '+': acciones.acercar, '=': acciones.acercar, '-': acciones.alejar, Home: centrar
  };
  canvas.addEventListener('keydown', evento => {
    if (!Object.hasOwn(teclas, evento.key)) return;
    evento.preventDefault();
    teclas[evento.key]();
  }, opciones);
  canvas.addEventListener('wheel', evento => {
    if (!imagen || !evento.deltaY) return;
    evento.preventDefault();
    zoom(mirada.campo + Math.sign(evento.deltaY) * 5);
  }, { ...opciones, passive: false });

  const punteros = new Map();
  function distancia() {
    const [a,b] = punteros.values();
    return b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
  }
  canvas.addEventListener('pointerdown', evento => {
    if (evento.button !== 0 || punteros.size === 2) return;
    canvas.setPointerCapture(evento.pointerId);
    punteros.set(evento.pointerId, evento);
  }, opciones);
  canvas.addEventListener('pointermove', evento => {
    const previo = punteros.get(evento.pointerId);
    if (!previo) return;
    const anterior = distancia();
    punteros.set(evento.pointerId, evento);
    if (punteros.size === 2) {
      const actual = distancia();
      if (anterior > 1 && actual > 1) zoom(mirada.campo * anterior / actual);
    } else {
      desplazar((previo.clientX - evento.clientX) * 0.005, (evento.clientY - previo.clientY) * 0.005);
    }
  }, opciones);
  for (const nombre of ['pointercancel', 'lostpointercapture', 'pointerup']) {
    canvas.addEventListener(nombre, evento => punteros.delete(evento.pointerId), opciones);
  }

  const tamano = new ResizeObserver(dibujar);
  tamano.observe(canvas);
  return {
    abrir({ url, rumbo: norte = 0, inclinacion: altura = 0 }) {
      detenerFotogramas();
      video.pause();
      if (textura) gl.deleteTexture(textura);
      textura = gl.createTexture();
      if (!textura) throw new Error('El navegador no pudo reservar la textura.');
      gl.bindTexture(gl.TEXTURE_2D, textura);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      imagen = false;
      ancho = alto = 0;
      reproducir.disabled = true;
      tiempo.disabled = true;
      centro = miradaInicial(norte, altura);
      centrar();
      video.crossOrigin = 'anonymous';
      video.playsInline = true;
      video.src = url;
      video.load();
    },
    cerrar() {
      if (eventos.signal.aborted) return;
      eventos.abort();
      for (const id of punteros.keys()) {
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      }
      punteros.clear();
      detenerFotogramas();
      tamano.disconnect();
      video.pause();
      video.removeAttribute('src');
      video.load();
      reproducir.disabled = true;
      reproducir.textContent = 'Reproducir';
      tiempo.disabled = true;
      tiempo.value = '0';
      if (textura) gl.deleteTexture(textura);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(programa);
    }
  };
}
