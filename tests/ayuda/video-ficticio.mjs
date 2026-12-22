import assert from 'node:assert/strict';

function caja(tipo, ...partes) {
  const contenido = Buffer.concat(partes);
  const cabecera = Buffer.alloc(8);
  cabecera.writeUInt32BE(contenido.length + 8);
  cabecera.write(tipo, 4, 'ascii');
  return Buffer.concat([cabecera, contenido]);
}

// Inyecta en el códec del MP4 ficticio el encabezado esférico de la especificación
// Spatial Media V2. FFmpeg escribe moov detrás de mdat, por lo que no mueve los chunks.
export function marcarEsferica(mp4) {
  const esferica = caja('sv3d',
    caja('svhd', Buffer.alloc(4), Buffer.from('Casa Abierta ensayo\0')),
    caja('proj', caja('prhd', Buffer.alloc(16)), caja('equi', Buffer.alloc(20))));
  const prefijos = { moov: 0, trak: 0, mdia: 0, minf: 0, stbl: 0, stsd: 8, avc1: 78 };
  function explorar(datos) {
    const cajas = [];
    for (let offset = 0; offset < datos.length;) {
      const longitud = datos.readUInt32BE(offset);
      assert.ok(longitud >= 8 && offset + longitud <= datos.length);
      const tipo = datos.toString('ascii', offset + 4, offset + 8);
      const contenido = datos.subarray(offset + 8, offset + longitud);
      if (Object.hasOwn(prefijos, tipo)) {
        const n = prefijos[tipo];
        cajas.push(caja(tipo, contenido.subarray(0, n), explorar(contenido.subarray(n)),
          ...(tipo === 'avc1' ? [esferica] : [])));
      } else {
        cajas.push(datos.subarray(offset, offset + longitud));
      }
      offset += longitud;
    }
    return Buffer.concat(cajas);
  }
  return explorar(mp4);
}
