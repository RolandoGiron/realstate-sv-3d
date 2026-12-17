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

// Rechaza control transaccional propio dentro de un archivo de migración antes de enviarlo al
// servidor. El ejecutor abre y cierra la transacción de cada archivo; un COMMIT, ROLLBACK,
// BEGIN o SAVEPOINT intermedio podría confirmar cambios parciales fuera del historial.
// Se ignoran comentarios (también anidados), cadenas, identificadores entrecomillados,
// bloques de dólar y cuerpos SQL BEGIN ATOMIC válidos de CREATE FUNCTION o PROCEDURE.
// Solo cuentan las palabras al inicio de una sentencia, para no confundir CASE ... END
// con un COMMIT ni SELECT begin, atomic con la apertura de un cuerpo atómico.
function validarControlTransaccional(sql, archivo) {
  let i = 0;
  const n = sql.length;
  let sentencia = [];
  let cuerpoAtomico = 0;

  const sinCerrar = cierre => { throw new Error(`La migración ${archivo} tiene ${cierre} sin cerrar.`); };
  const consumirCadena = (comilla, escapes) => {
    i++;
    while (i < n) {
      if (escapes && sql[i] === '\\') { i += 2; continue; }
      if (sql[i] === comilla) {
        if (sql[i + 1] === comilla) { i += 2; continue; }
        i++;
        return;
      }
      i++;
    }
    sinCerrar(escapes ? 'una cadena escapada' : 'una cadena');
  };

  const revisarSentencia = palabras => {
    if (!palabras.length) return;
    const [primero, segundo] = palabras;
    if (cuerpoAtomico > 0) {
      if (primero === 'BEGIN' && segundo === 'ATOMIC') { cuerpoAtomico++; return; }
      if (primero === 'END') { cuerpoAtomico--; return; }
      // Las sentencias internas del cuerpo siguen sujetas al control transaccional.
    }
    const esCabeceraRutina = primero === 'CREATE' && (() => {
      let indice = 1;
      if (palabras[1] === 'OR' && palabras[2] === 'REPLACE') indice = 3;
      return palabras[indice] === 'FUNCTION' || palabras[indice] === 'PROCEDURE';
    })();
    if (cuerpoAtomico === 0 && esCabeceraRutina) {
      const posicionAtomico = palabras.findIndex((palabra, indice) => palabra === 'BEGIN' && palabras[indice + 1] === 'ATOMIC');
      if (posicionAtomico !== -1) {
        // Cuerpo BEGIN ATOMIC de una función o procedimiento SQL estándar.
        const resto = palabras.slice(posicionAtomico + 2);
        const cierres = resto.filter(palabra => palabra === 'END').length;
        const aperturas = resto.filter((palabra, indice) => palabra === 'BEGIN' && resto[indice + 1] === 'ATOMIC').length;
        cuerpoAtomico = Math.max(0, 1 + aperturas - cierres);
        return;
      }
    }
    let control = null;
    if (primero === 'BEGIN') control = 'BEGIN';
    else if (primero === 'START' && segundo === 'TRANSACTION') control = 'START TRANSACTION';
    else if (primero === 'COMMIT') control = 'COMMIT';
    else if (primero === 'END') control = 'END';
    else if (primero === 'ROLLBACK') control = 'ROLLBACK';
    else if (primero === 'ABORT') control = 'ABORT';
    else if (primero === 'SAVEPOINT') control = 'SAVEPOINT';
    else if (primero === 'RELEASE') control = 'RELEASE';
    else if (primero === 'PREPARE' && segundo === 'TRANSACTION') control = 'PREPARE TRANSACTION';
    if (control) {
      throw new Error(`La migración ${archivo} contiene ${control}, un control transaccional incompatible con una transacción por archivo.`);
    }
  };

  while (i < n) {
    const c = sql[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && sql[i + 1] === '-') {
      // PostgreSQL termina el comentario de línea en LF o CR (también CRLF).
      i += 2;
      while (i < n && sql[i] !== '\n' && sql[i] !== '\r') i++;
      if (sql[i] === '\r' && sql[i + 1] === '\n') i += 2;
      else if (sql[i] === '\r' || sql[i] === '\n') i++;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      i += 2;
      let profundidad = 1;
      while (profundidad > 0 && i < n) {
        if (sql[i] === '/' && sql[i + 1] === '*') { profundidad++; i += 2; }
        else if (sql[i] === '*' && sql[i + 1] === '/') { profundidad--; i += 2; }
        else i++;
      }
      if (profundidad > 0) sinCerrar('un comentario de bloque');
      continue;
    }
    if (c === "'") { consumirCadena("'", false); continue; }
    if (c === '"') {
      i++;
      let cerrado = false;
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') { i += 2; continue; }
          i++;
          cerrado = true;
          break;
        }
        i++;
      }
      if (!cerrado) sinCerrar('un identificador entrecomillado');
      continue;
    }
    if (c === '$') {
      const resto = sql.slice(i);
      const etiqueta = /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(resto);
      if (etiqueta) {
        const delimitador = etiqueta[0];
        const cierre = sql.indexOf(delimitador, i + delimitador.length);
        if (cierre === -1) sinCerrar('un bloque de dólar');
        i = cierre + delimitador.length;
        continue;
      }
      i++;
      continue;
    }
    if (/[A-Za-z_\u0080-\uffff]/.test(c)) {
      const inicio = i;
      i++;
      while (i < n && /[A-Za-z0-9_$\u0080-\uffff]/.test(sql[i])) i++;
      const palabra = sql.slice(inicio, i);
      if (sql[i] === "'" && (palabra === 'E' || palabra === 'e')) {
        consumirCadena("'", true);
        continue;
      }
      sentencia.push(palabra.toUpperCase());
      continue;
    }
    if (c === ';') {
      revisarSentencia(sentencia);
      sentencia = [];
      i++;
      continue;
    }
    // Otros símbolos no afectan a la detección de sentencias; se omiten.
    i++;
  }
  revisarSentencia(sentencia);
}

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
    validarControlTransaccional(sql, archivo);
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
