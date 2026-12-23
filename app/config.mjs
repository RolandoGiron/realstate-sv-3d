import { readFileSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarRemitente, validarUrlSmtp } from './correo.mjs';
import {
  hayConfiguracionR2,
  leerConfiguracionAlmacenamiento,
  resumenAlmacenamiento
} from './almacenamiento.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const zone = 'America/El_Salvador';
export const consentVersion = 'casa-v1';
export const responsableConsentimientoCasa = 'la persona responsable de esta casa';

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

export function readSettings(env = process.env) {
  const file = resolve(root, env.CASA_CONFIG || 'config/muestra.json');
  const house = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const port = Number(env.PORT || 3000);
  requireValue(Number.isInteger(port) && port > 0 && port <= 65535, 'Puerto inválido');
  const site = new URL(env.SITE_ORIGIN || ('http://localhost:' + port));
  requireValue(['http:', 'https:'].includes(site.protocol) && !site.username && !site.password && !site.search && !site.hash && site.pathname === '/', 'SITE_ORIGIN debe contener solo protocolo, dominio y puerto opcional');
  requireValue(typeof house.demostracion === 'boolean', 'Falta demostracion en la ficha');
  if (!house.demostracion) requireValue(env.SITE_ORIGIN && site.protocol === 'https:', 'La ficha real necesita SITE_ORIGIN con tu dominio HTTPS');
  for (const field of ['titulo','zona','descripcion','responsable']) {
    requireValue(typeof house[field] === 'string' && house[field].trim().length > 0, 'Completa ' + field);
  }
  requireValue(house.demostracion || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(house.correoContacto), 'Completa el correo de contacto del propietario');
  requireValue(house.precioUSD === null || (Number.isFinite(house.precioUSD) && house.precioUSD > 0), 'Precio inválido');
  requireValue(Array.isArray(house.detalles) && house.detalles.every(d => typeof d === 'string'), 'detalles debe contener textos');
  requireValue(Array.isArray(house.ambientes) && house.ambientes.length > 0 && house.ambientes.length <= 30, 'Añade al menos un ambiente');
  const prefix = house.demostracion ? '/media/muestra/' : '/media/propia/';
  const media = new Map();
  function checkMedia(path) {
    requireValue(typeof path === 'string' && path.startsWith(prefix) && /^[a-zA-Z0-9_-]+\.(jpe?g|webp|png)$/i.test(path.slice(prefix.length)), 'Ruta de foto inválida o ajena al modo de la ficha');
    const localPath = join(root, path.slice(1));
    requireValue(statSync(localPath, {throwIfNoEntry:false})?.isFile(), 'Falta el archivo ' + path);
    media.set(path, localPath);
  }
  checkMedia(house.portada);
  checkMedia(house.imagenSocial);
  for (const scene of house.ambientes) {
    requireValue(typeof scene.nombre === 'string' && scene.nombre.trim() && Number.isFinite(scene.rumbo) && Math.abs(scene.rumbo) <= 360, 'Revisa nombre y rumbo de cada ambiente');
    checkMedia(scene.foto);
    checkMedia(scene.panorama);
  }
  const a = house.visitas;
  requireValue(a && Number.isInteger(a.duracionMin) && a.duracionMin >= 10 && a.duracionMin <= 240 &&
    Number.isInteger(a.anticipacionHoras) && a.anticipacionHoras >= 0 && a.anticipacionHoras <= 168 &&
    Number.isInteger(a.diasVisibles) && a.diasVisibles >= 1 && a.diasVisibles <= 90, 'Revisa la duración, anticipación y horizonte de visitas');
  requireValue(a.semanal && typeof a.semanal === 'object' && !Array.isArray(a.semanal), 'Configura la disponibilidad semanal');
  for (const [day, times] of Object.entries(a.semanal)) {
    requireValue(/^[0-6]$/.test(day) && Array.isArray(times) && times.every(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)), 'Horario semanal inválido');
    const minutes = times.map(t => Number(t.slice(0,2)) * 60 + Number(t.slice(3))).sort((x,y) => x-y);
    requireValue(minutes.every((m,i) => m + a.duracionMin <= 1440 && (!i || m >= minutes[i-1] + a.duracionMin)), 'Hay horarios superpuestos o fuera del día');
  }
  requireValue(Array.isArray(a.fechasBloqueadas) && a.fechasBloqueadas.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)), 'Revisa las fechas bloqueadas');
  const remitenteEntrada = env.MAIL_FROM?.trim();
  const smtpEntrada = env.SMTP_URL?.trim();
  if (!house.demostracion) {
    requireValue(Boolean(remitenteEntrada), 'Configura MAIL_FROM con el remitente de los correos.');
    requireValue(Boolean(smtpEntrada), 'Configura SMTP_URL con el servidor de correo saliente.');
  }
  if (smtpEntrada) validarUrlSmtp(smtpEntrada);
  const correoRemitente = validarRemitente(remitenteEntrada || 'Casa Abierta <no-responder@casa-abierta.test>');
  // La muestra conserva sus fotos locales sin exigir R2. Si se declara alguna variable
  // de almacenamiento, la configuración completa debe ser válida antes de arrancar.
  const r2 = hayConfiguracionR2(env)
    ? resumenAlmacenamiento(leerConfiguracionAlmacenamiento(env, { siteOrigin: site.origin }))
    : null;
  const medioMuestra = house.demostracion && env.CASA_MEDIOS_MUESTRA === "1"
    ? "/media/muestra/portada.jpg" : null;
  return { medioMuestra, house, media, port, origin:site.origin, host:env.HOST || '127.0.0.1', dir:resolve(root, env.DATA_DIR || 'data'), proxy:env.TRUST_CADDY === '1', correoRemitente, smtpUrl: smtpEntrada || '', r2 };
}

export function consentText(house) {
  return 'Autorizo a ' + house.responsable + ' a usar mi nombre, correo y móvil para contactarme sobre esta casa y coordinar una visita.';
}
