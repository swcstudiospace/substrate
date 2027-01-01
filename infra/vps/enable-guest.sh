#!/usr/bin/env bash
# Give an outside operator's agents seats on this host's substrate-mcp, one
# token each (docs/guest-tenants.md). Run as root on the host.
#
#   sudo ./enable-guest.sh <tenant> <agent-count>
#   sudo ./enable-guest.sh --remove <tenant>
#
# Adding picks free guest surfaces, mints a token for each, puts them in the
# tenant, writes the tokens to a root-only file (never to stdout), restarts
# substrate-mcp and checks health. An add that fails puts the previous env file
# back and restarts again; if it got as far as the first restart, its seats stay
# used, since the server may have accepted their tokens. A seat once given out is
# never given out again (SUBSTRATE_GUEST_USED_SEATS): the next holder could
# supersede its memory rows.
# A removed seat is also listed in SUBSTRATE_GUEST_RETIRED_SEATS, which the
# server enforces itself.
#
# --remove revokes the tenant's tokens, membership and shares. It is never rolled
# back. If systemctl cannot restart the service, the script stops it, so no
# process keeps accepting the tokens, and says how to finish. It is safe to run
# again. --dry-run says what would change and writes nothing.
#
# Tests point SUBSTRATE_ENV_FILE, SUBSTRATE_RELEASE_ROOT, SUBSTRATE_GUEST_DIR,
# SUBSTRATE_HEALTH_URL and PATH at stubs.
set -euo pipefail

ENV_FILE="${SUBSTRATE_ENV_FILE:-/etc/substrate/substrate.env}"
RELEASE_ROOT="${SUBSTRATE_RELEASE_ROOT:-/opt/agent-substrate}"
GUEST_DIR="${SUBSTRATE_GUEST_DIR:-/etc/substrate/guests}"
HEALTH_URL="${SUBSTRATE_HEALTH_URL:-http://127.0.0.1:7410/healthz}"
HEALTH_DEADLINE="${SUBSTRATE_HEALTH_DEADLINE:-30}"
UNIT=substrate-mcp.service
TYPES_PATH=packages/mcp-server/src/types.ts
SEATS=16

die() {
	printf '%s\n' "enable-guest: $*" >&2
	exit 1
}

say() {
	printf '%s\n' "enable-guest: $*"
}

usage() {
	cat >&2 <<'USAGE'
usage: enable-guest.sh [--dry-run] <tenant> <agent-count>
       enable-guest.sh [--dry-run] --remove <tenant>
USAGE
	exit 2
}

dry_run=0
remove=0
args=()
while [[ $# -gt 0 ]]; do
	case "$1" in
	--dry-run) dry_run=1 ;;
	--remove) remove=1 ;;
	-*) usage ;;
	*) args+=("$1") ;;
	esac
	shift
