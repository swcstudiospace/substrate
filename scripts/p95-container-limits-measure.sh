#!/usr/bin/env bash
# P95-U2: read-only measurement of the local test-stack containers.
# Prints a point-in-time snapshot only: docker stats MemUsage (cgroup
# memory.current, includes page cache -- NOT pure RSS) plus the cgroup
# anon/file split, and du for the test-stack volumes. Makes no changes:
# no `docker update`, no restarts, no secret output (env never printed).
set -euo pipefail

CONTAINERS="substrate-test-pg substrate-test-dragonfly substrate-test-greptime substrate-test-pg-5432"

echo "timestamp_utc=$(date -u +%FT%TZ)"
echo
echo "== docker stats (snapshot, memory.current incl. page cache) =="
docker stats --no-stream --format '{{.Name}} {{.MemUsage}} ({{.MemPerc}})' | grep substrate-test || true
echo
echo "== cgroup memory.stat anon/file (bytes, read-only) =="
for c in $CONTAINERS; do
	id="$(docker inspect "$c" --format '{{.Id}}' 2>/dev/null || true)"
	stat="/sys/fs/cgroup/system.slice/docker-${id}.scope/memory.stat"
	if [ -r "$stat" ]; then
		anon="$(grep -E '^anon ' "$stat" | awk '{print $2}')"
		file="$(grep -E '^file ' "$stat" | awk '{print $2}')"
		echo "$c anon_bytes=$anon file_bytes=$file"
	else
		echo "$c memory.stat not readable"
	fi
done
echo
echo "== limits currently set (0 = unlimited) =="
for c in $CONTAINERS; do
	echo -n "$c "
	docker inspect "$c" --format 'memory={{.HostConfig.Memory}} oomkilled={{.State.OOMKilled}} started={{.State.StartedAt}}' 2>/dev/null || echo MISSING
done
echo
echo "== test-stack volume disk usage =="
sudo du -sh /var/lib/docker/volumes/substrate-test-pg-data/_data \
	/var/lib/docker/volumes/substrate-test-greptime-v14/_data \
	/var/lib/docker/volumes/substrate-test-greptime-data/_data 2>&1
for v in ceed92991ba205ea3ab6f0a2d5e2aba48f95341d9bab13cbc6cc12d54731ca51 8a30380e8b72a7b8ede1a6ebcc33f6849ff09be35faca3102e9dc1a05569e6cb; do
	sudo du -sh "/var/lib/docker/volumes/${v}/_data" 2>&1
done
