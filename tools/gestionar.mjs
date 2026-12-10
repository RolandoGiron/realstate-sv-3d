import { openSync, writeFileSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { openRecords } from '../app/registro.mjs';
import { readSettings } from '../app/config.mjs';
const [cmd,arg] = process.argv.slice(2);
const settings=readSettings();
if(cmd==='enlaces') {
  for(const [source,medium,content] of [['facebook','social','publicacion'],['instagram','social','perfil'],['instagram','social','historia'],['tiktok','social','perfil'],['whatsapp','mensaje','enlace']]) {
    const url=new URL('/',settings.origin);
    url.search=new URLSearchParams({utm_source:source,utm_medium:medium,utm_campaign:'venta_casa',utm_content:content});
    console.log(source+' / '+content+'   '+url.href);
  }
} else {
  const db=openRecords(settings);
  try {
    if(cmd==='lista') {
      console.table(db.prepare('SELECT referencia,creado,nombre,correo,movil,tipo,horario,estado,fuente FROM registros ORDER BY creado DESC').all());
    } else if(cmd==='resumen') {
      console.table(db.prepare('SELECT fuente,campana,contenido,COUNT(*) AS solicitudes,SUM(estado=\'reservada\') AS visitas_activas,SUM(tipo=\'contacto\') AS contactos FROM registros GROUP BY fuente,campana,contenido ORDER BY solicitudes DESC').all());
    } else if(cmd==='cancelar' && arg && /^[a-f0-9-]{36}$/i.test(arg)) {
      const r=db.prepare("UPDATE registros SET estado='cancelada' WHERE referencia=? AND estado='reservada'").run(arg);
      console.log(r.changes ? 'Visita cancelada. Comunica el cambio al interesado.' : 'No se encontró una reserva activa con esa referencia.');
      if(!r.changes) process.exitCode=1;
    } else if(cmd==='exportar' && arg) {
      const fields=['referencia','creado','nombre','correo','movil','tipo','horario','duracion','estado','fuente','medio','campana','contenido','consentimiento','aviso'];
      const rows=db.prepare('SELECT '+fields.join(',')+' FROM registros ORDER BY creado').all();
      const cell=v=>{let s=String(v??'');if(/^[\s]*[+=@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
      const csv=[fields.join(','),...rows.map(row=>fields.map(k=>cell(row[k])).join(','))].join('\r\n')+'\r\n';
      // Refuse to overwrite an earlier export.
      const out=openSync(resolve(arg),'wx',0o600);
      try{writeFileSync(out,'\uFEFF'+csv,'utf8');}finally{closeSync(out);}
      console.log(rows.length+' registros exportados.');
    } else {
      console.error('Uso: node tools/gestionar.mjs lista | resumen | enlaces | cancelar REFERENCIA_COMPLETA | exportar ARCHIVO_NUEVO.csv');
      process.exitCode=2;
    }
  } finally {db.close();}
}
