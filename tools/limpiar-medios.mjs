import { createPool, databaseUrl } from '../app/db.mjs';
import { crearAlmacenamiento } from '../app/almacenamiento.mjs';
import { limpiarMedios } from '../app/consumo-medios.mjs';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--aplicar')) {
  process.stderr.write('Uso: node tools/limpiar-medios.mjs [--aplicar]\n');
  process.exitCode = 1;
} else {
  const pool = createPool(databaseUrl());
  try {
    const aplicar = args.includes('--aplicar');
    console.log(JSON.stringify({ aplicar, ...await limpiarMedios(pool, crearAlmacenamiento(), { aplicar }) }));
  } finally { await pool.close(); }
}
