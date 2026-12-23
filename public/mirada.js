export const radianes = grados => grados * Math.PI / 180;

export function miradaInicial(rumbo = 0, inclinacion = 0) {
  return { giro: radianes(rumbo), inclinacion: radianes(inclinacion), campo: 75 };
}

export function girar(mirada, horizontal, vertical = 0) {
  mirada.giro += horizontal;
  mirada.inclinacion = Math.max(-1.48, Math.min(1.48, mirada.inclinacion + vertical));
}

export function ajustarCampo(mirada, campo) {
  mirada.campo = Math.max(35, Math.min(100, campo));
}
