import { hostname } from 'node:os';
import { setTimeout as esperar } from 'node:timers/promises';
import { createPool, databaseUrl } from '../app/db.mjs';
import { crearAlmacenamiento } from '../app/almacenamiento.mjs';
import { procesarTurno } from '../app/trabajador-video.mjs';

const pool = createPool(databaseUrl());
const almacen = crearAlmacenamiento();
const trabajador = hostname() + ':' + process.pid;
let salir = false;
for (const evento of ['SIGINT','SIGTERM']) process.on(evento, () => { salir = true; });
try {
  do {
    try {
      const encontrado = await procesarTurno({ pool, almacen, trabajador });
      if (!encontrado && process.argv.includes('--una-vez')) break;
      if (!encontrado) await esperar(3000);
    } catch {
      process.stderr.write('La cola de medios no está disponible. Reintentando.\n');
      if (process.argv.includes('--una-vez')) process.exitCode = 1;
      await esperar(4000);
    }
  } while (!salir && !process.argv.includes('--una-vez'));
} finally { await pool.close(); }
