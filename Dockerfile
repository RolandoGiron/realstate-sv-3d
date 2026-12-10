FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
WORKDIR /app
COPY --chown=node:node app ./app
COPY --chown=node:node public ./public
COPY --chown=node:node tools/gestionar.mjs ./tools/gestionar.mjs
COPY --chown=node:node media/muestra ./media/muestra
COPY --chown=node:node config/muestra.json ./config/muestra.json
COPY --chown=node:node server.mjs package.json ./
RUN mkdir -p /app/data /app/media/propia && chown node:node /app/data
USER node
EXPOSE 3000
CMD ["node","server.mjs"]
