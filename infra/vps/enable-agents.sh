#!/usr/bin/env bash
# Give this host's coding agents their own substrate tokens, so each can open a
# live session and show up in Claude Duet. Run as root on the host, from a clone
# root owns (docs/duet-surface.md).
#
# For each surface it reuses the server's token when there is one (rotating it
# would cut off whatever already uses it) and mints one otherwise, then writes it
# to the agent account's ~/.config/substrate/<surface>.token, mode 0600. It never
# hands out a token that carries operator powers. substrate-mcp is restarted only
# when a setting changed; anything that fails puts the previous env file back.
# No token value is ever printed.
#
# Tests point SUBSTRATE_ENV_FILE, SUBSTRATE_UNIT_FILE, SUBSTRATE_HEALTH_URL and
# PATH at stubs.
set -euo pipefail

ENV_FILE="${SUBSTRATE_ENV_FILE:-/etc/substrate/substrate.env}"
UNIT_FILE="${SUBSTRATE_UNIT_FILE:-/etc/systemd/system/substrate-mcp.service}"
HEALTH_URL="${SUBSTRATE_HEALTH_URL:-http://127.0.0.1:7410/healthz}"
HEALTH_DEADLINE="${SUBSTRATE_HEALTH_DEADLINE:-30}"
UNIT=substrate-mcp.service

die() {
	printf '%s\n' "enable-agents: $*" >&2
	exit 1
}

say() {
	printf '%s\n' "enable-agents: $*"
}

usage() {
	printf '%s\n' \
		"usage: enable-agents.sh [--user NAME] [omp] [claude-code] [codex]" \
		"" \
		"With no surface named, all three are set up. --user is the account the agents" \
		"run as (default: \$SUDO_USER)." >&2
	exit 2
}

