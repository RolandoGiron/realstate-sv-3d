import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { open } from 'node:fs/promises';

function caja(tipo, ...partes) {
  const datos = Buffer.concat(partes);
  const encabezado = Buffer.alloc(8);
  encabezado.writeUInt32BE(datos.length + 8);
  encabezado.write(tipo, 4, 'ascii');
  return Buffer.concat([encabezado, datos]);
}

const contenedores = { trak: 0, mdia: 0, minf: 0, stbl: 0, stsd: 8, avc1: 78 };

// Spatial Media V2: orientación neutra y panorama completo. Se añade exclusivamente
// a un MP4 recién creado por nuestro codificador con moov al final, nunca al original.
export async function etiquetarEquirectangular(archivo, destino) {
  const etiqueta = caja('sv3d',
    caja('svhd', Buffer.alloc(4), Buffer.from('Casa Abierta\0')),
    caja('proj', caja('prhd', Buffer.alloc(16)), caja('equi', Buffer.alloc(20))));
  let aplicado = 0;
  let delta = 0;
  function moverIndices(cuerpo, tipo) {
    const bytes = tipo === 'stco' ? 4 : 8;
    if (cuerpo.length < 8) throw new Error('MP4_TABLA');
    const n = cuerpo.readUInt32BE(4);
    if (cuerpo.length !== 8 + n * bytes) throw new Error('MP4_TABLA');
    const nueva = Buffer.from(cuerpo);
    for (let offset = 8; offset < cuerpo.length; offset += bytes) {
      if (bytes === 4) nueva.writeUInt32BE(cuerpo.readUInt32BE(offset) + delta, offset);
      else nueva.writeBigUInt64BE(cuerpo.readBigUInt64BE(offset) + BigInt(delta), offset);
    }
    return nueva;
  }
  function reescribir(datos, padre) {
    const nuevas = [];
    for (let inicio = 0; inicio < datos.length;) {
      if (inicio + 8 > datos.length) throw new Error('MP4_ESTRUCTURA');
      const n = datos.readUInt32BE(inicio);
      if (n < 8 || inicio + n > datos.length) throw new Error('MP4_ESTRUCTURA');
      const tipo = datos.toString('ascii', inicio + 4, inicio + 8);
      const cuerpo = datos.subarray(inicio + 8, inicio + n);
      if (tipo !== 'sv3d' || padre !== 'avc1') {
        if (Object.hasOwn(contenedores, tipo)) {
          const prefijo = contenedores[tipo];
          if (cuerpo.length < prefijo) throw new Error('MP4_ESTRUCTURA');
          const hijos = reescribir(cuerpo.subarray(prefijo), tipo);
          if (tipo === 'avc1') aplicado++;
          nuevas.push(caja(tipo, cuerpo.subarray(0, prefijo), hijos,
            ...(tipo === 'avc1' ? [etiqueta] : [])));
        } else if (tipo === 'stco' || tipo === 'co64') nuevas.push(caja(tipo, moverIndices(cuerpo, tipo)));
        else nuevas.push(datos.subarray(inicio, inicio + n));
      }
      inicio += n;
    }
    return Buffer.concat(nuevas);
  }
  const f = await open(archivo);
  try {
    const total = (await f.stat()).size;
    const cabecera = Buffer.alloc(8);
    let finTipo = 0;
    for (let inicio = 0; inicio + 8 <= total;) {
      if ((await f.read(cabecera, 0, 8, inicio)).bytesRead !== 8) break;
      const n = cabecera.readUInt32BE();
      const tipo = cabecera.toString('ascii',4,8);
      if (n < 8 || inicio + n > total) break;
      if (inicio === 0 && tipo === 'ftyp') finTipo = n;
      if (tipo === 'moov') {
        if (inicio + n !== total || n > 16 * 1024 * 1024) throw new Error('MP4_INDICE');
        const cuerpo = Buffer.alloc(n - 8);
        if ((await f.read(cuerpo, 0, cuerpo.length, inicio + 8)).bytesRead !== cuerpo.length) throw new Error('MP4_INDICE');
        delta = caja('moov', reescribir(cuerpo, 'moov')).length;
        if (aplicado !== 1 || !finTipo || finTipo >= inicio) throw new Error('MP4_PISTA');
        aplicado = 0;
        const nueva = caja('moov', reescribir(cuerpo, 'moov'));
        async function* partes() {
          yield* createReadStream(archivo, { start: 0, end: finTipo - 1 });
          yield nueva;
          yield* createReadStream(archivo, { start: finTipo, end: inicio - 1 });
        }
        await pipeline(partes(), createWriteStream(destino, { flags: 'wx', mode: 0o600 }));
        return;
      }
      inicio += n;
    }
    throw new Error('MP4_INDICE');
  } finally { await f.close(); }
}
