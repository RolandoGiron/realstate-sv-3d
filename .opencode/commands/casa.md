---
description: Ejecutar una tarea disponible de Casa Abierta y pedir revisión a Codex
model: opencode-go/glm-5.3-flash
---

Coordina una única tarea desde la raíz de este proyecto. Este comando no requiere argumentos.

!`node tools/opencode.mjs preparar`

Si la salida indica PARAR, informa el motivo y termina. Si indica REVISAR, ejecuta únicamente
`node tools/opencode.mjs revisar` y comunica el dictamen. Si indica EJECUTAR, usa la herramienta
de subagentes para delegar una vez al agente exacto que indica la salida. Pásale el ID, la base
y la ficha completos. Espera su informe. Si el agente o el modelo no están disponibles, detente.
No implementes tú ni sustituyas al especialista.

Después del commit del especialista, ejecuta `node tools/opencode.mjs revisar T-XXX SHA_BASE`
en esta raíz. Sustituye T-XXX por el ID y SHA_BASE por los 40 caracteres de la base recibida.
Si informa un bloqueo, conserva el trabajo y explica qué falta. Termina con el resultado, SHA,
pruebas y siguiente paso. No encadenes otra tarea ni hagas push.
