import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { availableSlots } from './agenda.mjs';
import { consentText, consentVersion } from './config.mjs';

export class PublicError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function openRecords(settings) {
  mkdirSync(settings.dir, {recursive:true, mode:0o700});
  const path = join(settings.dir, settings.house.demostracion ? 'muestra.sqlite' : 'casa.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS registros (
      referencia TEXT PRIMARY KEY, solicitud TEXT NOT NULL UNIQUE, huella TEXT NOT NULL,
      creado TEXT NOT NULL, nombre TEXT NOT NULL, correo TEXT NOT NULL, movil TEXT NOT NULL,
      tipo TEXT NOT NULL, horario TEXT, duracion INTEGER, estado TEXT NOT NULL,
      consentimiento TEXT NOT NULL, aviso TEXT NOT NULL,
      fuente TEXT NOT NULL, medio TEXT NOT NULL, campana TEXT NOT NULL, contenido TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS turno_reservado ON registros(horario) WHERE estado='reservada';
    CREATE INDEX IF NOT EXISTS creado_registros ON registros(creado);`);
  return db;
}

const compact = value => typeof value === 'string' ? value.trim().replace(/\s+/g,' ') : '';
const campaign = value => typeof value === 'string' && /^[a-z0-9_-]{1,80}$/i.test(value) ? value.toLowerCase() : '';
export function validateEntry(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PublicError(422,'Revisa los datos del formulario.');
  const solicitud = compact(input.solicitud);
  const nombre = compact(input.nombre);
  const correo = compact(input.correo).toLowerCase();
  const rawPhone = compact(input.movil);
  let movil = rawPhone.replace(/[() .-]/g, '');
  if (/^[267]\d{7}$/.test(movil)) movil = '+503' + movil;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(solicitud)) throw new PublicError(422,'Recarga la página y vuelve a intentarlo.');
  if (nombre.length < 2 || nombre.length > 100 || /[\u0000-\u001f<>]/.test(nombre)) throw new PublicError(422,'Escribe tu nombre con entre 2 y 100 caracteres.');
  if (correo.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(correo)) throw new PublicError(422,'Escribe un correo válido.');
  if (rawPhone.length > 36 || !/^\+[1-9]\d{7,14}$/.test(movil)) throw new PublicError(422,'Escribe tu móvil con código de país, por ejemplo +503 seguido de ocho dígitos.');
  if (input.autorizo !== true || input.aviso !== consentVersion) throw new PublicError(422,'Para solicitar contacto o una visita, acepta el aviso vigente.');
  if (!['contacto','visita'].includes(input.tipo) || input.empresa) throw new PublicError(422,'Revisa la solicitud y vuelve a intentarlo.');
  const horario = input.tipo === 'visita' ? compact(input.horario) : null;
  if (input.tipo === 'visita' && !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(horario)) throw new PublicError(422,'Elige un horario disponible.');
  const t = input.origen || {};
  return {solicitud,nombre,correo,movil,tipo:input.tipo,horario,fuente:campaign(t.utm_source)||'directo',medio:campaign(t.utm_medium),campana:campaign(t.utm_campaign),contenido:campaign(t.utm_content)};
}

export function slotsFor(db, house, now = new Date()) {
  const since = new Date(now.valueOf()-86400000).toISOString().slice(0,10);
  const reserved = db.prepare("SELECT horario,duracion FROM registros WHERE estado='reservada' AND horario >= ?").all(since);
  return availableSlots(house.visitas,reserved,now);
}
function receipt(row) {
  return {referencia:row.referencia, tipo:row.tipo, estado:row.estado, horario:row.horario, duracion:row.duracion};
}
export function saveEntry(db, house, entry, now = new Date()) {
  const hash = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    const prior = db.prepare('SELECT * FROM registros WHERE solicitud=?').get(entry.solicitud);
    if (prior) {
      if (prior.huella !== hash) throw new PublicError(409,'La solicitud cambió. Actualiza la página para iniciar otra.');
      db.exec('COMMIT');
      return {repetida:true, ...receipt(prior)};
    }
    if (entry.horario && !slotsFor(db,house,now).some(s => s.id===entry.horario)) throw new PublicError(409,'Ese horario ya no está disponible. Elige otro.');
    const ref = randomUUID();
    const duracion = entry.horario ? house.visitas.duracionMin : null;
    const estado = entry.horario ? 'reservada' : 'pendiente';
    db.prepare(`INSERT INTO registros
      (referencia,solicitud,huella,creado,nombre,correo,movil,tipo,horario,duracion,estado,
       consentimiento,aviso,fuente,medio,campana,contenido)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(ref,entry.solicitud,hash,now.toISOString(),entry.nombre,entry.correo,entry.movil,entry.tipo,entry.horario,duracion,estado,consentText(house),consentVersion,entry.fuente,entry.medio,entry.campana,entry.contenido);
    db.exec('COMMIT');
    return {repetida:false,...receipt({referencia:ref,tipo:entry.tipo,estado,horario:entry.horario,duracion})};
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
