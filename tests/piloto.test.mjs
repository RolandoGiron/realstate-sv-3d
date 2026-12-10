import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { createApp } from '../server.mjs';
import { readSettings, consentVersion } from '../app/config.mjs';
import { availableSlots } from '../app/agenda.mjs';
import { openRecords, validateEntry } from '../app/registro.mjs';
const now = new Date('2026-12-08T12:00:00Z');
const input = () => ({solicitud:randomUUID(),nombre:'Prueba Local',correo:'persona@example.test',movil:'7000 0000',tipo:'contacto',autorizo:true,aviso:consentVersion,origen:{utm_source:'instagram',utm_medium:'social',utm_campaign:'venta_casa',utm_content:'historia'}});
async function fixture(t) {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(),'realstate-test-'));
  const settings=readSettings({DATA_DIR:dir});
  const server=createApp(settings,{clock:()=>now});
  async function request(url,{method='GET',headers={},body}={}) {
    const req=Readable.from(body ? [Buffer.from(body)] : []);
    Object.assign(req,{url,method,headers,socket:{remoteAddress:'127.0.0.1'}});
    const chunks=[], meta=new Headers();
    let status=200;
    const res=new Writable({write(chunk,encoding,done){chunks.push(Buffer.from(chunk));done();}});
    res.setHeader=(name,value)=>meta.set(name,value);
    res.writeHead=(code,h)=>{status=code;for(const [k,v] of Object.entries(h))meta.set(k,v);res.headersSent=true;};
    const done=once(res,'finish');
    server.emit('request',req,res);
    await done;
    return new Response(Buffer.concat(chunks),{status,headers:meta});
  }
  const send=(payload,headers={})=>request('/api/solicitudes',{method:'POST',headers:{'content-type':'application/json',origin:settings.origin,...headers},body:JSON.stringify(payload)});
  t.after(()=>{server.emit('close');rmSync(dir,{recursive:true,force:true});});
  return {dir,settings,request,send};
}

test('ficha compartible, medios locales y metadatos disponibles sin ejecutar JavaScript',async t=>{
  const {request}=await fixture(t);
  const page=await (await request('/?utm_source=facebook')).text();
  assert.match(page,/property="og:image" content="http:\/\/localhost:3000\/media\/muestra\/compartir.jpg"/);
  assert.match(page,/name="autorizo" required/);
  assert.match(page,/Demostraci.n/);
  for (const path of ['/media/muestra/compartir.jpg','/casa.css','/casa.js','/visor.js','/api/recorrido']) assert.equal((await request(path)).status,200);
  for (const path of ['/data/muestra.sqlite','/config/muestra.json','/tools/gestionar.mjs','/.env','/api/leads']) assert.equal((await request(path)).status,404);
});

test('contacto persistente, consentimiento y campaña, con reintento idempotente',async t=>{
  const {send,dir,settings}=await fixture(t);
  const entry=input();
  const first=await send(entry);assert.equal(first.status,201);
  const result=await first.json();assert.equal(result.estado,'pendiente');assert.equal(result.nombre,undefined);
  const second=await send(entry);assert.equal(second.status,200);assert.equal((await second.json()).referencia,result.referencia);
  assert.equal((await send({...entry,correo:'otro@example.test'})).status,409);
  assert.ok(existsSync(join(dir,'muestra.sqlite')));
  assert.equal(existsSync(join(dir,'casa.sqlite')),false);
  const db=openRecords(settings);
  try {
    const records=db.prepare('SELECT * FROM registros').all();assert.equal(records.length,1);
    const row=records[0];assert.equal(row.fuente,'instagram');assert.equal(row.contenido,'historia');assert.equal(row.movil,'+50370000000');
    assert.ok(row.consentimiento.includes(settings.house.responsable));assert.equal(row.aviso,consentVersion);
  } finally {db.close();}
});

test('dos visitantes compiten por el mismo horario y una cancelación lo libera',async t=>{
  const {send,settings,request:route}=await fixture(t);
  const read=async()=>(await (await route('/api/horarios')).json()).horarios;
  const [turno]=await read();assert.ok(turno);
  const request=()=>({...input(),tipo:'visita',horario:turno.id});
  const responses=await Promise.all([send(request()),send(request())]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  assert.equal((await read()).some(item=>item.id===turno.id),false);
  const booked=await responses.find(r=>r.status===201).json();
  assert.equal(booked.estado,'reservada');assert.equal(booked.duracion,45);
  const db=openRecords(settings);
  try{db.prepare("UPDATE registros SET estado='cancelada' WHERE referencia=?").run(booked.referencia);}finally{db.close();}
  assert.ok((await read()).some(item=>item.id===turno.id));
  assert.equal((await send({...request(),horario:'2020-01-01T01:00'})).status,409);
});

test('rechaza campos incompletos, consentimiento ausente y orígenes externos',async t=>{
  const {send}=await fixture(t);
  for(const invalid of [{correo:'sin-correo'},{movil:'123'},{nombre:' '},{autorizo:false},{aviso:'antiguo'},{tipo:'visita'},{empresa:'relleno'}]){
    assert.equal((await send({...input(),...invalid})).status,422);
  }
  assert.equal((await send(input(),{origin:'https://otro.example'})).status,403);
  assert.equal((await send(input(),{'content-type':'text/plain'})).status,415);
  assert.equal(validateEntry({...input(),movil:'+1 (415) 555-0123'}).movil,'+14155550123');
});

test('agenda respeta fechas bloqueadas, antelación y visitas de duración anterior',()=>{
  const settings=readSettings({});
  const s={...settings.house.visitas,anticipacionHoras:2,diasVisibles:4,semanal:{'2':['07:00','10:00','12:00'],'3':['10:00']},fechasBloqueadas:['2026-12-09']};
  const options=availableSlots(s,[{horario:'2026-12-08T09:30',duracion:75}],now);
  assert.deepEqual(options.map(x=>x.id),['2026-12-08T12:00']);
  assert.equal(options[0].inicio,'2026-12-08T18:00:00.000Z');
  assert.equal(options[0].fin,'2026-12-08T18:45:00.000Z');
});

test('configuración real exige origen HTTPS, contenido propio y datos del responsable',()=>{
  assert.throws(()=>readSettings({CASA_CONFIG:'config/propia.ejemplo.json'}),/HTTPS/);
  assert.throws(()=>readSettings({CASA_CONFIG:'config/propia.ejemplo.json',SITE_ORIGIN:'https://casa.example'}),/titulo/);
});
