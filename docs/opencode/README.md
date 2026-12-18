# Casa Abierta · Guía de ejecución con OpenCode Go

[Tracker y asignaciones](../tracker-plataforma-inmobiliaria.md) · [Plan de producto](../plan-plataforma-inmobiliaria.md) · [Reglas del repositorio](../../AGENTS.md)

## Inicio rápido

Para ejecutar desde Linux sigue [la preparación del VPS](VPS.md). El checkout del servidor está en `/home/rolando/realstate-sv-3d`. Usa `bash tools/casa.sh instalar` una vez y abre OpenCode con `bash tools/casa.sh abrir` para heredar Node 24. El comando `/casa` utiliza Bash. En Windows puedes usar el ciclo directo de PowerShell descrito abajo.

Abre la carpeta del repositorio en OpenCode Desktop sobre la rama `mvp-propia`. Si la conexión de Go está pendiente, utiliza `/connect` y confirma los modelos en `/models`. Al abrir el proyecto, OpenCode descubre el comando y los agentes locales. Si actualizaste con la aplicación abierta, recarga el proyecto.

**En OpenCode escribe `/casa`.** Procesa una tarea por invocación. Escoge la primera habilitada según el orden del tracker y sus dependencias. El coordinador entrega la ficha al especialista indicado, espera el commit y pide una revisión independiente al CLI de Codex. Cuando termine, vuelve a usar `/casa` para continuar. Si hay una entrega pendiente de revisión, se atiende antes de iniciar otra.

**Desde PowerShell**, en la raíz del proyecto, puedes ejecutar directamente el mismo ciclo con el modelo elegido por programa. Usa esta vía cuando quieras seleccionar un ID concreto o evitar la sesión adicional del coordinador.

```powershell
node tools/opencode.mjs ejecutar
```

| Comando desde la raíz | Resultado |
| --- | --- |
| `node tools/opencode.mjs estado` | Cuenta tareas por estado e identifica el siguiente ID y modelo. |
| `node tools/opencode.mjs ficha T-052` | Muestra las instrucciones y requisitos de cualquier tarea, incluso futura. |
| `node tools/opencode.mjs preparar` | Comprueba rama y cambios locales, muestra la ficha que se enviaría e imprime la base de Git. |
| `node tools/opencode.mjs modelos` | Consulta el catálogo de OpenCode y valida los identificadores de Go. |
| `node tools/opencode.mjs ejecutar T-007` | Ejecuta ese ID si está habilitado y revisa su entrega. |
| `node tools/opencode.mjs revisar` | Reintenta la revisión del último commit de una tarea en revisión. |
| `git log -8 --oneline` | Muestra las entregas y los dictámenes locales más recientes. |

Los comandos de consulta y preparación funcionan sin enviar una tarea a un modelo. `ejecutar` usa tu conexión de OpenCode Go y `revisar` tu sesión de Codex. El listado de modelos indica disponibilidad en el catálogo. La autenticación, la cuota y las preferencias de consumo dependen de tus cuentas. El coordinador conserva las preferencias existentes y se detiene si falla un cliente.

## Modelos recomendados

Las asignaciones son decisiones de trabajo para este proyecto. Cada fila del [tracker](../tracker-plataforma-inmobiliaria.md) enlaza su ficha y muestra el modelo preciso. El prefijo del proveedor es `opencode-go/`.

| Uso | Identificador completo | Cómo se asigna |
| --- | --- | --- |
| Despacho en Desktop | `opencode-go/deepseek-v4.1-flash` | Lee la selección calculada por Node, delega una tarea y pide revisión. |
| Datos e integridad | `opencode-go/deepseek-v4.1-flash` | `casa-datos` para infraestructura, transacciones, sesiones, permisos, migraciones, pagos y coordinación de entregas. |
| Producto y web | `opencode-go/minimax-m4` | `casa-web` para formularios, navegación, estados de la interfaz, catálogo y paneles. |
| Medios y 3D | `opencode-go/kimi-k3.1-pro` | `casa-visor` para tratamiento de video, proyecciones, GLB, WebXR y validación espacial. |
| Revisión | Codex CLI, modelo configurado localmente | Revisa el cambio completo en modo de solo lectura. El programa valida el dictamen y registra la decisión en Git. |

La vía de terminal pasa el identificador completo a `opencode run --model`. En Desktop, `/casa` usa el [comando](../../.opencode/commands/casa.md) y los [subagentes](../../.opencode/agents/) con modelo propio. El cambio entre tareas se decide por el tracker. Para reasignar una ficha a otro especialista disponible, cambia solo su celda **Modelo Go** y valida las pruebas. Para reemplazar un modelo retirado, actualiza también la definición de su agente. Mantén una correspondencia única entre modelo y especialista.

## Fichas de trabajo

| Tareas | Instrucciones |
| --- | --- |
| T-001 a T-006 | [Verificación del piloto](00-piloto.md) |
| T-007 a T-022 | [Infraestructura, cuentas y publicación](01-cuentas-y-publicacion.md) |
| T-023 a T-038 | [Medios y portal gratuito](02-medios-y-portal.md) |
| T-039 a T-061 | [Premium 360°, navegación 3D y reconstrucción](03-premium-y-3d.md) |
| T-062 a T-066 | [Monetización y conciliación](04-cobros.md) |

Cada ficha identifica contexto, cambios previstos, pruebas y evidencia de cierre. El tracker añade dependencias, responsable funcional y resultado esperado. Utiliza las interfaces compartidas entre las fichas y el código que ya exista en la rama. Una prueba nombrada para una tarea nueva se escribe como parte de esa tarea.

