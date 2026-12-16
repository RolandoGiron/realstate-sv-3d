import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPool } from '../app/db.mjs';

// Migraciones versionadas de PostgreSQL. Cada archivo migraciones/NNN-nombre.sql se aplica dentro
// de una transacción propia y queda registrado en la tabla migraciones junto con su huella SHA-256.
// Un bloqueo consultivo de sesión, con llave fija por base de datos, impide que dos ejecuciones
// simultáneas apliquen la misma migración: la segunda espera el bloqueo y, al obtenerlo, encuentra
// el historial al día y no repite nada. Si el proceso termina, el servidor libera el bloqueo.

export const directorioMigraciones = fileURLToPath(new URL('../migraciones/', import.meta.url));
export const bloqueoMigraciones = [0x43415341, 0x4d494752]; // «CASA» y «MIGR» como dos enteros de 4 bytes
const historial = `CREATE TABLE IF NOT EXISTS migraciones (
  version integer PRIMARY KEY,
  nombre text NOT NULL,
  sha256 text NOT NULL,
  aplicada_en timestamptz NOT NULL DEFAULT now(),
  duracion_ms integer NOT NULL
)`;

const patronMigracion = /^[0-9]{3}-[a-z0-9]+(?:-[a-z0-9]+)*\.sql$/;

export function leerMigraciones(directorio = directorioMigraciones) {
  const archivos = readdirSync(directorio).sort();
  const versiones = new Set();
  return archivos.map(archivo => {
    if (!patronMigracion.test(archivo)) throw new Error(`«${archivo}» no sigue el nombre NNN-descripcion.sql de las migraciones.`);
    const version = Number(archivo.slice(0, 3));
    if (versiones.has(version)) throw new Error(`Hay más de una migración con la versión ${version}.`);
    versiones.add(version);
    // Se normaliza el salto de línea para que la huella no dependa del sistema de quien hace checkout.
    const sql = readFileSync(join(directorio, archivo), 'utf8').replaceAll('\r\n', '\n');
    if (!sql.trim()) throw new Error(`La migración ${archivo} está vacía.`);
    return { version, nombre: archivo.slice(4, -4), archivo, sql,
      sha256: createHash('sha256').update(sql).digest('hex') };
  });
}

function comprobarHistorial(aplicadas, migraciones) {
  const versiones = new Set(migraciones.map(m => m.version));
  for (const fila of aplicadas) {
    const migracion = migraciones.find(m => m.version === fila.version);
    if (!migracion) throw new Error(`La versión ${fila.version} aplicada en la base no existe entre los archivos de migración.`);
    if (migracion.sha256 !== fila.sha256) throw new Error(`La migración ${migracion.archivo} cambió después de aplicarse. Restaura su contenido original.`);
  }
}

async function tomarBloqueo(client, esperaMs) {
  const limite = Date.now() + esperaMs;
  for (;;) {
    const { rows: [fila] } = await client.query('SELECT pg_try_advisory_lock($1, $2) AS tomado', bloqueoMigraciones);
    if (fila.tomado) return;
    if (Date.now() >= limite) throw new Error(`Otra migración está en curso en esta base. Se esperó ${esperaMs} ms y no quedó libre.`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function aplicar(client, migracion) {
  const inicio = Date.now();
  await client.query('BEGIN');
  try {
    // El ajuste dura lo que la transacción: si el archivo la cerrara, dejaría de valer «1».
    await client.query("SET LOCAL casa.migrando = '1'");
    await client.query(migracion.sql);
    const { rows: [estado] } = await client.query("SELECT current_setting('casa.migrando', true) AS valor");
    if (estado.valor !== '1') throw new Error('la migración abrió o cerró una transacción; el ejecutor ya envuelve cada archivo');
    await client.query('INSERT INTO migraciones (version, nombre, sha256, duracion_ms) VALUES ($1, $2, $3, $4)',
      [migracion.version, migracion.nombre, migracion.sha256, Date.now() - inicio]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error(`La migración ${migracion.archivo} falló y no se aplicó: ${error.message}`, { cause: error });
  }
}

// Aplica las migraciones pendientes con las consultas del grupo `db` y devuelve las que aplicó.
export async function migrar(db, { directorio = directorioMigraciones, esperaBloqueoMs = 30_000 } = {}) {
  const migraciones = leerMigraciones(directorio);
  const client = await db.connect();
  let bloqueado = false;
  let sana = true;
  try {
    await tomarBloqueo(client, esperaBloqueoMs);
    bloqueado = true;
    await client.query(historial);
    const { rows: aplicadas } = await client.query('SELECT version, nombre, sha256 FROM migraciones ORDER BY version');
    comprobarHistorial(aplicadas, migraciones);
    const hechas = new Set(aplicadas.map(fila => fila.version));
    const resultado = { aplicadas: [], previas: aplicadas.map(fila => fila.version) };
    for (const migracion of migraciones) {
      if (hechas.has(migracion.version)) continue;
      await aplicar(client, migracion);
      resultado.aplicadas.push(migracion.version);
    }
    return resultado;
  } finally {
    if (bloqueado) {
      // Si la conexión cayó, el servidor ya liberó el bloqueo; la sesión no vuelve al grupo.
      try { await client.query('SELECT pg_advisory_unlock($1, $2)', bloqueoMigraciones); }
      catch { sana = false; }
    }
    client.release(sana ? undefined : true);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Uso: DATABASE_URL=postgresql://... node tools/migrar.mjs
  let db;
  try {
    db = createPool();
    const { aplicadas, previas } = await migrar(db);
    console.log(JSON.stringify({ aplicadas, versiones: [...previas, ...aplicadas].sort((a, b) => a - b) }));
  } catch (error) {
    console.error('Migración no completada: ' + error.message);
    process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
