#!/bin/sh
# Development PostgreSQL (docker-compose.yml, port 54329). Usage: db.sh up | down | clean [--drop]
set -e
case "$1" in
  up)
    # Run the image of the Docker host's own architecture: a DOCKER_DEFAULT_PLATFORM of another
    # architecture (linux/amd64 on Apple silicon) runs PostgreSQL under emulation at several times the CPU.
    # An image pulled earlier for the other platform makes `up` fail: pull the native one and retry.
    DOCKER_DEFAULT_PLATFORM="$(docker version -f '{{.Server.Os}}/{{.Server.Arch}}')"
    export DOCKER_DEFAULT_PLATFORM
    docker compose up -d --wait 2>/dev/null || { docker compose pull -q && docker compose up -d --wait; }
    ;;
  down) docker compose down -v ;;
  clean)
    # Databases left by test runs that were killed before their teardown. A database of a running
    # test file may have no connection for a moment, so run this only when no tests are running.
    query="SELECT datname FROM pg_database d WHERE datname LIKE 'pgz\_%'
      AND NOT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname) ORDER BY 1"
    if [ "$2" = "--drop" ]; then
      echo "SELECT format('DROP DATABASE %I WITH (FORCE)', datname) FROM ($query) s \\gexec" |
        docker compose exec -T postgres psql -U postgres -d postgrelize -q
    else
      docker compose exec -T postgres psql -U postgres -d postgrelize -At -c "$query"
      echo "(listed only; npm run db:clean -- --drop drops them)" >&2
    fi
    ;;
  *) echo "usage: db.sh up | down | clean [--drop]" >&2; exit 1 ;;
esac
