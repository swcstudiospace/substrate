#!/usr/bin/env bash
# P95-U2: read-only measurement of the local test-stack containers.
# Prints a point-in-time snapshot only: docker stats MemUsage (cgroup
# memory.current, includes page cache -- NOT pure RSS) plus the cgroup
# anon/file split, and du for the test-stack volumes. Makes no changes:
# no `docker update`, no restarts, no secret output (env never printed).
#
# CPU mode (`--cpu`): samples `docker stats` %CPU under load, takes the p95 per
# container, and suggests `--cpus` caps for scripts/test-stack.ts.
#
# How to re-measure the CPU caps:
#   1. Start the stack: bun run test-stack start
#   2. Put it under a real load while sampling -- run the database-backed suite
#      (the *.pg.test.ts entrypoints) in another shell, or sample the prod
#      members as a load proxy when the test stack is idle.
#   3. Run: ./scripts/p95-container-limits-measure.sh --cpu [--samples N] [--interval S]
#      (defaults: 30 samples, 2s apart -- about a minute under load).
#   4. For each container take the reported p95, apply the headroom rule below,
#      write the result into TEST_*_CPUS in scripts/test-stack.ts, then recreate
#      the containers (`bun run test-stack stop <name>` + `start`): docker limits
#      apply on create only; already-running containers keep their old limits.
#
# Headroom rule: cap ~= 2x p95 CPU, rounded UP to the 0.25 grid (minimum 0.25).
# CPU is compressible (throttled, never OOM-killed), so a generous round-up is
# safe; memory is the opposite (swap == memory, OOM-kill on runaway) and is
# measured separately by the default memory snapshot in this script.
set -euo pipefail

CONTAINERS="substrate-test-pg substrate-test-dragonfly substrate-test-greptime substrate-test-pg-5432"

MODE="mem"
SAMPLES=30
INTERVAL=2

usage() {
	echo "Usage: $0 [--cpu] [--samples N] [--interval SECONDS]"
	echo
	echo "  (no flags)           memory snapshot (default, point-in-time)"
	echo "  --cpu                CPU-measurement mode: sample docker stats %CPU under"
	echo "                       load, report p95 per container, suggest --cpus caps"
	echo "  --samples N          samples to take in --cpu mode (default 30)"
	echo "  --interval SECONDS   seconds between samples (default 2)"
}

while [ $# -gt 0 ]; do
	case "$1" in
		--cpu) MODE="cpu"; shift ;;
		--samples) SAMPLES="${2:?--samples needs a number}"; shift 2 ;;
		--interval) INTERVAL="${2:?--interval needs a number}"; shift 2 ;;
		-h|--help) usage; exit 0 ;;
		*) echo "unknown flag: $1" >&2; usage >&2; exit 2 ;;
	esac
done

case "$SAMPLES" in ''|*[!0-9]*|0) echo "--samples must be a positive integer" >&2; exit 2 ;; esac
case "$INTERVAL" in ''|*[!0-9]*|0) echo "--interval must be a positive integer" >&2; exit 2 ;; esac

if [ "$MODE" = "cpu" ]; then
	tmp="$(mktemp)"
	trap 'rm -f "$tmp"' EXIT
	echo "timestamp_utc=$(date -u +%FT%TZ)"
	echo "sampling %CPU ${SAMPLES}x every ${INTERVAL}s -- keep the stack under load until done"
	for i in $(seq 1 "$SAMPLES"); do
		docker stats --no-stream --format '{{.Name}} {{.CPUPerc}}' >>"$tmp" || true
		if [ "$i" -lt "$SAMPLES" ]; then sleep "$INTERVAL"; fi
	done
	echo
	echo "== CPU p95 per container (percent of one CPU; docker %CPU can exceed 100% on multi-core) =="
	for c in $CONTAINERS; do
		vals="$(grep -E "^${c} " "$tmp" | tr -d '%' | awk '{print $2}' | grep -E '^[0-9.]+$' || true)"
		n="$(printf '%s\n' "$vals" | grep -c . || true)"
		if [ -z "$vals" ] || [ "$n" -eq 0 ]; then
			echo "$c no samples (container absent during sampling)"
			continue
		fi
		# 1-based rank of the p95: ceil(0.95*n), clamped to n.
		rank="$(awk -v n="$n" 'BEGIN{ r=int(0.95*n); if (0.95*n > r) r++; if (r < 1) r=1; if (r > n) r=n; print r }')"
		p95="$(printf '%s\n' "$vals" | sort -n | sed -n "${rank}p")"
		max="$(printf '%s\n' "$vals" | sort -n | tail -n 1)"
		# Suggested cap: 2x p95 rounded UP to the 0.25 grid, minimum 0.25.
		suggest="$(awk -v p="$p95" 'BEGIN{ s=p/100*2; g=0.25; n=int(s/g); if (s > n*g) n++; if (n < 1) n=1; printf "%.2f", n*g }')"
		nano="$(docker inspect "$c" --format '{{.HostConfig.NanoCpus}}' 2>/dev/null || echo unknown)"
		echo "$c samples=$n p95=${p95}% max=${max}% suggest_cpus=$suggest current_nano_cpus=$nano"
	done
	echo
	echo "Headroom rule applied above: suggest_cpus = 2x p95, up to 0.25 grid (min 0.25)."
	echo "Write the chosen values into TEST_*_CPUS in scripts/test-stack.ts, then"
	echo "\`bun run test-stack stop <name>\` + \`start\` to recreate (limits apply on create only)."
	exit 0
fi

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
