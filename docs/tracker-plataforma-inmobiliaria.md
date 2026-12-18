# Casa Abierta · Tracker de implementación

[Ejecutar con OpenCode Go](opencode/README.md) · [Plan de trabajo](plan-plataforma-inmobiliaria.md) · [Código del piloto](https://github.com/RolandoGiron/realstate-sv-3d/tree/071d2c16b91b5c8d4a1a649cbb0b5e01001fb55f) · Rama `mvp-propia`

**Avance al publicar el plan el 16 de diciembre de 2026.** 66 tareas · 6 completadas · 42 pendientes · 18 planificadas. Para ver el recuento actual y la siguiente tarea ejecuta `node tools/opencode.mjs estado`.

La columna **Modelo Go** indica el identificador de ejecución dentro de `opencode-go/`. Pulsa el nombre de cada tarea para abrir su ficha. Los modelos de las seis tareas completadas son recomendaciones para futuras regresiones. Las primeras salidas corresponden a T-038 y T-048.

## Cómo actualizar este tracker

- **Estados.** 🟢 Completada · 🔵 En progreso · 🟣 En revisión · 🟠 Correcciones · 🟡 Pendiente · 🔴 Bloqueada · ⚪ Planificada.
- **Prioridad.** P0 indica una condición de salida del hito. P1 indica una mejora prevista que puede reprogramarse si se deja constancia de la decisión.
- **Responsable.** Se propone la función que responde por el resultado. Registrar la persona o modelo y la fecha en Evidencia. Una misma persona puede cubrir varias funciones.
- **Dependencias.** Cada referencia identifica una tarea previa. Las dependencias permiten solapar trabajo. Los hitos se publican en el orden del plan, con la opción de adelantar cobros después de validar el piloto Premium.
- **Cierre.** El ejecutor deja el trabajo en revisión con su evidencia. El revisor contrasta el diff, las pruebas y el criterio antes de cerrar la fila con una referencia al commit. Documentar dispositivos y entornos en las pruebas físicas. Mantener los datos reales y las credenciales fuera del tracker.
- **Bloqueos.** Registrar el motivo, la persona que puede resolverlo y la siguiente acción en Evidencia. Mantener el ID de cada tarea aunque se reprograme.

## Hito 0 · Piloto de referencia

Cada evidencia de código corresponde al [commit 071d2c1](https://github.com/RolandoGiron/realstate-sv-3d/commit/071d2c16b91b5c8d4a1a649cbb0b5e01001fb55f). Las verificaciones del 16 de diciembre se detallan al pie de la tabla.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-001 · [Ficha individual](opencode/00-piloto.md#t-001) | `minimax-m4` | P0 | Web | — | 🟢 Completada | La ficha entrega portada, datos y metadatos sociales en el HTML inicial. | [Ficha](../app/pagina.mjs) · Prueba 1 |
| T-002 · [Visor de fotos 360°](opencode/00-piloto.md#t-002) | `kimi-k3.1-pro` | P0 | Visor | T-001 | 🟢 Completada | El visor implementa proyección de panoramas, giro, zoom y selección de ambientes. | [Visor](../public/visor.js) · Inspección de código |
| T-003 · [Contacto](opencode/00-piloto.md#t-003) | `deepseek-v4.1-flash` | P0 | Backend | T-001 | 🟢 Completada | El contacto guarda consentimiento y campaña. El reintento conserva una sola referencia. | [Registro](../app/registro.mjs) · Pruebas 2 y 4 |
| T-004 · [Agenda persistente](opencode/00-piloto.md#t-004) | `deepseek-v4.1-flash` | P0 | Backend | T-003 | 🟢 Completada | Dos reservas en conflicto producen una confirmación y un rechazo. La cancelación libera el turno. | [Agenda](../app/agenda.mjs) · Pruebas 3 y 5 |
| T-005 · [Despliegue en Hostinger con Traefik](opencode/00-piloto.md#t-005) | `deepseek-v4.1-flash` | P0 | Operaciones | T-001, T-002, T-003, T-004 | 🟢 Completada | La demo responde por HTTPS y redirige las solicitudes HTTP. | [Dockerfile](../Dockerfile) · Comprobación pública del 16 dic. |
| T-006 · [Pruebas automatizadas del piloto](opencode/00-piloto.md#t-006) | `deepseek-v4.1-flash` | P0 | QA | T-001, T-002, T-003, T-004 | 🟢 Completada | Pasan las seis pruebas de ficha, registro, agenda, validación y configuración. | [Suite](../tests/piloto.test.mjs) · 6/6 el 16 dic. |

**Comprobaciones realizadas.** `node --test tests/piloto.test.mjs` terminó con seis pruebas aprobadas y cero fallos. La demo devolvió HTTP 301 hacia HTTPS y HTTP 200 con certificado válido en `/`, `/salud` y `/media/muestra/portada.jpg`. La respuesta de salud fue `{"estado":"ok"}`. El despliegue inicial y la reproducción de esa infraestructura desde Git se siguen por separado en T-005 y T-007.

La suite actual verifica el servidor y la agenda. Las pruebas de interacción con video, móvil y visor físico corresponden a T-047 y T-055.

## Hito 1 · Infraestructura y cuentas · Semanas 1–2

**Salida.** Dos anunciantes con correo verificado pueden iniciar sesión y operar con perfiles aislados. La migración se puede ensayar y revertir.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-007 · [Versionar infraestructura](opencode/01-cuentas-y-publicacion.md#t-007) | `deepseek-v4.1-flash` | P0 | Operaciones | T-005 | 🟢 Completada | Desde un checkout limpio, Compose valida la configuración de Traefik, la imagen por commit, el volumen y la salud en ensayo. |Base f317bad2489ba1459e657b3bfa7f7224944698ce · 16 dic. 2026 · Codex coordinador · Ensayo desde git archive de la base original: APP_IMAGE realstate-sv-3d:ensayo-f317bad2489ba1459e657b3bfa7f7224944698ce, ID f73ec050d2ea · SHA256 Compose c88724506dffbfd20d53a2ad1de9ce4938fe63657e668ee1be685eae3b5a1d14 · VPS como rolando: 13/13 pruebas T-007 aprobadas sin omisiones con SITE_DOMAIN realstate-sv-3d-ensayo.srv1533829.hstgr.cloud y T007_OTRO_ORIGEN https://realstate-sv-3d.srv1533829.hstgr.cloud solo lectura · HTTPS 200 y JSON de salud exacto sin redirecciones antes y después de recrear, HTTP 301 y TLS Lets Encrypt válido hasta 16 mar. 2027 · Marca aleatoria temporal y restaurada vincula HTTPS al contenedor; otro backend y redirecciones rechazados · Configuración base y servicio vinculados al Compose versionado, solo redes adaptables; usuario node, etiquetas, salud, volumen local propio sin opciones compartidas, etiquetas de proyecto correctas y config-hash completo · Recreación solo app con --no-deps y reinspección: 3a7eecc9adcd a 669d4d110956 con testigo b645c7382836bd65 persistente · Negativos de volumen, root, backend ajeno, redirecciones y montaje compartido aprobados sin mutaciones indebidas · npm test local: 14 aprobadas y 8 externas omitidas fuera del ensayo; diff --check correcto · Recursos ficticios del ensayo retirados; demo real con /salud ok y contenedor healthy · Hallazgos del último dictamen 2d3d5fd corregidos y comprobados en la suite final · Corrección final [75ae891](https://github.com/RolandoGiron/realstate-sv-3d/commit/75ae891b577268a5c829383007be9bb26da8baee), verificada técnicamente por el coordinador con 13 pruebas reales. Cierre autorizado explícitamente por el usuario en este chat el 16 dic. 2026: el coordinador Codex actúa como revisor y aprueba el cambio 75ae891 tras contrastar los hallazgos y las 13 pruebas reales del VPS. T-007 cerrada y dependencia de T-008 satisfecha. |
| T-008 · [PostgreSQL y migraciones](opencode/01-cuentas-y-publicacion.md#t-008) | `deepseek-v4.1-flash` | P0 | Datos | T-007 | 🟢 Completada | La base privada se inicializa con cuentas, casas, consultas y citas. Reaplicar migraciones conserva el esquema y los datos. | Base 871c0e5fe3720d103cb76a72e5fef46147729a22 · [7288e225](https://github.com/RolandoGiron/realstate-sv-3d/commit/7288e225bb05edc35106a20aa4ebaed02c505708) · Base f72d3595f78d12baafd3bc564bc6ea4d7e8f359f · [ce836d2b](https://github.com/RolandoGiron/realstate-sv-3d/commit/ce836d2b87e1b7cfad6b7ab1923ef01cc797e79d) · Base f72d3595f78d12baafd3bc564bc6ea4d7e8f359f · [4743db1c](https://github.com/RolandoGiron/realstate-sv-3d/commit/4743db1c3bc3130e5b56388fc4fee75287741066) · Base f72d3595f78d12baafd3bc564bc6ea4d7e8f359f · 17 dic. 2026 · Codex (GPT-6). Corregido el dictamen b777ab4 sobre aa4b585. En dos esquemas en v2, SET LOCAL y SET dejan tres migraciones nuevas y sus tablas solo en el destino original. Sin cambios de historial en el segundo esquema ni versiones nuevas al reaplicar. El rol casa_app recibe USAGE y operaciones de negocio en el esquema elegido. El ensayo limpia la cuenta en finally y verifica nuevo contenedor y mismo volumen. · PostgreSQL 18 aplicó [1,2] una vez. Reaplicación concurrente sin diferencias en columnas, tipos, índices, claves, restricciones, historial ni datos. Error intermedio y control transaccional indebido revierten. 002 rechaza pertenencia cruzada sin cambiar datos. Solape entre casas para un responsable deja una ganadora y un 23P01. Se aceptan turnos contiguos, otro responsable y reutilización tras cancelar. Probadas reversión del pool, desconexión, cola y cierre. · VPS con imagen 173c3280994d del árbol Git 034be194de0c82784aa562b0ac3fad4f54cec144. Caddy conservó datos previos. Traefik con TLS y HTTPS de salud y portada verificó f4980649e0d0 y su reemplazo f610e47153ef. PostgreSQL privado sin publicar puertos y con volumen persistente. Se denegaron CREATE, ALTER, lectura de historial y TRUNCATE con 42501. Reaplicar revoca permisos sobrantes o rechaza acceso efectivo de PUBLIC. · T-008, piloto y coordinador 31/31. T-007 en ensayo 13/13, incluido rechazo de un tercer contenedor y red pública. Cero omitidas y git diff --check correcto. · Codex CORREGIR · En migraciones/002-integridad-pertenencia.sql, el trigger consulta «casas» sin calificar: al insertar en otro esquema con search_path distinto puede consultar la tabla equivocada o fallar. Fija el esquema de la función y añade una prueba de inserción entre dos esquemas. Las pruebas informadas y diff --check terminaron con código 0. · 17 dic. 2026, corrección de 23ed605. La función de pertenencia fija el esquema al aplicarse 002. La prueba migra dos esquemas, cambia search_path a B e inserta en A. Se conserva la pertenencia de A. T-008 más piloto y coordinador 30/30, una omitida solo por requerir Traefik físico, diff --check correcto. · Codex BLOQUEADA · En tests/T-008.test.mjs quedó omitida la prueba física de Traefik tras la última corrección. La evidencia de despliegue corresponde a una imagen anterior, por lo que no demuestra el cambio completo en ce836d2. Ejecutar la verificación física con esa versión y registrar el resultado. · Reactivación comprobada por el coordinador. La imagen PostgreSQL y Traefik proviene del árbol 49ebc71be34a32345b39eeb7013e6b15f4ca36bd, idéntico al árbol de ce836d2b87e1b7cfad6b7ab1923ef01cc797e79d, ID sha256:596770dec55e30d1f06f458187ec1e1ec6af9cbb1eeac2ef0767099e4d8e3acb. La prueba física T-008 pasó 31/31 sin omisiones, incluida la pertenencia bajo search_path cambiado. App be60f1407d95 se recreó como d3ba6ef8ab18 y respondió por HTTPS; PostgreSQL d39fc3d3d81e quedó sano, aislado y sin puertos publicados. T-007 pasó 13/13 sin omisiones y recreó app como a5465acff84d, con TLS y volumen persistente. Caddy conservó la cuenta previa. diff --check pasó. · Codex APROBADA · La dependencia T-007 figura completada. La base de implementación registrada es f72d3595f78d12baafd3bc564bc6ea4d7e8f359f. El árbol ensayado 49ebc71be34a32345b39eeb7013e6b15f4ca36bd coincide con el de ce836d2; los cambios posteriores no modifican los archivos de T-008 examinados. La evidencia registra PostgreSQL 18, migraciones 1 y 2, reaplicación concurrente sin diferencias de esquema ni datos, reversión ante fallos, controles de permisos y la matriz de reservas exigida. También registra el ensayo físico de Traefik y PostgreSQL: T-008 31/31 y T-007 13/13, sin omisiones, con aislamiento y persistencia. La ejecución comunicada para la revisión actual terminó con 16 pruebas aprobadas y 16 omitidas; la evidencia del ensayo físico cubre las verificaciones externas omitidas en ella. git diff --check terminó con código 0. No se identificaron hallazgos reproducibles que impidan el cierre. |
| T-009 · [Migrar SQLite y ensayar restauración](opencode/01-cuentas-y-publicacion.md#t-009) | `deepseek-v4.1-flash` | P0 | Datos | T-008 | 🟡 Pendiente | Importar dos veces conserva conteos, referencias, estados y consentimientos. Restaurar la copia recupera la agenda y separa la muestra. | — |
| T-010 · [Registro gratuito](opencode/01-cuentas-y-publicacion.md#t-010) | `deepseek-v4.1-flash` | P0 | Backend | T-008 | 🟡 Pendiente | Una dirección válida crea una sola cuenta sin cobro. Se protege la contraseña con Argon2id y se controla el alta duplicada. | — |
| T-011 · [Verificación y recuperación](opencode/01-cuentas-y-publicacion.md#t-011) | `deepseek-v4.1-flash` | P0 | Backend | T-010 | 🟡 Pendiente | Los enlaces caducan y funcionan una sola vez. Cambiar la contraseña invalida las sesiones anteriores. | — |
| T-012 · [Sesiones](opencode/01-cuentas-y-publicacion.md#t-012) | `deepseek-v4.1-flash` | P0 | Backend | T-010, T-011 | 🟡 Pendiente | Iniciar y cerrar sesión funciona con cookies seguras. Una sesión revocada pierde acceso al panel. | — |
| T-013 · [Roles y permisos](opencode/01-cuentas-y-publicacion.md#t-013) | `deepseek-v4.1-flash` | P0 | Backend | T-011, T-012 | 🟡 Pendiente | El servidor aísla las cuentas incluso con IDs ajenos, exige correo verificado para publicar y reserva la administración al rol autorizado. | — |
| T-014 · [Perfil y panel](opencode/01-cuentas-y-publicacion.md#t-014) | `minimax-m4` | P0 | Web | T-013 | 🟡 Pendiente | Propietario, corredor e inmobiliaria pueden completar su perfil y volver a abrirlo con sus datos. | — |

**Compatibilidad del piloto.** T-009 asigna los registros históricos a la casa y al responsable originales. T-015 amplía ese esquema con las versiones de cada anuncio, conservando los identificadores de la migración.

## Hito 2 · Publicación y revisión · Semanas 3–4

**Salida.** Un mismo anunciante puede administrar varias casas y solicitar la revisión de cada versión. Para probar este hito se usan medios de muestra hasta integrar las cargas del hito 3.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-015 · [Modelo de propiedades y anuncios](opencode/01-cuentas-y-publicacion.md#t-015) | `deepseek-v4.1-flash` | P0 | Datos | T-008, T-009 | 🟡 Pendiente | Cada casa enlaza al anunciante y conserva un identificador, alias público único y versiones aprobada y pendiente independientes. | — |
| T-016 · [Formulario de venta y alquiler](opencode/01-cuentas-y-publicacion.md#t-016) | `minimax-m4` | P0 | Web | T-014, T-015 | 🟡 Pendiente | Se guarda un precio positivo en USD y se distingue importe de venta de renta mensual en formulario y vista previa. | — |
| T-017 · [Ubicación y características](opencode/01-cuentas-y-publicacion.md#t-017) | `minimax-m4` | P0 | Web | T-016 | 🟡 Pendiente | Se guardan departamento, municipio, zona, habitaciones, baños, parqueos y áreas diferenciadas. Solo se publica la ubicación aproximada. | — |
| T-018 · [Borradores](opencode/01-cuentas-y-publicacion.md#t-018) | `deepseek-v4.1-flash` | P0 | Backend | T-016 | 🟡 Pendiente | Al cerrar sesión y regresar se recupera el progreso. El borrador permanece privado y una edición antigua no pisa una posterior. | — |
| T-019 · [Mis propiedades](opencode/01-cuentas-y-publicacion.md#t-019) | `minimax-m4` | P0 | Web | T-014, T-015, T-018 | 🟡 Pendiente | Una cuenta crea y administra más de tres casas sin tope comercial y ve el estado de cada una. | — |
| T-020 · [Previsualización y envío](opencode/01-cuentas-y-publicacion.md#t-020) | `minimax-m4` | P0 | Web | T-017, T-018 | 🟡 Pendiente | El anunciante revisa la ficha y confirma permiso de publicación y contacto. Enviar dos veces la misma versión crea una sola solicitud. | — |
| T-021 · [Moderación y reportes](opencode/01-cuentas-y-publicacion.md#t-021) | `deepseek-v4.1-flash` | P0 | Administración | T-013, T-020 | 🟡 Pendiente | Administración aprueba una versión concreta, pide correcciones con motivo, atiende reportes y puede suspender cuentas. Cada decisión deja historial. | — |
| T-022 · [Cambios y bajas](opencode/01-cuentas-y-publicacion.md#t-022) | `deepseek-v4.1-flash` | P0 | Backend | T-019, T-021 | 🟡 Pendiente | Una edición espera nueva revisión. Pausar, vender, alquilar o retirar oculta la casa, detiene solicitudes y conserva el historial. | — |

## Hito 3 · Fotos y videos · Semanas 5–6

**Salida.** Una carga interrumpida se reanuda desde el teléfono. Administración puede revisar las versiones procesadas antes de su publicación.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-023 · [Almacenamiento en R2](opencode/02-medios-y-portal.md#t-023) | `deepseek-v4.1-flash` | P0 | Operaciones | T-007 | 🟡 Pendiente | El entorno de ensayo aísla originales y derivados. Se comprueba que un visitante carece de acceso directo a los originales. | — |
| T-024 · [Cargas privadas y reanudables](opencode/02-medios-y-portal.md#t-024) | `deepseek-v4.1-flash` | P0 | Backend | T-013, T-018, T-023 | 🟡 Pendiente | Se reanuda una carga por partes y se rechazan permisos vencidos o de otra casa. El navegador recibe solo permisos temporales. | — |
| T-025 · [Galería y portada](opencode/02-medios-y-portal.md#t-025) | `minimax-m4` | P0 | Web | T-024 | 🟡 Pendiente | Validar y optimizar fotos, eliminar metadatos sensibles, reordenar, elegir portada y retirar una foto se reflejan en la previsualización. | — |
| T-026 · [Validar video normal y 360°](opencode/02-medios-y-portal.md#t-026) | `kimi-k3.1-pro` | P0 | Medios | T-024 | 🟡 Pendiente | Verificar formato, duración, resolución, proyección y previsualización. Un MP4 plano de proporción 2:1 no se clasifica automáticamente como esférico. | — |
| T-027 · [Trabajador de FFmpeg](opencode/02-medios-y-portal.md#t-027) | `kimi-k3.1-pro` | P0 | Medios | T-008, T-026 | 🟡 Pendiente | El trabajo corre fuera de la aplicación web. Tras un reinicio recupera la cola y evita publicar salidas parciales o duplicadas. | — |
| T-028 · [Miniaturas y reproducción guiada](opencode/02-medios-y-portal.md#t-028) | `kimi-k3.1-pro` | P0 | Medios | T-027 | 🟡 Pendiente | Ambos tipos de video producen portada y versión convencional reproducible. El panorámico conserva además un derivado esférico privado. | — |
| T-029 · [Progreso y recuperación](opencode/02-medios-y-portal.md#t-029) | `minimax-m4` | P0 | Web | T-024, T-027 | 🟡 Pendiente | El panel distingue subida, procesamiento, resultado listo y fallo. El usuario puede cancelar, reintentar o reemplazar el archivo. | — |
| T-030 · [Control de consumo y limpieza](opencode/02-medios-y-portal.md#t-030) | `deepseek-v4.1-flash` | P0 | Operaciones | T-023, T-024, T-027 | 🟡 Pendiente | Se miden bytes y trabajos. Los límites se informan antes de subir. La limpieza elimina cargas abandonadas y conserva archivos con referencias activas. | — |

## Hito 4 · Portal gratuito · Semanas 7–8

**Salida.** Desde el registro hasta la primera visita, el flujo funciona en el entorno de ensayo y se verifica de nuevo tras el despliegue.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-031 · [Portada y catálogo móvil](opencode/02-medios-y-portal.md#t-031) | `minimax-m4` | P0 | Web | T-015, T-021, T-025 | 🟡 Pendiente | El catálogo muestra solo versiones aprobadas y disponibles. Las tarjetas presentan portada, operación, importe y zona en móvil y escritorio. | — |
| T-032 · [Búsqueda y filtros](opencode/02-medios-y-portal.md#t-032) | `minimax-m4` | P0 | Web | T-031 | 🟡 Pendiente | Combinar operación, ubicación, precio, habitaciones, baños y recorrido devuelve resultados coherentes. Compartir la URL conserva la consulta. | — |
| T-033 · [Fichas con enlace propio](opencode/02-medios-y-portal.md#t-033) | `minimax-m4` | P0 | Web | T-021, T-022, T-025 | 🟡 Pendiente | Dos casas tienen URL, ficha y portada distintas. El contenido publicado permanece accesible desde el HTML inicial y al recargar. | — |
| T-034 · [Reproductor gratuito](opencode/02-medios-y-portal.md#t-034) | `minimax-m4` | P0 | Web | T-028, T-033 | 🟡 Pendiente | Un visitante reproduce, pausa y adelanta el video guiado. Los recursos interactivos requieren autorización. Si el video falla, quedan fotos y contacto. | — |
| T-035 · [Contacto y agenda por casa](opencode/02-medios-y-portal.md#t-035) | `deepseek-v4.1-flash` | P0 | Backend | T-009, T-022, T-033 | 🟡 Pendiente | Se conserva el consentimiento y la referencia por casa. Un responsable evita reservas superpuestas incluso entre casas. Responsables distintos pueden coincidir. | — |
| T-036 · [Bandeja de interesados](opencode/02-medios-y-portal.md#t-036) | `minimax-m4` | P0 | Web | T-013, T-035 | 🟡 Pendiente | Cada anunciante filtra sus consultas y citas por casa, cambia el estado y recibe aviso de citas pendientes al retirar un anuncio. | — |
| T-037 · [WhatsApp y buscadores](opencode/02-medios-y-portal.md#t-037) | `minimax-m4` | P1 | Web | T-033 | 🟡 Pendiente | El botón comparte la ficha correcta. Su URL canónica, título e imagen social coinciden con la versión publicada. | — |
| T-038 · [Lanzamiento gratuito](opencode/02-medios-y-portal.md#t-038) | `deepseek-v4.1-flash` | P0 | Operaciones | T-006, T-022, T-029, T-030, T-032, T-034, T-036, T-037 | 🟡 Pendiente | Probar dos cuentas y tres casas en ensayo, respaldar, desplegar y verificar HTTPS, salud, catálogo, medios y aislamiento. Registrar versión y reversión. | — |

## Hito 5 · Premium manual por casa · Semanas 9–11

**Salida.** Cualquier visitante puede navegar la casa habilitada. Otra casa de la misma cuenta sigue con reproducción guiada.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-039 · [Derechos por propiedad](opencode/03-premium-y-3d.md#t-039) | `deepseek-v4.1-flash` | P0 | Backend | T-013, T-015, T-028 | 🟡 Pendiente | El servidor resuelve la vigencia por casa, estado y fecha. Una activación en A no habilita B. | — |
| T-040 · [Activación, renovación y vencimiento](opencode/03-premium-y-3d.md#t-040) | `deepseek-v4.1-flash` | P0 | Administración | T-021, T-039 | 🟡 Pendiente | Solo administración activa o revoca recorridos aprobados y compatibles. Quedan fechas, actor y motivo. Al vencer se recupera el modo gratuito. | — |
| T-041 · [Solicitar Premium](opencode/03-premium-y-3d.md#t-041) | `minimax-m4` | P1 | Web | T-019, T-040 | 🟡 Pendiente | El anunciante ve requisitos, selecciona una casa, envía una petición sin cobro y consulta su estado sin duplicarla. | — |
| T-042 · [Reproducir video esférico en WebGL](opencode/03-premium-y-3d.md#t-042) | `kimi-k3.1-pro` | P0 | Visor | T-002, T-028, T-034 | 🟡 Pendiente | La textura sigue los fotogramas, conserva la orientación al pausar, permite buscar en el tiempo y libera recursos al salir. | — |
| T-043 · [Zoom y giro](opencode/03-premium-y-3d.md#t-043) | `kimi-k3.1-pro` | P0 | Visor | T-042 | 🟡 Pendiente | Se gira, amplía, reduce y recentra en pausa y en reproducción mediante botones, gestos, ratón y teclado. | — |
| T-044 · [Editor de ambientes](opencode/03-premium-y-3d.md#t-044) | `minimax-m4` | P0 | Web | T-019, T-029, T-042 | 🟡 Pendiente | Se guardan nombres, tiempos y orientación de dos habitaciones. Se rechazan destinos ajenos y tiempos fuera de duración. | — |
| T-045 · [Puntos interactivos](opencode/03-premium-y-3d.md#t-045) | `kimi-k3.1-pro` | P0 | Visor | T-044 | 🟡 Pendiente | Se pasa de sala a dormitorio y de vuelta usando puntos visibles o una lista accesible, conservando la orientación prevista. | — |
| T-046 · [Proteger recursos Premium](opencode/03-premium-y-3d.md#t-046) | `deepseek-v4.1-flash` | P0 | Backend | T-040, T-042 | 🟡 Pendiente | Al revocar o vencer se corta la emisión de enlaces interactivos y caducan los previos. La ficha guiada sigue operativa. | — |
| T-047 · [Pruebas de dispositivos y rendimiento](opencode/03-premium-y-3d.md#t-047) | `kimi-k3.1-pro` | P0 | QA | T-043, T-045, T-046 | 🟡 Pendiente | Registrar equipo, navegador, tiempos de carga y fluidez en iPhone, Android y escritorio. Probar pérdida de WebGL y retorno a la ficha. | — |
| T-048 · [Piloto Premium](opencode/03-premium-y-3d.md#t-048) | `deepseek-v4.1-flash` | P0 | Producto | T-038, T-041, T-047 | 🟡 Pendiente | Ejecutar solicitud, activación, acceso anónimo, renovación, revocación y vencimiento con dos casas. Registrar uso y errores del piloto. | — |

## Hito 6 · Casas 3D caminables · Semanas 12–15

**Salida.** Se puede cruzar una puerta y volver al punto de inicio en un modelo autorizado, con navegación validada en los dispositivos previstos.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-049 · [Validar GLB](opencode/03-premium-y-3d.md#t-049) | `kimi-k3.1-pro` | P0 | Medios | T-048 | ⚪ Planificada | Se acepta un modelo autocontenido autorizado. Se rechazan archivos dañados y dependencias externas. | — |
| T-050 · [Optimizar la escena](opencode/03-premium-y-3d.md#t-050) | `kimi-k3.1-pro` | P0 | Medios | T-049 | ⚪ Planificada | Comparar peso, texturas y escala antes y después de optimizar. Conservar una medida de referencia verificable. | — |
| T-051 · [Integrar Three.js](opencode/03-premium-y-3d.md#t-051) | `kimi-k3.1-pro` | P0 | Visor | T-050 | ⚪ Planificada | Cargar el modelo bajo demanda, mostrar progreso y liberar recursos al salir. Un fallo devuelve al visitante a la ficha. | — |
| T-052 · [Movimiento y colisiones](opencode/03-premium-y-3d.md#t-052) | `kimi-k3.1-pro` | P0 | Visor | T-051 | ⚪ Planificada | Atravesar una puerta entre dos ambientes, respetar paredes y suelo, limitar el paso a zonas transitables y reiniciar la posición. | — |
| T-053 · [Controles móviles y ambientes](opencode/03-premium-y-3d.md#t-053) | `kimi-k3.1-pro` | P0 | Visor | T-052 | ⚪ Planificada | El visitante navega por tacto o teclado, elige un ambiente y regresa a la entrada sin atravesar geometría cerrada. | — |
| T-054 · [WebXR para Quest 3](opencode/03-premium-y-3d.md#t-054) | `kimi-k3.1-pro` | P0 | Visor | T-053 | ⚪ Planificada | Detectar compatibilidad, entrar por acción del usuario, navegar con mando y restaurar la vista normal al salir o denegar permisos. | — |
| T-055 · [Validación física y primera casa 3D](opencode/03-premium-y-3d.md#t-055) | `kimi-k3.1-pro` | P0 | QA | T-054 | ⚪ Planificada | Adjuntar prueba física en Quest 3, teléfono y escritorio, con rutas, rendimiento y revisión de privacidad antes de publicar. | — |

## Hito 7 · Reconstrucción desde capturas · Semanas 16–25

**Decisión en T-057.** Registrar si la calidad y el costo justifican automatizar. Si el experimento falla, mantener la carga de modelos preparados y marcar las tareas dependientes como bloqueadas con la causa.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-056 · [Prototipo con capturas autorizadas](opencode/03-premium-y-3d.md#t-056) | `kimi-k3.1-pro` | P0 | 3D | T-055 | ⚪ Planificada | Reconstruir una escena desde imágenes con solapamiento y documentar el resultado de otro conjunto con cobertura incompleta. | — |
| T-057 · [Evaluación de viabilidad](opencode/03-premium-y-3d.md#t-057) | `kimi-k3.1-pro` | P0 | Producto | T-056 | ⚪ Planificada | Medir escala, cobertura, errores, tiempo de cómputo, intervención humana y costo por casa. Registrar decisión y límites del piloto. | — |
| T-058 · [Asistente de captura](opencode/03-premium-y-3d.md#t-058) | `minimax-m4` | P0 | Web | T-057 | ⚪ Planificada | El teléfono guía la captura desde distintas posiciones y señala qué ambientes o vistas se deben repetir. | — |
| T-059 · [Generación en segundo plano](opencode/03-premium-y-3d.md#t-059) | `kimi-k3.1-pro` | P0 | 3D | T-058 | ⚪ Planificada | Un trabajo recuperable produce un modelo optimizado y privado o informa un error concreto de cobertura o procesamiento. | — |
| T-060 · [Revisión y corrección](opencode/03-premium-y-3d.md#t-060) | `kimi-k3.1-pro` | P0 | 3D | T-059 | ⚪ Planificada | Revisar escala, continuidad, privacidad y superficies transitables. Una versión rechazada puede corregirse antes de publicarla. | — |
| T-061 · [Publicar el modelo reconstruido](opencode/03-premium-y-3d.md#t-061) | `kimi-k3.1-pro` | P0 | Visor | T-060 | ⚪ Planificada | El modelo aprobado usa los mismos controles, permisos, caducidad y alternativa guiada que un GLB preparado. | — |

## Hito 8 · Monetización · Dos semanas tras la validación comercial

**Salida.** El anunciante obtiene Premium en la casa elegida al confirmar su pago. Se puede adelantar este hito después de T-048.

| ID y tarea | Modelo Go | Prioridad | Responsable | Depende de | Estado | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-062 · [Precio, duración y renovación](opencode/04-cobros.md#t-062) | `deepseek-v4.1-flash` | P0 | Producto | T-048 | ⚪ Planificada | Documentar la decisión comercial en USD por casa, vigencia, renovación, cancelación y reembolso, con datos del piloto. | — |
| T-063 · [Pasarela de pago](opencode/04-cobros.md#t-063) | `deepseek-v4.1-flash` | P0 | Backend | T-062 | ⚪ Planificada | Comparar proveedores para El Salvador y completar en entorno de pruebas un pago aprobado, uno rechazado y uno cancelado. | — |
| T-064 · [Confirmación y activación](opencode/04-cobros.md#t-064) | `deepseek-v4.1-flash` | P0 | Backend | T-063 | ⚪ Planificada | Una confirmación verificada por el servidor activa solo la casa comprada. Repetir el evento evita una segunda activación. | — |
| T-065 · [Reembolsos y conciliación](opencode/04-cobros.md#t-065) | `deepseek-v4.1-flash` | P0 | Operaciones | T-064 | ⚪ Planificada | Probar vencimiento, devolución y eventos fuera de orden. Conciliar importes y vigencias con el reporte del proveedor. | — |
| T-066 · [Conversión e ingresos](opencode/04-cobros.md#t-066) | `minimax-m4` | P1 | Producto | T-064, T-065 | ⚪ Planificada | El tablero compara solicitudes, activaciones, renovaciones, devoluciones e ingreso neto con un conjunto de pagos conciliados. | — |

## Evidencia de cada entrega

Al llegar a una salida, enlazar desde la fila de lanzamiento el commit desplegado, fecha, resultado de pruebas, entornos y limitaciones conocidas. Registrar la imagen anterior, el ensayo de recuperación y la comprobación posterior. Si falla una condición de salida, mantener el hito abierto y documentar la tarea que impide completarlo.
