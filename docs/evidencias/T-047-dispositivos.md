# T-047 · Visor Premium en dispositivos

Fecha de medición: 23 de diciembre de 2026. Despliegue web de ensayo `726f43034a1e`. Las dos fichas contienen datos y medios ficticios.

- [Casa Premium 360° con Sala y Dormitorio a 3,5 s](https://realstate-ensayo.srv1533829.hstgr.cloud/casas/casa-3faf0ce96a134b2b98d757025df1624e)
- [Casa gratuita con video guiado](https://realstate-ensayo.srv1533829.hstgr.cloud/casas/casa-1ee09e211b054cc0abb7b2eabdd94d59)

| Equipo y sistema | Navegador | Condiciones | Clic a primer fotograma | Dibujos por segundo | Cuadros perdidos | Recursos WebGL tras cerrar |
| --- | --- | --- | --- | --- | --- | --- |
| VPS Linux 6.8.0-147-generic x86_64 | Chromium 158.0.8127.0 | Contexto nuevo, 1280 × 800, SwiftShader, HTTPS | 257 ms | 14 | 23 de 44 | 0 |
| VPS Linux 6.8.0-147-generic x86_64 | Chromium 158.0.8127.0 | Reapertura en el mismo contexto, 1280 × 800, SwiftShader, HTTPS | 134 ms | 15 | 15 de 38 | 0 |
| iPhone físico | Safari | Pendiente | — | — | — | — |
| Android físico | Chrome | Pendiente | — | — | — | — |
| Escritorio con teclado y ratón | Navegador y versión por registrar | Pendiente | — | — | — | — |

El navegador automatizado se ejecutó en el VPS sin limitar latencia ni ancho de banda. El primer fotograma corresponde a la primera llamada WebGL de dibujo tras cargar la textura. Los dibujos por segundo incluyen los actualizados al girar. Se contaron texturas, búferes y programas desde su creación hasta su liberación. La segunda apertura conserva el contexto del navegador y solicita de nuevo el enlace firmado.

## Repetición en un equipo físico

1. En una ventana privada, abre la ficha Premium, pulsa **Recorrer en 360°** y mide el tiempo hasta ver el panorama. Repite en la misma ventana después de cerrar el visor.
2. Reproduce el video, gira con un dedo o con el ratón, pausa y busca otro punto de la línea de tiempo. Ajusta el zoom con dos dedos o con los controles. En escritorio, repite el giro con las flechas del teclado.
3. Pasa de **Sala** a **Dormitorio** y vuelve a **Sala**. Comprueba que el video pausado conserva ese estado durante el cambio.
4. Cierra el visor y comprueba que siguen disponibles las fotos, el video guiado, el formulario de contacto y el selector de horarios. Abre la casa gratuita y reproduce su video guiado.
5. Registra equipo, sistema y navegador con sus versiones, red utilizada, tiempos de las dos aperturas, fluidez observada y fallos. Si tienes inspector remoto, registra también los cuadros perdidos y el recuento de recursos WebGL.

La vigencia Premium de la ficha de ensayo termina el 25 de diciembre de 2026 a las 19:50, hora de El Salvador. Después, la ficha conserva el video guiado.

## Prueba automatizada

Con Chromium y Playwright disponibles, define `T034_CHROME`, `T034_PLAYWRIGHT`, `T047_FICHA_PREMIUM` y `T047_FICHA_GRATUITA` y ejecuta `bash tools/casa.sh pruebas tests/T-047.test.mjs`.

Las dos pruebas de T-047 pasaron. En el VPS se comprobó el giro con teclado y ratón, el zoom, la pausa, la búsqueda a 2 s, el cambio de ambiente y el cierre. En el caso de pérdida de WebGL por HTTPS se mantuvieron visibles fotos, video guiado, contacto y horarios. El video guiado de la casa gratuita cargó su primer fotograma. Los casos locales de pérdida de WebGL, rechazo de reproducción y corte de red liberaron los recursos y devolvieron el foco al botón del recorrido.

El conjunto T-047, T-046, piloto y coordinador pasó 16 pruebas sin omisiones, con Chromium, R2 y PostgreSQL 18 de ensayo. Se observaron pérdidas de cuadros con SwiftShader. La fluidez en dispositivos físicos sigue pendiente de medición.
