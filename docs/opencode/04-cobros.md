# Cobro por propiedad · T-062 a T-066

[Tracker](../tracker-plataforma-inmobiliaria.md) · [Piloto Premium](03-premium-y-3d.md)

Fase planificada tras evaluar T-048. Utilizar pruebas sintéticas y el entorno de pruebas del proveedor. Trabajar con los contratos reales de `app/premium.mjs` y las migraciones de PostgreSQL. Los archivos de pruebas mencionados abajo son entregables previstos. El precio, la pasarela y la habilitación de dinero real requieren decisiones comerciales explícitas.

<a id="t-062"></a>

## T-062 · Precio, duración y renovación

**Contexto.** Consultar resultados agregados del piloto, vigencias manuales, uso del recorrido y costos por casa. Identificar incertidumbres en precio, demanda y costo de renovación.

**Implementación.** Documentar una propuesta de importe en centavos USD por casa, vigencia, renovación, cancelación y devolución. Separar escenarios hipotéticos de condiciones aceptadas. Dejar una tabla de ejemplos con fecha inicial UTC, fecha de expiración, precio y saldos. Acordar qué sucede al renovar antes del vencimiento, retirar el inmueble o pedir un reembolso. Mantener el registro y la publicación básica gratuitos.

**Pruebas.** Recalcular una alta, una renovación vigente, una vencida y una devolución. Comprobar que al adquirir Premium para A la casa B permanece gratuita. Si falta decisión del responsable comercial, consignar el punto exacto a resolver.

**Evidencia.** Enlazar la decisión fechada y su versión junto con los cálculos y supuestos. Usar el estado bloqueado si falta la aprobación comercial.

<a id="t-063"></a>

## T-063 · Pasarela de pago

**Contexto.** Usar T-062 y documentación oficial vigente para comparar disponibilidad en El Salvador, liquidación en USD, comisiones, entorno de pruebas, firma de eventos y devoluciones. Indicar fuentes y fecha.

**Implementación.** Una vez elegida la pasarela, implementar en `app/pagos.mjs` un adaptador para crear y consultar órdenes de prueba. En `POST /api/casas/:id/pagos` verificar sesión, titularidad y material compatible. Tomar el precio del servidor y guardar orden, versión de tarifa, casa, moneda, importe y referencia única antes de redirigir al checkout alojado. Mantener la activación manual del piloto y separar credenciales por entorno.

**Pruebas.** Crear y ejecutar `node --test tests/T-063.test.mjs`. Simular pago aprobado, cancelado, rechazado, casa ajena y manipulación del precio. Repetir en sandbox autorizado con datos de prueba.

**Evidencia.** Comparativa, decisión, resultados simulados y de sandbox por separado. Registrar identificadores ficticios y evitar datos de tarjetas.

<a id="t-064"></a>

## T-064 · Confirmación y activación

**Contexto.** Usar las órdenes de T-063 y `aplicarCambioPremium(cliente, cambio)` de T-040. El retorno del navegador solo consulta el estado.

**Implementación.** Implementar el endpoint de eventos del proveedor según su contrato de autenticación, preservando los bytes originales cuando lo requiera la firma. Deducir cuenta y casa desde la orden local. Verificar confirmación, importe, moneda, entorno y referencia. En una transacción guardar el evento, bloquear la orden y aplicar la vigencia una sola vez por pago. Ignorar reenvíos ya procesados y retener discrepancias para conciliación.

**Pruebas.** Crear y ejecutar `node --test tests/T-064.test.mjs`. Cubrir dos entregas concurrentes, dos eventos del mismo pago, autenticación inválida, importe incorrecto y fallo a mitad de la transacción. Al reintentar debe existir una única activación.

**Evidencia.** Adjuntar matriz de eventos y conteos finales de órdenes y vigencias por casa, sin payloads privados.

<a id="t-065"></a>

## T-065 · Reembolsos y conciliación

**Contexto.** Las reglas aprobadas en T-062 determinan el efecto de una devolución sobre la vigencia. Separar concesiones manuales de las adquiridas por pago.

**Implementación.** Implementar en `tools/conciliar-pagos.mjs` una comparación de solo lectura por fecha y referencia entre movimientos locales y reporte de ensayo. Identificar faltantes, duplicados y diferencias de moneda o importe. Aplicar eventos confirmados de devolución mediante operaciones idempotentes y conservar el historial. Ante un evento tardío, consultar el estado vigente antes de modificar derechos. Registrar casos pendientes de resolución administrativa.

**Pruebas.** Crear y ejecutar `node --test tests/T-065.test.mjs`. Probar devolución total, parcial según política, evento duplicado, confirmación tardía y renovación independiente. Repetir la conciliación debe producir el mismo saldo.

**Evidencia.** Comparar importes en centavos antes y después, diferencias pendientes, derechos finales de las dos casas y registros de ensayo anonimizados.

<a id="t-066"></a>

## T-066 · Conversión e ingresos

**Contexto.** Utilizar solicitudes de T-041, activaciones de T-040 y pagos conciliados de T-065. Definir el periodo en hora de El Salvador y sus límites equivalentes en UTC.

**Implementación.** Crear una vista administrativa agregada con solicitudes únicas, activaciones manuales y pagadas por separado, renovaciones, devoluciones e ingreso neto según T-062. Mostrar la fórmula de conversión, la fecha de corte y el tratamiento de comisiones. Distinguir periodos sin solicitudes de una conversión de cero. Restringir consulta y exportación a administración.

**Pruebas.** Crear y ejecutar `node --test tests/T-066.test.mjs`. Usar dos propiedades, un reenvío de pago, una devolución, una activación manual y un periodo vacío. Comparar con totales calculados a mano y verificar rechazo a otro anunciante.

**Evidencia.** Publicar la tabla esperada y obtenida con valores ficticios, condiciones de corte, comprobación de acceso y resultado de conciliación.
