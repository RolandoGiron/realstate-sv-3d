# T-038 · Lanzamiento del portal gratuito

El 23 de diciembre de 2026 se desplegó el commit `64462ac57ac88e171e7e4d908b6bee618623b81f` en el proyecto Docker `realstate-sv-3d-ensayo` del VPS. Traefik termina HTTPS, PostgreSQL 18 opera en la red privada y la aplicación y el trabajador usan los depósitos R2 de ensayo. El dominio de producción tiene su propio proyecto e imagen, `realstate-sv-3d:071d2c16b91b`. [Catálogo de ensayo](https://realstate-ensayo.srv1533829.hstgr.cloud/catalogo)

| Servicio | Imagen desplegada | Identificador de imagen |
| --- | --- | --- |
| Web | `realstate-sv-3d:ensayo-64462ac57ac8` | `sha256:96df998aca169369498fa301c177576777a649a6e59b00dc743495ccd4c57640` |
| Trabajador | `realstate-sv-3d:trabajador-64462ac57ac8` | `sha256:e50a6aed20e6d5abfa6ac972700b315b664ada929f27998e1213cf06e58226cb` |

Las imágenes se construyeron desde `git archive` con la revisión completa en `org.opencontainers.image.revision`. El corte aplicó las migraciones 020 y 021. La configuración privada de Compose quedó con las etiquetas de la tabla.

## Verificación

- La suite completa, con PostgreSQL 18 desechable, R2 de ensayo, FFmpeg y Chromium, registró 154 aprobadas y cero fallos. Las diez omisiones fueron ocho comprobaciones físicas opcionales de T-007, una de T-008 y el ensayo de T-038 que se ejecutó a continuación contra el despliegue.
- T-038 pasó una prueba en 19,58 s con dos anunciantes y un administrador ficticios. Verificó la redirección HTTP, el certificado TLS, `/salud` y el catálogo. Las cuentas se verificaron en el buzón local. Cada casa pasó por borrador, revisión y aprobación.
- El trabajador generó la guía a partir de un MP4 de dos partes en R2. Finalizar tras la primera parte devolvió 409 y la renovación reutilizó lo recibido. El video público devolvió 206 para 128 bytes. La retirada devolvió 404 para la ficha, su imagen social y su agenda.
- El contacto devolvió 201 y apareció al filtrar contactos gestionados. La competencia entre dos casas del mismo responsable dio 201 y 409, otra cuenta pudo reservar a la misma hora y el reintento mantuvo la referencia. La lectura y la edición cruzadas devolvieron 404. El retiro registró un aviso interno con una cita pendiente.
- Chromium, a 360 px sobre HTTPS, reprodujo, pausó y adelantó el video a 3 s. La agenda mostró turnos y el ancho de la página coincidió con el de la pantalla.

Quedaron disponibles dos fichas identificadas como ensayo para repetir la navegación. [Ficha con video](https://realstate-ensayo.srv1533829.hstgr.cloud/casas/casa-67055c90d6e542508c8038caf3470847) · [Ficha con fotos](https://realstate-ensayo.srv1533829.hstgr.cloud/casas/casa-0bc8040d12ef4ce3847e2323690ae702)

```bash
sg docker -c 'T038_ORIGEN=https://realstate-ensayo.srv1533829.hstgr.cloud bash tools/casa.sh pruebas tests/T-038.test.mjs'
```

## Respaldo y reversión ensayada

Los directorios privados `~/.local/share/casa-abierta/respaldos/hito4-antes-64462ac57ac8` y `hito4-despues-64462ac57ac8` contienen la copia PostgreSQL, la copia consistente SQLite, las referencias de imagen y `SHA256SUMS`. El respaldo PostgreSQL anterior se tomó con la aplicación y el trabajador detenidos antes de migrar.

Se restauró el respaldo anterior en 0,799 s de `pg_restore` en PostgreSQL 18 en una red Docker interna. La imagen anterior `realstate-sv-3d:ensayo-327ecc9f4cae` arrancó con esa base y la copia SQLite. En el entorno restaurado, `/` y `/salud` devolvieron 200 y se confirmaron las 19 migraciones originales.

La conciliación restauró por separado los dos respaldos y comparó las referencias de consultas y citas. Las restauraciones tardaron 0,619 s y 0,735 s. El respaldo posterior conservó las cuatro consultas y las tres citas nuevas del ensayo, con cero referencias ausentes. Una reversión después de admitir escrituras requiere conservar ese respaldo posterior y conciliar las referencias antes de reabrir escrituras sobre la versión recuperada.