owner="${SUDO_USER:-}"
surfaces=()
while [[ $# -gt 0 ]]; do
	case "$1" in
	--user) [[ $# -ge 2 ]] || usage; owner="$2"; shift ;;
	omp | claude-code | codex) surfaces+=("$1") ;;
	*) usage ;;
	esac
	shift
done
if [[ ${#surfaces[@]} == 0 ]]; then surfaces=(omp claude-code codex); fi

[[ -n $owner && $owner != root ]] || die "pass --user with the account the agents run as, not root"
[[ $HEALTH_DEADLINE =~ ^[1-9][0-9]*$ ]] || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"
owner_uid=$(id -u "$owner" 2>/dev/null) || die "user $owner does not exist"
owner_home=$(getent passwd "$owner" | cut -d: -f6) || die "user $owner has no home directory"
[[ -n $owner_home && -d $owner_home ]] || die "user $owner has no home directory"
[[ -f $ENV_FILE && -r $ENV_FILE && -w $ENV_FILE ]] || die "cannot read and write $ENV_FILE (run with sudo)"

# Run a command as the agents' account with a clean environment and a fixed PATH.
as_owner() {
	local -a clean=(env -i "HOME=$owner_home" "USER=$owner" "LOGNAME=$owner" "PATH=/usr/local/bin:/usr/bin:/bin")
	if [[ $(id -u) == "$owner_uid" ]]; then
		"${clean[@]}" "$@"
	else
		runuser -u "$owner" -- "${clean[@]}" "$@"
	fi
}

# Every file systemd reads for the unit, the one this script writes last so it
# wins here as a later EnvironmentFile would.
env_files() {
	local conf line path
	for conf in "$UNIT_FILE" "$UNIT_FILE".d/*.conf; do
		[[ -f $conf ]] || continue
		while IFS= read -r line || [[ -n $line ]]; do
			[[ $line =~ ^EnvironmentFile=-?(/.+)$ ]] || continue
			path="${BASH_REMATCH[1]}"
			[[ $path == "$ENV_FILE" || ! -f $path ]] || printf '%s\n' "$path"
		done <"$conf"
	done
	printf '%s\n' "$ENV_FILE"
}

# Read the way systemd reads an EnvironmentFile: the last assignment wins and
# surrounding quotes are dropped.
env_get() {
	local file line value=""
	local -a files=()
	mapfile -t files < <(env_files)
	for file in "${files[@]}"; do
		while IFS= read -r line || [[ -n $line ]]; do
			if [[ $line =~ ^[[:space:]]*$1= ]]; then value="${line#*=}"; fi
		done <"$file"
	done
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
	tmp=$(mktemp "$ENV_FILE.tmp.XXXXXX") || return 1
	if cat "$1" >"$tmp" && chmod --reference="$ENV_FILE" "$tmp" && chown --reference="$ENV_FILE" "$tmp" &&
		mv -f "$tmp" "$ENV_FILE"; then
		return 0
	fi
	rm -f "$tmp"
	return 1
}

env_set() {
	local name="$1" value="$2" next
	# systemd would expand or misparse these, so never write them.
	[[ $value != *[$'\n\r$\\\'']* ]] || die "$name holds a character systemd would change; edit $ENV_FILE by hand"
	next=$(mktemp "$ENV_FILE.next.XXXXXX") || die "cannot write next to $ENV_FILE"
	grep -v -E "^[[:space:]]*${name}=" "$ENV_FILE" >"$next" || [[ $? == 1 ]] || die "cannot read $ENV_FILE"
	if [[ $value =~ ^[A-Za-z0-9_,.:/@-]+$ ]]; then
		printf '%s=%s\n' "$name" "$value" >>"$next"
	else
		printf "%s='%s'\n" "$name" "$value" >>"$next"
	fi
	install_env_file "$next" || die "cannot write $ENV_FILE"
	rm -f "$next"
}

is_on() {
	case "$(env_get "$1" | tr '[:upper:]' '[:lower:]')" in
	on | 1 | true | yes) return 0 ;;
	*) return 1 ;;
	esac
}

# Whether this token is one of the comma separated operator tokens.
is_operator() {
	local item
	local -a items=()
	IFS=, read -r -a items <<<"$(env_get SUBSTRATE_OPERATOR_TOKENS)" || true
	for item in ${items[@]+"${items[@]}"}; do
		item="${item#"${item%%[![:space:]]*}"}"
		item="${item%"${item##*[![:space:]]}"}"
		[[ $item != "$1" ]] || return 0
	done
	return 1
}

restart_and_check() {
	local deadline left
	systemctl restart "$UNIT" || return 1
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

backup=""
changed=0
rollback_on_exit() {
	local status=$?
	trap - EXIT
	if [[ $status -ne 0 && $changed == 1 ]]; then
		if install_env_file "$backup" && restart_and_check; then
			say "the previous env file is restored" >&2
		else
			say "could not restore a healthy service; the previous env file is $backup, check journalctl -u $UNIT" >&2
		fi
	fi
	exit "$status"
}

# Change a setting, keeping a way back.
apply() {
	if [[ $changed == 0 ]]; then
		(umask 077 && cp "$ENV_FILE" "$ENV_FILE.bak-agents") || die "cannot back up $ENV_FILE"
		backup="$ENV_FILE.bak-agents"
		changed=1
	fi
	env_set "$1" "$2"
}

is_on SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE ||
	die "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE is not on in $ENV_FILE; see docs/live-steering.md"

# A configured repository scope grants a missing surface nothing.
scopes=$(env_get SUBSTRATE_REPO_SCOPES)
scopes_json=""
if [[ -n $scopes ]]; then
	scopes_json=$(SCOPES="$scopes" SURFACES="${surfaces[*]}" python3 -I -c '
import json, os, sys
scopes = json.loads(os.environ["SCOPES"])
if not isinstance(scopes, dict) or not isinstance(scopes.get("claude-code", []), list):
    sys.exit(1)
missing = [s for s in os.environ["SURFACES"].split() if s not in scopes]
if missing:
    for surface in missing:
        scopes[surface] = list(scopes.get("claude-code", []))
    print(json.dumps(scopes, separators=(",", ":")))
') || die "SUBSTRATE_REPO_SCOPES must be a JSON object of lists"
fi

# Decide every surface before changing anything.
declare -A tokens=()
declare -A minted=()
for surface in "${surfaces[@]}"; do
	upper=$(printf '%s' "$surface" | tr 'a-z-' 'A-Z_')
	current=$(env_get "SUBSTRATE_TOKEN_$upper")
	if [[ -z $current ]]; then
		current=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
		minted["SUBSTRATE_TOKEN_$upper"]="$current"
	elif is_operator "$current"; then
		say "warning: skipping $surface: its token holds operator powers, so it is not copied to $owner" >&2
		continue
	fi
	tokens[$surface]="$current"
done
[[ ${#tokens[@]} -gt 0 ]] || die "no surface could be set up"

trap rollback_on_exit EXIT
for name in ${minted[@]+"${!minted[@]}"}; do
	apply "$name" "${minted[$name]}"
done
is_on SUBSTRATE_PLANNING_STEERING || apply SUBSTRATE_PLANNING_STEERING on
is_on SUBSTRATE_BRIEF_SESSIONS || apply SUBSTRATE_BRIEF_SESSIONS on
if [[ -n $scopes_json ]]; then apply SUBSTRATE_REPO_SCOPES "$scopes_json"; fi
if [[ $changed == 1 ]]; then
	restart_and_check || die "substrate-mcp did not come up with the new settings"
fi

for surface in "${surfaces[@]}"; do
	[[ -n ${tokens[$surface]+set} ]] || continue
	token_file="$owner_home/.config/substrate/$surface.token"
	printf '%s\n' "${tokens[$surface]}" | as_owner sh -c '
		umask 077
		dir=$(dirname -- "$1")
		mkdir -p -- "$dir" && chmod 700 -- "$dir" || exit 1
		tmp=$(mktemp "$1.tmp.XXXXXX") || exit 1
		cat >"$tmp" && mv -f -- "$tmp" "$1" || { rm -f -- "$tmp"; exit 1; }
	' sh "$token_file" || die "cannot write $token_file"
	say "$surface: token in $token_file"
done

trap - EXIT
if [[ $changed == 1 ]]; then
	say "done: substrate-mcp restarted; previous env file kept at $backup"
else
	say "done: no server setting changed"
fi
