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

# A root script handling secrets must not trust a caller supplied PATH. Tests
# point PATH at stubs (and SUBSTRATE_ENV_FILE at a temp file), so only lock it
# down on a real run.
if [[ -z ${SUBSTRATE_ENV_FILE:-} ]]; then
	export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
fi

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
# Deduplicate surfaces, preserving order, so a repeated surface is decided once.
deduped=()
for surface in "${surfaces[@]}"; do
	case " ${deduped[*]:-} " in *" $surface "*) ;; *) deduped+=("$surface") ;; esac
done
surfaces=("${deduped[@]}")

[[ -n $owner && $owner != root ]] || die "pass --user with the account the agents run as, not root"
[[ $owner =~ ^[A-Za-z_][A-Za-z0-9_.-]*$ ]] || die "invalid --user account name"
[[ $HEALTH_DEADLINE =~ ^[1-9][0-9]*$ ]] || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"
[[ $HEALTH_URL == http://* || $HEALTH_URL == https://* ]] || die "SUBSTRATE_HEALTH_URL must be an http(s) URL"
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

# Every file systemd reads for the unit, in the order systemd applies them:
# the unit file's EnvironmentFile= lines in order, then each drop-in in
# lexicographic order. The last assignment across that order wins on the
# server, so env_get must use the same order. $ENV_FILE is listed where the
# unit lists it; if the unit never lists it, it is appended as the file this
# script writes.
env_files() {
	local conf line path listed_env=0
	declare -A seen=()
	for conf in "$UNIT_FILE" "$UNIT_FILE".d/*.conf; do
		[[ -f $conf ]] || continue
		while IFS= read -r line || [[ -n $line ]]; do
			[[ $line =~ ^[[:space:]]*EnvironmentFile[[:space:]]*=[[:space:]]*-?(/.*)$ ]] || continue
			path="${BASH_REMATCH[1]}"
			path="${path%"${path##*[![:space:]]}"}"
			[[ -n ${seen[$path]+x} ]] && continue
			seen[$path]=1
			if [[ $path == "$ENV_FILE" ]]; then
				listed_env=1
				printf '%s\n' "$path"
			elif [[ -f $path ]]; then
				printf '%s\n' "$path"
			fi
		done <"$conf"
	done
	[[ $listed_env == 1 ]] || printf '%s\n' "$ENV_FILE"
}

# The last raw assignment to $1 across env_files, whitespace around '=' and
# around the value trimmed (systemd ignores spaces around '='), still quoted.
env_get_raw() {
	local file line value=""
	local -a files=()
	mapfile -t files < <(env_files)
	for file in "${files[@]}"; do
		while IFS= read -r line || [[ -n $line ]]; do
			if [[ $line =~ ^[[:space:]]*$1[[:space:]]*= ]]; then value="${line#*=}"; fi
		done <"$file"
	done
	value="${value#"${value%%[![:space:]]*}"}"
	value="${value%"${value##*[![:space:]]}"}"
	printf '%s' "$value"
}

# Whether the raw value for $1 is one systemd may expand ($VAR, ${VAR}) rather
# than a literal. Single-quoted values are literal; an escaped \$ is literal.
# Such a value must never be copied trusting a literal comparison, because the
# server's expanded value can differ (for example to an operator token).
env_unresolved() {
	local raw
	raw=$(env_get_raw "$1")
	case "$raw" in \'*) return 1 ;; esac
	raw="${raw//\\$/}"
	[[ $raw == *'$'* ]]
}

# Decode the inside of a double-quoted EnvironmentFile value: \n, \r, \t,
# \xHH and any other escaped character stands for itself.
decode_double_quoted() {
	local v="$1" out="" c n hex ch i=0
	while ((i < ${#v})); do
		c="${v:i:1}"
		if [[ $c == '\' && $((i + 1)) -lt ${#v} ]]; then
			n="${v:i+1:1}"
			case "$n" in
			n) out+=$'\n'; i=$((i + 2)) ;;
			r) out+=$'\r'; i=$((i + 2)) ;;
			t) out+=$'\t'; i=$((i + 2)) ;;
			x)
				hex="${v:i+2:2}"
				if [[ $hex =~ ^[0-9A-Fa-f][0-9A-Fa-f]$ ]]; then
					printf -v ch "\\x$hex"
					out+="$ch"
					i=$((i + 4))
				else
					out+="x"; i=$((i + 2))
				fi
				;;
			*) out+="$n"; i=$((i + 2)) ;;
			esac
		else
			out+="$c"; i=$((i + 1))
		fi
	done
	printf '%s' "$out"
}

# Read the way systemd reads an EnvironmentFile: the last assignment in
# env_files order wins and surrounding quotes are dropped (double-quoted
# escapes decoded). Spaces inside quotes are preserved.
env_get() {
	local raw
	raw=$(env_get_raw "$1")
	if [[ ${#raw} -ge 2 && (${raw:0:1} == "'" || ${raw:0:1} == '"') && ${raw:0:1} == "${raw: -1}" ]]; then
		if [[ ${raw:0:1} == "'" ]]; then
			printf '%s' "${raw:1:${#raw}-2}"
		else
			decode_double_quoted "${raw:1:${#raw}-2}"
		fi
	else
		printf '%s' "$raw"
	fi
}

# Whether $1 is also assigned in an EnvironmentFile systemd applies after
# $ENV_FILE. Such an assignment would shadow whatever env_set writes to
# $ENV_FILE, so env_set refuses those names instead of writing a value the
# server never sees.
env_defined_after_env_file() {
	local file line after=0
	local -a files=()
	mapfile -t files < <(env_files)
	for file in "${files[@]}"; do
		if [[ $after == 1 ]]; then
			while IFS= read -r line || [[ -n $line ]]; do
				if [[ $line =~ ^[[:space:]]*$1[[:space:]]*= ]]; then return 0; fi
			done <"$file"
		fi
		[[ $file == "$ENV_FILE" ]] && after=1
	done
	return 1
}

# Replace a file (default $ENV_FILE) with the contents of $1 by rename,
# keeping its mode and owner, so a failed write never leaves it truncated.
install_env_file() {
	local src="$1" dest="${2:-$ENV_FILE}" tmp
	tmp=$(mktemp "$dest.tmp.XXXXXX") || return 1
	if cat "$src" >"$tmp" && chmod --reference="$dest" "$tmp" && chown --reference="$dest" "$tmp" &&
		mv -f "$tmp" "$dest"; then
		return 0
	fi
	rm -f "$tmp"
	return 1
}

# Scratch env file holding a value not yet installed; removed on exit too.
pending_next=""

env_set() {
	local name="$1" value="$2" next
	# systemd would expand or misparse these, so never write them.
	[[ $value != *[$'\n\r$\\\'']* ]] || die "$name holds a character systemd would change; edit $ENV_FILE by hand"
	# A later EnvironmentFile assigning this name would shadow the write.
	env_defined_after_env_file "$name" &&
		die "$name is also set in an EnvironmentFile applied after $ENV_FILE; edit that file by hand"
	next=$(mktemp "$ENV_FILE.next.XXXXXX") || die "cannot write next to $ENV_FILE"
	pending_next="$next"
	grep -v -E "^[[:space:]]*${name}[[:space:]]*=" "$ENV_FILE" >"$next" || [[ $? == 1 ]] || die "cannot read $ENV_FILE"
	if [[ $value =~ ^[A-Za-z0-9_,.:/@-]+$ ]]; then
		printf '%s=%s\n' "$name" "$value" >>"$next"
	else
		printf "%s='%s'\n" "$name" "$value" >>"$next"
	fi
	install_env_file "$next" || die "cannot write $ENV_FILE"
	rm -f "$next"
	pending_next=""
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
written_files=()
rollback_on_exit() {
	local status=$? f
	trap - EXIT
	if [[ $status -ne 0 ]]; then
		# Token files written this run hold the new (or a minted) token even
		# when the env file is restored below, so remove them either way; a
		# failure mid-loop must not leave earlier surfaces holding tokens the
		# restored server no longer accepts unchanged. Also drop any env
		# scratch file still on disk.
		for f in ${written_files[@]+"${written_files[@]}"}; do
			as_owner rm -f -- "$f" 2>/dev/null || true
		done
		[[ -z $pending_next ]] || rm -f -- "$pending_next"
		if [[ $changed == 1 ]]; then
			if install_env_file "$backup" && restart_and_check; then
				say "the previous env file is restored" >&2
			else
				say "could not restore a healthy service; the previous env file is $backup, check journalctl -u $UNIT" >&2
			fi
		fi
	fi
	exit "$status"
}

# Change a setting, keeping a way back. The backup holds previous tokens (the
# operator tokens among them), so it is recreated fresh at mode 0600 rather
# than truncated in place, which would keep a looser pre-existing mode.
apply() {
	if [[ $changed == 0 ]]; then
		(umask 077 && rm -f -- "$ENV_FILE.bak-agents" && cp -- "$ENV_FILE" "$ENV_FILE.bak-agents" && chmod 600 -- "$ENV_FILE.bak-agents") || die "cannot back up $ENV_FILE"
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
if not isinstance(scopes, dict) or any(
    not isinstance(v, list) or not all(isinstance(x, str) for x in v)
    for v in scopes.values()
):
    sys.exit(1)
if "claude-code" not in scopes:
    sys.exit(0)
missing = [s for s in os.environ["SURFACES"].split() if s not in scopes]
if missing:
    for surface in missing:
        scopes[surface] = list(scopes["claude-code"])
    print(json.dumps(scopes, separators=(",", ":")))
') || die "SUBSTRATE_REPO_SCOPES must be a JSON object of lists"
fi

# Decide every surface before changing anything.
# An operator list systemd may expand cannot be compared reliably, so fail
# closed rather than risk copying an operator token.
env_unresolved SUBSTRATE_OPERATOR_TOKENS &&
	die "SUBSTRATE_OPERATOR_TOKENS uses variable expansion; set its tokens literally or edit $ENV_FILE by hand"
declare -A tokens=()
declare -A minted=()
for surface in "${surfaces[@]}"; do
	upper=$(printf '%s' "$surface" | tr 'a-z-' 'A-Z_')
	current=$(env_get "SUBSTRATE_TOKEN_$upper")
	if env_unresolved "SUBSTRATE_TOKEN_$upper"; then
		say "warning: skipping $surface: its token uses variable expansion, so it is not copied to $owner" >&2
		continue
	fi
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
		parent=$(dirname -- "$dir")
		if [ -L "$1" ] || [ -d "$1" ] || [ -L "$dir" ] || [ -L "$parent" ]; then exit 1; fi
		mkdir -p -- "$dir" && chmod 700 -- "$dir" || exit 1
		if [ -L "$1" ] || [ -d "$1" ] || [ -L "$dir" ] || [ -L "$parent" ]; then exit 1; fi
		tmp=$(mktemp "$1.tmp.XXXXXX") || exit 1
		cat >"$tmp" && chmod 600 -- "$tmp" && mv -f -- "$tmp" "$1" || { rm -f -- "$tmp"; exit 1; }
	' sh "$token_file" || die "cannot write $token_file"
	written_files+=("$token_file")
	say "$surface: token in $token_file"
done

# A unit that died between the health check and the token writes must not be
# reported as set up; die here so rollback removes the token files above.
if [[ $changed == 1 ]]; then
	systemctl is-active --quiet "$UNIT" || die "$UNIT is not active after the restart"
fi

trap - EXIT
if [[ $changed == 1 ]]; then
	say "done: substrate-mcp restarted; previous env file kept at $backup (mode 0600; it holds the previous tokens, delete it when no longer needed)"
else
	say "done: no server setting changed"
fi
