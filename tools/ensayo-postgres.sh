#!/usr/bin/env bash
set -euo pipefail

if [[ $# == 0 ]]; then
  printf 'Uso: bash tools/ensayo-postgres.sh comando [argumentos...]\n' >&2
  exit 2
fi

for dependencia in docker openssl; do
  command -v "$dependencia" >/dev/null || { printf 'Falta %s para PostgreSQL de ensayo.\n' "$dependencia" >&2; exit 1; }
done

nombre="casa-pg-$(openssl rand -hex 8)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
contenedor=''
red=''
limpiar() {
  if [[ -n "$contenedor" ]]; then docker rm -fv "$contenedor" >/dev/null || true; fi
  if [[ -n "$red" ]]; then docker network rm "$red" >/dev/null || true; fi
}
trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

red=$(docker network create --internal "$nombre")
contenedor=$(docker run --detach --name "$nombre" --network "$red" \
  --tmpfs /var/lib/postgresql:rw,nosuid,size=384m \
  --label traefik.enable=false --env POSTGRES_PASSWORD --env POSTGRES_USER=casa_ensayo \
  --env POSTGRES_DB=casa_ensayo postgres:18-alpine)

for ((intento=1; intento<=60; intento++)); do
  if docker exec "$contenedor" pg_isready -q -h 127.0.0.1 -U casa_ensayo -d casa_ensayo; then break; fi
  if ((intento == 60)); then printf 'PostgreSQL de ensayo no quedó disponible.\n' >&2; exit 1; fi
  sleep 1
done

direccion=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$contenedor")
[[ -n "$direccion" ]]
export TEST_DATABASE_URL="postgresql://casa_ensayo:${POSTGRES_PASSWORD}@${direccion}:5432/casa_ensayo"
unset POSTGRES_PASSWORD DATABASE_URL
printf 'PostgreSQL 18 de ensayo listo en una red interna, sin puertos publicados.\n'
"$@"
