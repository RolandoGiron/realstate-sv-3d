const minute = 60000;
const localOffset = '-06:00'; // El Salvador uses UTC-6 year-round. The agenda serves one home in SV.
export function fromSlot(key) {
  return new Date(key + ':00' + localOffset);
}
export function availableSlots(schedule, reserved = [], now = new Date()) {
  const busy = reserved.map(r => [fromSlot(r.horario).valueOf(), fromSlot(r.horario).valueOf() + r.duracion * minute]);
  const earliest = now.valueOf() + schedule.anticipacionHoras * 60 * minute;
  const today = new Date(now.valueOf() - 6 * 60 * minute);
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const blocked = new Set(schedule.fechasBloqueadas);
  const slots = [];
  for (let index = 0; index < schedule.diasVisibles; index++) {
    const date = new Date(midnight + index * 86400000);
    const day = date.toISOString().slice(0,10);
    if (blocked.has(day)) continue;
    for (const time of [...(schedule.semanal[date.getUTCDay()] || [])].sort()) {
      const id = day + 'T' + time;
      const start = fromSlot(id).valueOf();
      const end = start + schedule.duracionMin * minute;
      if (start >= earliest && !busy.some(([s,e]) => start < e && end > s)) {
        slots.push({id, inicio:new Date(start).toISOString(), fin:new Date(end).toISOString()});
      }
    }
  }
  return slots;
}
