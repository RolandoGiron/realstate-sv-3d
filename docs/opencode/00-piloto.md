# Verificación del piloto · T-001 a T-006

[Tracker](../tracker-plataforma-inmobiliaria.md) · [Versión de referencia](https://github.com/RolandoGiron/realstate-sv-3d/tree/071d2c16b91b5c8d4a1a649cbb0b5e01001fb55f)

Estas tareas están completadas. Usar las fichas para investigar una regresión o repetir la verificación en una copia de ensayo. Las pruebas numeradas se refieren a `tests/piloto.test.mjs` en el commit de referencia. Reabrir una tarea solo por una regresión confirmada.

<a id="t-001"></a>

## T-001 · Ficha individual

**Contexto.** `server.mjs` lee `config/muestra.json` y renderiza la ficha con `app/pagina.mjs`. La muestra identifica una casa ficticia.

**Implementación.** Revisar la selección de configuración y el HTML devuelto por `GET /`. Contrastar título, descripción, imagen social y consentimiento con los datos declarados. Al ampliar el catálogo, conservar un caso de regresión para la muestra y las fichas compartidas.

**Pruebas.** Ejecutar `node --test --test-name-pattern="ficha compartible|configuración real" tests/piloto.test.mjs`. Verificar HTML sin JavaScript, recursos autorizados, error ante configuración real incompleta y ausencia de acceso HTTP a archivos privados.

**Evidencia.** Anotar versión, resultados de las pruebas 1 y 6 y metadatos de la ficha de muestra.

<a id="t-002"></a>

## T-002 · Visor de fotos 360°

**Contexto.** `public/visor.js` proyecta fotografías panorámicas. La muestra incluye un ambiente. El MP4 de campaña corresponde a una pieza promocional.

**Implementación.** Revisar cómo `public/casa.js` pide `/api/recorrido`, abre el visor y recupera la fotografía al cerrar. En una copia local usar dos ambientes con panoramas 2:1, rumbo y nombres diferentes.

**Pruebas.** Ejecutar `node --test tests/piloto.test.mjs` y `node server.mjs`. Abrir la ficha local, comprobar giro, zoom, centrado, cambio de ambiente y salida con Escape. Simular una imagen ilegible y comprobar que se puede contactar. La suite automatizada comprueba la entrega de recursos.

**Evidencia.** Distinguir los resultados HTTP de la prueba visual, con navegador y dispositivo.

<a id="t-003"></a>

## T-003 · Contacto

**Contexto.** El formulario del piloto crea una solicitud de interesado en SQLite. El consentimiento conserva versión, responsable y origen de campaña.

**Implementación.** Seguir `POST /api/solicitudes` desde `server.mjs` hasta `validateEntry` y `saveEntry` en `app/registro.mjs`. Usar la base temporal del test, el mismo identificador para los reintentos y datos ficticios.

**Pruebas.** Ejecutar `node --test --test-name-pattern="contacto persistente|rechaza campos" tests/piloto.test.mjs`. Esperar 201 en alta, 200 con la misma referencia al repetir y 409 si cambia el contenido. Comprobar 422 sin consentimiento y 403 por origen externo.

**Evidencia.** Registrar estados HTTP y conteo final de registros sin publicar datos personales.

<a id="t-004"></a>

## T-004 · Agenda persistente

**Contexto.** `app/agenda.mjs` calcula horarios de El Salvador. `app/registro.mjs` reserva dentro de una transacción para la casa del piloto.

**Implementación.** Fijar el reloj de la prueba, tomar el primer turno libre, competir con dos solicitudes distintas y cancelar la reserva que ganó. Comprobar la duración original y la exclusión de fechas bloqueadas.

**Pruebas.** Ejecutar `node --test --test-name-pattern="dos visitantes|agenda respeta" tests/piloto.test.mjs`. Esperar un 201 y un 409, ausencia del turno ocupado y reaparición después de cancelar. T-035 amplía este contrato a múltiples responsables.

**Evidencia.** Dejar el resultado de las pruebas 3 y 5, indicando la zona horaria y el conflicto reproducido.

<a id="t-005"></a>

## T-005 · Despliegue en Hostinger con Traefik

**Contexto.** El servicio del piloto expone el puerto interno 3000, un volumen persistente y `/salud`. T-007 cubre su reproducción desde Git.

**Implementación.** Usar únicamente el dominio público autorizado. Leer el estado de la ficha, salud y portada. Si falla el certificado, registrar el fallo y el dominio afectado. Un diagnóstico de disponibilidad es de solo lectura.

**Pruebas.** En PowerShell, con `SITE_ORIGIN` configurado, ejecutar `curl.exe -fsS "$env:SITE_ORIGIN/salud"`. Verificar respuesta de salud, HTTP 200 en ficha y portada, TLS válido y redirección desde HTTP al mismo dominio. Evitar envíos al formulario real.

**Evidencia.** Fecha, versión conocida, códigos HTTP, resultado de TLS y limitaciones. Excluir datos de acceso al VPS.

<a id="t-006"></a>

## T-006 · Pruebas automatizadas del piloto

**Contexto.** La suite base usa `node:test` y `node:sqlite` con almacenamiento temporal. Es el control de regresión común.

**Implementación.** Comprobar `node --version` y usar Node 24 o posterior. Inspeccionar que cada prueba aísle directorio, servidor y conexiones, también al fallar. Mantener los casos originales al añadir cobertura.

**Pruebas.** Ejecutar `node --test tests/piloto.test.mjs`. En la versión de referencia deben pasar seis pruebas sin omisiones. Si un cambio intencional altera el contrato, documentar el caso equivalente y demostrarlo antes de actualizar la expectativa.

**Evidencia.** Registrar SHA, versión de Node, aprobadas, fallidas y omitidas. Las pruebas físicas y de infraestructura llevan evidencias separadas.
