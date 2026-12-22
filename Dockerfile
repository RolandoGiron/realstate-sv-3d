FROM node:24-bookworm-slim AS app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
WORKDIR /app
# Las dependencias se instalan desde el archivo de bloqueo antes de copiar el código,
# para reutilizar esta capa entre commits. Sin dependencias de desarrollo ni scripts de instalación.
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node app ./app
COPY --chown=node:node public ./public
COPY --chown=node:node tools/gestionar.mjs tools/migrar.mjs tools/importar-piloto.mjs tools/limpiar-medios.mjs ./tools/
COPY --chown=node:node migraciones ./migraciones
COPY --chown=node:node media/muestra ./media/muestra
COPY --chown=node:node config/muestra.json ./config/muestra.json
COPY --chown=node:node server.mjs ./
RUN mkdir -p /app/data /app/media/propia && chown node:node /app/data
USER node
EXPOSE 3000
CMD ["node","server.mjs"]


FROM app AS trabajador
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node tools/trabajar-medios.mjs ./tools/
USER node
CMD ["node","tools/trabajar-medios.mjs"]

FROM app AS web
