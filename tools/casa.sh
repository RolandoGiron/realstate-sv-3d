#!/usr/bin/env bash
set -euo pipefail

# Arranque Linux. Se invoca con bash para funcionar también tras un checkout de Git.
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
runtime_dir="${XDG_DATA_HOME:-$HOME/.local/share}/casa-abierta"
export PATH="$runtime_dir/node/bin:$HOME/.opencode/bin:$HOME/.local/bin:$PATH"
export CASA_OPENCODE_STANDALONE=1
cd -- "$project_dir"

valid_node() {
  command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' >/dev/null 2>&1
}

install_node() {
  if valid_node; then
    printf 'Node disponible: %s\n' "$(node --version)"
    return
  fi
  for dependency in curl tar sha256sum; do
    command -v "$dependency" >/dev/null || { printf 'Falta %s. Instálalo con el administrador de paquetes.\n' "$dependency" >&2; exit 1; }
  done
  local arch archive work checksum
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) printf 'Arquitectura sin soporte en este instalador.\n' >&2; exit 1 ;;
  esac
  mkdir -p -- "$runtime_dir"
  work="$(mktemp -d "$runtime_dir/descarga.XXXXXX")"
  trap 'rm -rf -- "$work"' RETURN
  curl --fail --silent --show-error --location https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o "$work/SHASUMS256.txt"
  archive="$(awk -v arch="$arch" '$2 ~ ("^node-v24[.][0-9]+[.][0-9]+-linux-" arch "[.]tar[.]xz$") { print $2 }' "$work/SHASUMS256.txt")"
  [[ "$archive" =~ ^node-v24\.[0-9]+\.[0-9]+-linux-(x64|arm64)\.tar\.xz$ ]] || { printf 'No se pudo resolver el archivo oficial Node 24.\n' >&2; exit 1; }
  curl --fail --silent --show-error --location "https://nodejs.org/dist/latest-v24.x/$archive" -o "$work/$archive"
  checksum="$(awk -v archive="$archive" '$2 == archive {print $1}' "$work/SHASUMS256.txt")"
  printf '%s  %s\n' "$checksum" "$work/$archive" | sha256sum --check --status
  mkdir -- "$work/node"
  tar -xJf "$work/$archive" -C "$work/node" --strip-components=1
  # No reemplazar una instalación existente si el usuario está investigando un fallo.
  [[ ! -e "$runtime_dir/node" ]] || { printf 'Revisa la instalación existente en %s/node.\n' "$runtime_dir" >&2; exit 1; }
  mv -- "$work/node" "$runtime_dir/node"
  hash -r
  valid_node
  printf 'Node instalado para este usuario: %s\n' "$(node --version)"
}

action="${1:-diagnostico}"
if [[ $# -gt 0 ]]; then shift; fi
if [[ "$action" == instalar ]]; then install_node; action=diagnostico; fi
if ! valid_node; then
  printf 'Casa Abierta requiere Node >=24. Ejecuta: bash tools/casa.sh instalar\n' >&2
  exit 1
fi
case "$action" in
  diagnostico)
    printf 'Proyecto: %s\nNode: %s\n' "$project_dir" "$(node --version)"
    git status -sb
    for client in opencode codex; do
      if command -v "$client" >/dev/null; then printf '%s: %s\n' "$client" "$(command -v "$client")"
      else printf 'Falta %s para la ejecución con revisión.\n' "$client" >&2; exit 1; fi
    done
    node tools/opencode.mjs estado
    ;;
  abrir) exec "${OPENCODE_BIN:-opencode}" --standalone "$project_dir" ;;
  pruebas)
    if [[ $# == 0 ]]; then set -- 'tests/*.test.mjs'; fi
    exec node --test "$@"
    ;;
  ensayo)
    case "${1:-}" in
      abrir|ejecutar|revisar|pruebas) exec bash tools/ensayo-postgres.sh bash tools/casa.sh "$@" ;;
      *) printf 'Usa ensayo con abrir, ejecutar, revisar o pruebas.\n' >&2; exit 2 ;;
    esac
    ;;
  estado|modelos|ficha|preparar|ejecutar|revisar) exec node tools/opencode.mjs "$action" "$@" ;;
  *) printf 'Usa instalar, diagnostico, abrir, ensayo, pruebas, estado, modelos, ficha, preparar, ejecutar o revisar.\n' >&2; exit 1 ;;
esac
