const el = id => document.getElementById(id);
const form = el('lead');
const fichaPublica = document.querySelector('.ficha[data-casa]');
const recorrido360 = fichaPublica?.querySelector('[data-recorrido-360]');
if (recorrido360) {
  const boton = recorrido360.querySelector('[data-abrir-360]');
  const panel = recorrido360.querySelector('[data-panel-360]');
  const aviso = recorrido360.querySelector('[data-estado-360]');
  let peticion;
  let visor;

  function cerrar() {
    peticion?.abort();
    peticion = undefined;
    visor?.cerrar();
    visor = undefined;
    panel.hidden = true;
    boton.hidden = false;
    aviso.textContent = '';
    boton.focus({ preventScroll: true });
  }

  function volverAlGuiado(mensaje) {
    cerrar();
    aviso.textContent = mensaje + ' Puedes usar el video guiado o ver las fotos.';
  }

  recorrido360.querySelector('[data-cerrar-360]').addEventListener('click', cerrar);
  boton.addEventListener('click', async () => {
    if (peticion) return;
    const carga = new AbortController();
    peticion = carga;
    boton.hidden = true;
    panel.hidden = false;
    aviso.textContent = 'Cargando recorrido…';
    try {
      const respuesta = await fetch(`/api/casas/${fichaPublica.dataset.casa}/recorrido`, { signal: carga.signal });
      if (!respuesta.ok) throw new Error();
      const datos = await respuesta.json();
      const escena = datos.interactivo?.escenas.find(item => item.tipo === 'video360');
      if (datos.versionId !== fichaPublica.dataset.version || !escena) throw new Error();
      const { iniciarNavegacion360 } = await import('/navegacion-360.js');
      if (carga.signal.aborted) return;
      visor = iniciarNavegacion360(panel, datos.interactivo, {
        avisar: texto => { aviso.textContent = texto; },
        alFallar: volverAlGuiado,
        async obtenerFuente(item, signal) {
          const recurso = await fetch(`/api/casas/${fichaPublica.dataset.casa}/recorrido/recursos/${item.recursoId}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ versionId: datos.versionId }), signal
          });
          if (!recurso.ok) throw new Error('El permiso para el video 360° cambió.');
          return recurso.json();
        }
      });
      await visor.abrir();
      if (carga.signal.aborted) return;
      aviso.textContent = '';
      panel.querySelector('[data-cerrar-360]').focus({ preventScroll: true });
    } catch {
      if (!carga.signal.aborted) volverAlGuiado('El recorrido 360° no está disponible.');
    }
  });
  window.addEventListener('pagehide', () => {
    if (peticion) cerrar();
  });
}

const abrirVideo = fichaPublica?.querySelector('[data-video]');
if (abrirVideo) abrirVideo.addEventListener('click', async () => {
  const video = fichaPublica.querySelector('video');
  const aviso = fichaPublica.querySelector('[data-aviso-video]');
  abrirVideo.disabled = true;
  aviso.textContent = '';
  const recuperar = () => {
    video.hidden = true;
    abrirVideo.hidden = false;
    abrirVideo.disabled = false;
    aviso.textContent = 'El video no está disponible. Puedes seguir viendo las fotos.';
  };
  try {
    const respuesta = await fetch('/api/casas/' + fichaPublica.dataset.casa + '/recorrido');
    if (!respuesta.ok) throw new Error();
    const { guiado, versionId } = await respuesta.json();
    if (versionId !== fichaPublica.dataset.version) {
      const enlace = document.createElement('a');
      enlace.href = location.href;
      enlace.textContent = 'Recargar la ficha';
      aviso.replaceChildren('El anuncio se actualizó. ', enlace);
      abrirVideo.disabled = false;
      return;
    }
    if (!guiado) throw new Error();
    video.addEventListener('error', recuperar, { once: true });
    if (guiado.portada) video.poster = guiado.portada;
    video.src = guiado.url;
    video.hidden = false;
    abrirVideo.hidden = true;
    video.focus();
    await video.play().catch(() => {});
  } catch {
    recuperar();
  }
});

const slot = el('horario');
const apiCasa = fichaPublica ? '/api/casas/' + fichaPublica.dataset.casa : '/api';
let scheduleSerial = 0;
let lastSubmission = null;
let calendarURL;
const svDate = new Intl.DateTimeFormat('es-SV',{dateStyle:'full',timeStyle:'short',timeZone:'America/El_Salvador'});
const params = new URLSearchParams(location.search);
const origen = {};
for (const key of ['utm_source','utm_medium','utm_campaign','utm_content']) {
  const value=params.get(key);
  if (value && /^[a-z0-9_-]{1,80}$/i.test(value)) origen[key]=value;
}

async function get(url) {
  const response = await fetch(url,{headers:{Accept:'application/json'}});
  if (!response.ok) throw new Error('No se pudo cargar la información.');
  return response.json();
}
async function refreshSlots() {
  const request = ++scheduleSerial;
  slot.disabled=true;
  slot.replaceChildren(new Option('Cargando horarios…',''));
  try {
    const data=await get(apiCasa + '/horarios');
    if (fichaPublica && data.versionId !== fichaPublica.dataset.version) {
      throw new Error('La ficha cambió. Recarga la página para consultar los horarios vigentes.');
    }
    if (request !== scheduleSerial) return;
    slot.replaceChildren(new Option('Selecciona un horario',''));
    for (const item of data.horarios) {
      const opcion = new Option(svDate.format(new Date(item.inicio)), item.id);
      opcion.dataset.duracion = data.duracion;
      slot.add(opcion);
    }
    slot.disabled=!data.horarios.length;
    el('slot-info').textContent=data.horarios.length ? 'Hora de El Salvador · ' + data.duracion + ' minutos.' : 'No hay horarios disponibles. Elige «Que me contacten» para coordinar otra fecha.';
  } catch (error) {
    if (request !== scheduleSerial) return;
    slot.replaceChildren(new Option('Horarios sin conexión',''));
    el('slot-info').textContent=error instanceof TypeError
      ? 'No pudimos obtener horarios. Vuelve a elegir «Agendar visita» o solicita contacto.'
      : error.message;
  }
}
function modeChanged() {
  const booking=form.elements.tipo.value==='visita';
  if (slot) {
    el('slotbox').hidden=!booking;
    slot.required=booking;
  }
  el('submit').textContent=booking?'Reservar visita presencial':'Solicitar contacto';
  el('form-msg').textContent='';
  if (booking) refreshSlots();
  else scheduleSerial++;
}
form?.querySelectorAll('[name=tipo]').forEach(radio=>radio.addEventListener('change',modeChanged));
document.querySelectorAll('[data-book]').forEach(link=>link.addEventListener('click',()=>{
  form.hidden=false; el('success').hidden=true; form.elements.tipo.value='visita'; modeChanged();
}));
el('share')?.addEventListener('click',async()=>{
  const url=new URL('/',location.origin);
  url.search=new URLSearchParams({utm_source:'compartido',utm_medium:'referido',utm_campaign:'casa'}).toString();
  try {
    if (navigator.share) { await navigator.share({title:document.title,url:url.href}); return; }
    await navigator.clipboard.writeText(url.href);
    el('share-info').textContent='Enlace copiado para compartir.';
  } catch (e) {
    if (e.name==='AbortError') return;
    const anchor=document.createElement('a'); anchor.textContent=url.href; anchor.href=url.href;
    el('share-info').replaceChildren('Copia este enlace para compartir la casa. ',anchor);
  }
});

function calendarLink(result) {
  if (calendarURL) URL.revokeObjectURL(calendarURL);
  el('calendar').replaceChildren();
  if (!result.horario || result.estado!=='reservada') return;
  const start = new Date(result.horario+':00-06:00');
  const end = new Date(start.valueOf()+result.duracion*60000);
  const stamp = date => date.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Casa Abierta//Visita//ES','BEGIN:VEVENT','UID:'+result.referencia+'@casa-abierta','DTSTAMP:'+stamp(new Date()),'DTSTART:'+stamp(start),'DTEND:'+stamp(end),'SUMMARY:Visita presencial a la casa','END:VEVENT','END:VCALENDAR',''];
  calendarURL=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/calendar;charset=utf-8'}));
  const a=document.createElement('a'); a.href=calendarURL; a.download='visita.ics'; a.textContent='Añadir a mi calendario'; el('calendar').append(a);
}
function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b=crypto.getRandomValues(new Uint8Array(16));
  b[6]=(b[6]&15)|64; b[8]=(b[8]&63)|128;
  const h=Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
form?.addEventListener('submit',async event=>{
  event.preventDefault();
  const button=el('submit');
  if (button.disabled || !form.reportValidity()) return;
  const f=form.elements;
  if (f.tipo.value==='visita' && (!slot.value || slot.disabled)) {
    el('form-msg').textContent='Elige un horario disponible o solicita contacto.'; return;
  }
  const data={tipo:f.tipo.value,nombre:f.nombre.value,correo:f.correo.value,movil:f.movil.value,
    horario:f.tipo.value==='visita'?slot.value:null,autorizo:f.autorizo.checked,aviso:f.autorizo.value,empresa:f.empresa.value,origen,versionId:fichaPublica?.dataset.version};
  if (fichaPublica && data.tipo === 'visita') data.duracion = Number(slot.selectedOptions[0].dataset.duracion);
  const fingerprint=JSON.stringify(data);
  if (!lastSubmission || fingerprint!==lastSubmission.fingerprint) lastSubmission={fingerprint,id:newId()};
  button.disabled=true; el('form-msg').textContent='Enviando…';
  try {
    const response=await fetch(apiCasa + '/solicitudes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,solicitud:lastSubmission.id})});
    const result=await response.json();
    if (!response.ok) {
      if (response.status===409 && data.tipo==='visita') await refreshSlots();
      throw new Error(result.error || 'No se pudo enviar. Intenta de nuevo.');
    }
    const booked=result.estado==='reservada';
    el('thanks').textContent=booked?'Tu visita está reservada.':result.estado==='cancelada'?'Esta reserva está cancelada.':'Recibimos tus datos.';
    const message=booked?svDate.format(new Date(result.horario+':00-06:00'))+' (hora de El Salvador). El propietario te contactará para acordar el punto de encuentro.':
      result.estado==='cancelada'?'Puedes elegir otro horario.':'El propietario podrá contactarte sobre esta casa.';
    el('receipt').textContent=message+' Referencia '+result.referencia.slice(0,8).toUpperCase()+'.';
    calendarLink(result); form.reset(); form.hidden=true; el('success').hidden=false; el('success').focus(); lastSubmission=null; el('form-msg').textContent='';
  } catch (err) {
    el('form-msg').textContent=err instanceof TypeError?'Se interrumpió la conexión. Reintenta con los mismos datos para comprobar tu solicitud.':err.message;
  } finally { button.disabled=false; }
});
el('again')?.addEventListener('click',()=>{el('success').hidden=true;form.hidden=false;modeChanged();form.elements.nombre.focus();});

let viewer, manifest;
async function attachViewer() {
  el('launch').disabled=true; el('tour-msg').textContent='Abriendo panorama…';
  try {
    manifest ||= await get('/api/recorrido');
    const mod=await import('/visor.js');
    if (!viewer) viewer=await mod.startViewer(manifest.ambientes);
    await viewer.open(Number(el('scene').value));
  } catch {
    el('tour-msg').textContent='Puedes ver las fotos y agendar tu visita. Para 360° prueba el navegador del teléfono.';
  } finally { el('launch').disabled=false; }
}
el('launch')?.addEventListener('click',attachViewer);
el('scene')?.addEventListener('change',async()=>{
  const index=Number(el('scene').value);
  try {
    manifest ||= await get('/api/recorrido');
    const entry=manifest.ambientes[index]; el('backdrop').src=entry.foto; el('backdrop').alt=entry.nombre; el('scene-tag').textContent=entry.nombre;
    if (viewer?.isOpen()) await viewer.open(index);
  } catch {el('tour-msg').textContent='No se pudo abrir este ambiente. Vuelve a intentarlo.';}
});

const controles = document.querySelector('[data-compartir-casa]');
if (controles) {
  const url = controles.dataset.compartirCasa;
  const aviso = controles.querySelector('[role="status"]');
  const copiaManual = controles.querySelector('input');
  async function copiar() {
    try {
      await navigator.clipboard.writeText(url);
      copiaManual.hidden = true;
      aviso.textContent = 'Enlace copiado.';
    } catch {
      copiaManual.hidden = false;
      copiaManual.focus();
      copiaManual.select();
      aviso.textContent = 'Copia el enlace seleccionado.';
    }
  }
  const compartir = controles.querySelector('[data-compartir]');
  if (typeof navigator.share === 'function') {
    compartir.hidden = false;
    compartir.addEventListener('click', async () => {
      try {
        await navigator.share({ title: document.querySelector('.ficha h1').textContent, url });
      } catch (error) {
        if (error.name !== 'AbortError') await copiar();
      }
    });
  }
  controles.querySelector('[data-copiar]').addEventListener('click', copiar);
}