done
if [[ $remove == 1 ]]; then
	[[ ${#args[@]} == 1 ]] || usage
	count=0
else
	[[ ${#args[@]} == 2 ]] || usage
	count="${args[1]}"
	[[ $count =~ ^[1-9][0-9]?$ ]] && ((count <= SEATS)) || die "agent-count must be 1 to $SEATS"
fi
tenant="${args[0]}"
[[ $tenant =~ ^[a-z][a-z0-9]{0,23}$ ]] || die "tenant must be lowercase letters and digits, starting with a letter, at most 24"
[[ $HEALTH_DEADLINE =~ ^[1-9][0-9]*$ ]] || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"
[[ -f $ENV_FILE && -r $ENV_FILE ]] || die "cannot read $ENV_FILE (run with sudo)"
[[ $dry_run == 1 || -w $ENV_FILE ]] || die "cannot write $ENV_FILE (run with sudo)"
token_file="$GUEST_DIR/$tenant.tokens"

# Read the way systemd reads an EnvironmentFile: the last assignment wins and
# surrounding quotes are dropped.
env_get() {
	local line value=""
	while IFS= read -r line || [[ -n $line ]]; do
		if [[ $line =~ ^[[:space:]]*$1= ]]; then value="${line#*=}"; fi
	done <"$ENV_FILE"
	value="${value#"${value%%[![:space:]]*}"}"
	value="${value%"${value##*[![:space:]]}"}"
	if [[ ${#value} -ge 2 && (${value:0:1} == "'" || ${value:0:1} == '"') && ${value:0:1} == "${value: -1}" ]]; then
		value="${value:1:${#value}-2}"
	fi
	printf '%s' "$value"
}

# Replace $ENV_FILE with the contents of $1 by rename, keeping mode and owner,
# so a failed write never leaves it truncated.
install_env_file() {
	local tmp
	tmp=$(mktemp "$ENV_FILE.tmp.XXXXXX") || return 1 # copied byte for byte: env_set's quoting survives
	if cat "$1" >"$tmp" && chmod --reference="$ENV_FILE" "$tmp" && chown --reference="$ENV_FILE" "$tmp" &&
		mv -f "$tmp" "$ENV_FILE"; then
		return 0
	fi
	rm -f "$tmp"
	return 1
}

# Set NAME to a value, or remove it when the value is empty.
env_set() {
	local name="$1" value="$2" next
	# The name goes into the pattern below, so it must be a plain variable name.
	[[ $name =~ ^[A-Z][A-Z0-9_]*$ ]] || die "not an environment variable name: $name"
	# systemd would expand or misparse these, so never write them.
	[[ $value != *[$'\n\r$\\\'']* ]] || die "$name holds a character systemd would change; edit $ENV_FILE by hand"
	next=$(mktemp "$ENV_FILE.next.XXXXXX") || die "cannot write next to $ENV_FILE"
	grep -v -E "^[[:space:]]*${name}=" "$ENV_FILE" >"$next" || [[ $? == 1 ]] || die "cannot read $ENV_FILE"
	if [[ -n $value ]]; then
		# Anything else (the scopes JSON) is single-quoted: systemd takes it literally,
		# and no value holding a quote, $ or \ gets this far.
		if [[ $value =~ ^[A-Za-z0-9_,.:/@-]+$ ]]; then
			printf '%s=%s\n' "$name" "$value" >>"$next"
		else
			printf "%s='%s'\n" "$name" "$value" >>"$next"
		fi
	fi
	install_env_file "$next" || die "cannot write $ENV_FILE"
	rm -f "$next"
}

# list_edit NAME add|drop MEMBER... for a comma separated list.
list_edit() {
	local name="$1" op="$2" current item out=()
	shift 2
	local -a items=()
	current=$(env_get "$name")
	IFS=, read -r -a items <<<"$current" || true
	for item in ${items[@]+"${items[@]}"}; do
		item="${item#"${item%%[![:space:]]*}"}"
		item="${item%"${item##*[![:space:]]}"}"
		# Quoted inside the pattern, $item is matched literally: a `*` or `[` in the file's value is no wildcard.
		[[ -n $item && " $* " != *" $item "* ]] && out+=("$item")
	done
	[[ $op == add ]] && out+=("$@")
	local IFS=,
	env_set "$name" "${out[*]-}"
}

is_on() {
	case "$(env_get "$1" | tr '[:upper:]' '[:lower:]')" in
	on) return 0 ;;
	*) return 1 ;;
	esac
}

token_name() {
	printf 'SUBSTRATE_TOKEN_%s' "$(printf '%s' "$1" | tr 'a-z-' 'A-Z_')"
}

# 2 when systemctl could not restart the unit (the old process may still run), 1
# when it did and the new one did not answer healthy.
restart_and_check() {
	local deadline left
	systemctl restart "$UNIT" || return 2
	deadline=$((SECONDS + HEALTH_DEADLINE))
	while ((SECONDS <= deadline)); do
		left=$((deadline - SECONDS))
		if curl -fsS -m "$((left > 5 ? 5 : left + 1))" -o /dev/null "$HEALTH_URL" 2>/dev/null &&
			systemctl is-active --quiet "$UNIT"; then
			return 0
		fi
		sleep 1
	done
	return 1
}

# The entries of a ;-separated tenant list, without this tenant's.
without_tenant() {
	local entry out=()
	local -a entries=()
	IFS=';' read -r -a entries <<<"$(env_get "$1")" || true
	for entry in ${entries[@]+"${entries[@]}"}; do
		entry="${entry//[[:space:]]/}"
		[[ -n $entry && ${entry%%:*} != "$tenant" ]] && out+=("$entry")
	done
	local IFS=';'
	printf '%s' "${out[*]-}"
}

# Every surface any tenant holds, and this tenant's.
taken=" "
mine=()
IFS=';' read -r -a entries <<<"$(env_get SUBSTRATE_GUEST_TENANTS)" || true
for entry in ${entries[@]+"${entries[@]}"}; do
	entry="${entry//[[:space:]]/}"
	[[ -n $entry ]] || continue
	IFS=, read -r -a members <<<"${entry#*:}" || true
	for surface in ${members[@]+"${members[@]}"}; do
		[[ $surface =~ ^guest-(0[1-9]|1[0-6])$ ]] || die "SUBSTRATE_GUEST_TENANTS is not in the expected form; edit $ENV_FILE by hand"
		taken+="$surface "
		if [[ ${entry%%:*} == "$tenant" ]]; then mine+=("$surface"); fi
	done
done

surfaces=()
if [[ $remove == 1 ]]; then
	# A tenant this script has already revoked may be removed again, to finish the restart.
	if [[ ${#mine[@]} == 0 && ",$(env_get SUBSTRATE_GUEST_REVOKED)," != *",$tenant,"* ]]; then
		die "no tenant $tenant in SUBSTRATE_GUEST_TENANTS"
	fi
	surfaces=(${mine[@]+"${mine[@]}"})
else
	[[ ${#mine[@]} == 0 ]] || die "tenant $tenant already exists; remove it first"
	used=",$(env_get SUBSTRATE_GUEST_USED_SEATS),$(env_get SUBSTRATE_GUEST_RETIRED_SEATS),"
	used="${used//[[:space:]]/}"
	for ((seat = 1; seat <= SEATS && ${#surfaces[@]} < count; seat++)); do
		surface=$(printf 'guest-%02d' "$seat")
		if [[ $taken != *" $surface "* && $used != *",$surface,"* && -z $(env_get "$(token_name "$surface")") ]]; then
			surfaces+=("$surface")
		fi
	done
	[[ ${#surfaces[@]} == "$count" ]] || die "only ${#surfaces[@]} guest surfaces have never been used"
fi

origin=$(env_get SUBSTRATE_PUBLIC_ORIGIN)
[[ $remove == 1 || -n $origin ]] || die "set SUBSTRATE_PUBLIC_ORIGIN in $ENV_FILE: the guest connects there"
# The server refuses to boot (exit 78) on a token naming no surface.
[[ $remove == 1 ]] || grep -q '"guest-01"' "$RELEASE_ROOT/current/$TYPES_PATH" 2>/dev/null ||
	die "the current release has no guest surfaces; deploy one that does first"

# A configured repository scope grants a missing surface nothing: each seat gets
# its tenant's own repository, and only that.
scopes_json=""
scopes=$(env_get SUBSTRATE_REPO_SCOPES)
if [[ -n $scopes ]]; then
	scopes_json=$(SCOPES="$scopes" SURFACES="${surfaces[*]}" REPO="guest/$tenant" REMOVE="$remove" python3 -I -c '
import json, os, sys
scopes = json.loads(os.environ["SCOPES"])
if not isinstance(scopes, dict):
    sys.exit(1)
for surface in os.environ["SURFACES"].split():
    if os.environ["REMOVE"] == "1":
        scopes.pop(surface, None)
    else:
        scopes[surface] = [os.environ["REPO"]]
print(json.dumps(scopes, separators=(",", ":")))
') || die "SUBSTRATE_REPO_SCOPES must be a JSON object of lists"
fi

joined=$(IFS=,; printf '%s' "${surfaces[*]-}")
if [[ $dry_run == 1 ]]; then
	if [[ $remove == 1 ]]; then
		say "dry run: would revoke $tenant ($joined): their tokens, membership, shared graphs and room seats"
	else
		say "dry run: would add $tenant with $joined, tokens in $token_file"
		if is_on SUBSTRATE_DELTA_ROOMS; then say "dry run: would add them to SUBSTRATE_DELTA_SURFACES"; fi
	fi
	if [[ -n $scopes_json ]]; then say "dry run: would update SUBSTRATE_REPO_SCOPES"; fi
	say "dry run: nothing changed"
	exit 0
fi

tenants=$(without_tenant SUBSTRATE_GUEST_TENANTS)

# Revocation has no rollback: putting the old file back would restore the tokens.
if [[ $remove == 1 ]]; then
	unfinished() {
		local status=$?
		if [[ $status -ne 0 ]]; then
			say "REVOCATION NOT IN EFFECT: the running substrate-mcp may still accept $tenant's tokens ($joined)." >&2
			say "Fix the cause (journalctl -u $UNIT, $ENV_FILE), run this again, then check: systemctl restart $UNIT" >&2
		fi
		exit "$status"
	}
	trap unfinished EXIT
	# An earlier add's backup may hold these tokens.
	rm -f -- "$ENV_FILE.bak-guest" || die "cannot delete $ENV_FILE.bak-guest"
	list_edit SUBSTRATE_GUEST_REVOKED add "$tenant"
	# Early: from here on the server refuses these seats even if this run stops.
	list_edit SUBSTRATE_GUEST_RETIRED_SEATS add ${surfaces[@]+"${surfaces[@]}"}
	for surface in ${surfaces[@]+"${surfaces[@]}"}; do env_set "$(token_name "$surface")" ""; done
	env_set SUBSTRATE_GUEST_SHARED_GRAPHS "$(without_tenant SUBSTRATE_GUEST_SHARED_GRAPHS)"
	list_edit SUBSTRATE_DELTA_SURFACES drop ${surfaces[@]+"${surfaces[@]}"}
	list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS drop ${surfaces[@]+"${surfaces[@]}"}
	list_edit SUBSTRATE_GUEST_USED_SEATS add ${surfaces[@]+"${surfaces[@]}"}
	if [[ -n $scopes_json ]]; then env_set SUBSTRATE_REPO_SCOPES "$scopes_json"; fi
	# Last, so a run that stopped part way still finds the seats.
	env_set SUBSTRATE_GUEST_TENANTS "$tenants"
	rm -f -- "$token_file" || die "cannot delete $token_file"
	restarted=0
	restart_and_check || restarted=$?
	trap - EXIT
	if [[ $restarted == 1 ]]; then
		say "REVOKED, SERVICE UNHEALTHY: $tenant is out of $ENV_FILE and the old process is gone, but" >&2
		say "substrate-mcp did not come up healthy. Fix the cause (journalctl -u $UNIT), then run:" >&2
		say "  systemctl restart $UNIT" >&2
		exit 1
	elif [[ $restarted != 0 ]]; then
		# Revocation outranks availability: a process that was not replaced is stopped.
		if systemctl stop "$UNIT"; then
			say "REVOKED, SERVICE STOPPED: substrate-mcp would not restart, so it was stopped and nothing" >&2
			say "accepts $tenant's tokens. Fix the cause (journalctl -u $UNIT), then run:" >&2
		else
			say "REVOKED ON DISK ONLY: substrate-mcp would neither restart nor stop, so the running process" >&2
			say "may still accept $tenant's tokens. Fix the cause (journalctl -u $UNIT), then run:" >&2
		fi
		say "  systemctl restart $UNIT" >&2
		exit 1
	fi
	say "done: $tenant revoked (${joined:-its seats were already out of the file})"
	exit 0 # removal ends here; the add path below burns its seats before it mints a token
fi

backup=""
wrote_tokens=0
restarting=0
rollback_on_exit() {
	local status=$?
	trap - EXIT
	if [[ $status -ne 0 && -n $backup ]]; then
		if [[ $wrote_tokens == 1 ]]; then rm -f -- "$token_file"; fi
		# Once a restart was asked for, a server may have taken these tokens: the seats stay used.
		if install_env_file "$backup" && { [[ $restarting == 0 ]] || list_edit SUBSTRATE_GUEST_USED_SEATS add "${surfaces[@]}"; } && restart_and_check; then
			rm -f -- "$backup"
			say "the previous env file is restored" >&2
		else
			say "could not restore a healthy service; the previous env file is $backup, check journalctl -u $UNIT" >&2
		fi
	fi
	exit "$status"
}

trap rollback_on_exit EXIT
(umask 077 && cp "$ENV_FILE" "$ENV_FILE.bak-guest") || die "cannot back up $ENV_FILE"
backup="$ENV_FILE.bak-guest"

# Set first, so a failure part way through making the file still has the rollback delete it.
wrote_tokens=1
(umask 077 && mkdir -p -- "$GUEST_DIR" && : >"$token_file") || die "cannot write $token_file"
chmod 600 "$token_file"
# Before any token exists: a run killed part way leaves its seats used, never half given out.
list_edit SUBSTRATE_GUEST_USED_SEATS add "${surfaces[@]}"
for surface in "${surfaces[@]}"; do
	token=$(openssl rand -hex 32) || die "openssl could not make a token"
	env_set "$(token_name "$surface")" "$token"
	printf '%s %s\n' "$surface" "$token" >>"$token_file"
done
env_set SUBSTRATE_GUEST_TENANTS "${tenants:+$tenants;}$tenant:$joined"
if is_on SUBSTRATE_DELTA_ROOMS; then list_edit SUBSTRATE_DELTA_SURFACES add "${surfaces[@]}"; fi
if [[ -n $scopes_json ]]; then env_set SUBSTRATE_REPO_SCOPES "$scopes_json"; fi

restarting=1
restart_and_check || die "substrate-mcp did not come up with the guest settings"
trap - EXIT

say "done: $tenant has $joined; tokens in $token_file (root only)"
say "MCP URL: ${origin%/}/mcp"
# It holds every other bearer token on the host, and is only for the rollback above.
rm -f -- "$backup" || say "delete $backup by hand: it holds bearer tokens" >&2
