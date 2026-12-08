#!/bin/bash
args=()
prefix=
elog=
while [ $# -gt 0 ]; do
  case "$1" in
    -e)
      elog=${2-}
      shift
      [ $# -gt 0 ] && shift
      ;;
    -e?*)
      elog=${1#-e}
      shift
      ;;
    -p)
      prefix=${2-}
      args+=("$1")
      shift
      [ $# -gt 0 ] && { args+=("$1"); shift; }
      ;;
    -p?*)
      prefix=${1#-p}
      args+=("$1")
      shift
      ;;
    *)
      args+=("$1")
      shift
      ;;
  esac
done
if [ -n "$prefix" ] && [ -n "$elog" ] && [ "$elog" != stderr ]; then
  case "$prefix" in
    /*) ;;
    *) prefix=$PWD/$prefix ;;
  esac
  case "$elog" in
    /*) target=$elog ;;
    *) target=${prefix%/}/$elog ;;
  esac
  default=${prefix%/}/logs/error.log
  if [ ! -e "$default" ] && [ ! -L "$default" ]; then
    mkdir -p "${prefix%/}/logs" && ln -s "$target" "$default" 2>/dev/null
  fi
fi
exec "${NGINX_REAL_BINARY:?}" "${args[@]}"