## Requisitos locales y servicios

- Node.js 24 o posterior, Git con identidad configurada y un checkout de `mvp-propia`. Solo T-007 admite el archivo local inicial `compose.traefik.yaml` pendiente de versionar. En otro equipo, reconstruye esa variante siguiendo T-007 si falta.
- OpenCode Desktop o CLI con Go conectado y Codex CLI con sesión iniciada. En Windows se detecta el ejecutable empaquetado en `%LOCALAPPDATA%\Programs\ai.opencode.desktop\resources\opencode-cli.exe`. Para rutas diferentes define `OPENCODE_BIN` o `CODEX_BIN` en el entorno con la ruta del ejecutable, sin argumentos. El cliente de escritorio debe heredar esas variables.
- T-007 requiere Docker Compose y acceso autorizado a un entorno de ensayo con Traefik para demostrar persistencia y TLS. Desde T-008 usa PostgreSQL desechable para pruebas de datos. Elige una base distinta a producción. Consulta las fichas para correo simulado, R2, FFmpeg, material autorizado y equipos físicos.

### Ensayo de tareas de datos

En el VPS, prepara una base PostgreSQL 18 temporal en una red interna y abre OpenCode con el entorno de ensayo heredado:

```bash
sg docker -c 'bash tools/casa.sh ensayo abrir'
```

Para ejecutar una ficha y revisarla usando la misma base temporal, usa `sg docker -c 'bash tools/casa.sh ensayo ejecutar T-009'`. Para repetir solo las pruebas de una ficha y sus controles, usa `sg docker -c 'bash tools/casa.sh ensayo pruebas tests/T-009.test.mjs tests/piloto.test.mjs tests/opencode.test.mjs'`. La base se elimina al salir. Este lanzador sirve para tareas de datos. Las fichas que requieren Traefik siguen sus pasos de ensayo físico.

En cada ficha, comprueba un caso válido y los errores que deben rechazar o revertir datos. En las correcciones reproduce primero el caso indicado por la revisión. Registra la base de Git, el SHA del ensayo, los conteos, las omisiones y los casos negativos. El revisor agrupa en un dictamen los problemas reproducibles que impiden cerrar la ficha.
- Si se necesita una decisión comercial, una credencial, una prueba en Quest o una autorización externa, registra el bloqueo con precisión. Un bloqueo deja disponibles las tareas independientes que ya cumplan sus dependencias.

## Revisión de cada commit

1. El ejecutor comprueba el SHA de partida. Puede concretar la preparación de la ficha que tiene asignada sin cambiar sus condiciones de salida. Entrega un único commit local con asunto `T-XXX: descripción`, tests y cambios en las columnas Estado y Evidencia de su fila. Adjunta fecha, modelo, resultados y evidencia de aceptación. La fila queda **En revisión** o **Bloqueada**.
2. El coordinador verifica el commit, limita la edición del tracker a la propia fila, comprueba el diff y vuelve a ejecutar las pruebas del piloto, las del coordinador y la prueba técnica de la tarea. T-062 es una decisión comercial documentada.
3. Codex lee el diff acumulado desde la base original, incluso después de varias correcciones. Examina el contrato, los casos de fallo y las pruebas externas. El programa recibe un dictamen estructurado, comprueba que el SHA siga vigente y crea un segundo commit local que solo registra la revisión. Una prueba fallida impide la aprobación.
4. **Aprobada** habilita dependencias. **Correcciones** da prioridad a la misma tarea con los hallazgos. **Bloqueada** exige resolver la causa y registrar evidencia explícita de reactivación antes de volver a revisión. Si se interrumpe una revisión, conserva la base original y anota que se reanuda. **Planificada** se habilita cambiando la fila a **Pendiente** cuando se decida iniciar esa fase. T-058 requiere además una decisión favorable de T-057.

El ciclo se activa al usar `/casa` o el comando de terminal. Para revisar una entrega hecha por otra vía, trae el commit a la rama y usa `revisar` con la fila en revisión y el asunto acordado. Los commits de ejecución y revisión quedan locales hasta que se publiquen. Después de comprobarlos, `git push origin mvp-propia` comparte el avance en GitHub.

## Cómo retomar

- **Cliente interrumpido o cuota agotada.** Comprueba `git status -sb` y `git log -3 --oneline`. Si existe un commit en revisión, usa `node tools/opencode.mjs revisar`. Si hay cambios parciales, revisa y completa esa misma entrega antes de continuar.
- **Bloqueo resuelto.** Si hubo implementación parcial, vuelve la fila a **Correcciones** con `Base <SHA completo anterior al primer cambio>` al inicio de Evidencia. Si solo faltaba un requisito y aún no hay código, vuelve a **Pendiente**. Registra por separado el cambio de estado.
- **Revisión interrumpida por cambios concurrentes.** Conserva ambas versiones y comprueba la historia antes de reintentar. El archivo `casa-opencode.lock` dentro del directorio Git contiene el PID del proceso de terminal. Retíralo únicamente tras verificar que el proceso terminó. Usa una sola vía de ejecución a la vez por checkout.
- **Regresión del coordinador.** Ejecuta `node --test tests/piloto.test.mjs tests/opencode.test.mjs`. La prueba de integración crea un repositorio temporal con clientes simulados para comprobar asignación, corrección, revisión acumulada y commits sin consumir cuota de IA.

[Catálogo Go](https://opencode.ai/docs/console/go/) · [Comandos](https://opencode.ai/docs/commands/) · [Agentes](https://opencode.ai/docs/agents/) · [Codex no interactivo](https://developers.openai.com/codex/noninteractive/)
