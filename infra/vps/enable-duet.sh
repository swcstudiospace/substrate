#!/usr/bin/env bash
# Connect Claude Duet to this host's substrate-mcp. Run as root on the host.
#
# It deploys origin/main when the pinned release predates the `duet` surface,
# gives Duet its own surface token (server side in the env file, client side in
# an owner-only file Duet's bridge reads), turns on the steering it needs,
# restarts substrate-mcp and checks health. A failed health check restores the
# previous env file and restarts again. No token value is ever printed.
#
# Grants, declarative: each run sets exactly the grant asked for.
#   default     Duet sends annotate and redirect notes as an agent principal.
#   --operator  also queue pause. This adds Duet's token to
#               SUBSTRATE_OPERATOR_TOKENS, which carries EVERY operator power
#               (see docs/duet-surface.md), not only steering.
#   --remove    revoke Duet's token and grants. Flags stay as they are.
#
# Tests point SUBSTRATE_ENV_FILE, SUBSTRATE_RELEASE_ROOT, SUBSTRATE_UNIT_FILE,
# SUBSTRATE_HEALTH_URL, SUBSTRATE_DEPLOY_SCRIPT and PATH at stubs.
set -euo pipefail

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH='' cd -- "$SCRIPT_DIR/../.." && pwd)
ENV_FILE="${SUBSTRATE_ENV_FILE:-/etc/substrate/substrate.env}"
RELEASE_ROOT="${SUBSTRATE_RELEASE_ROOT:-/opt/agent-substrate}"
UNIT_FILE="${SUBSTRATE_UNIT_FILE:-/etc/systemd/system/substrate-mcp.service}"
HEALTH_URL="${SUBSTRATE_HEALTH_URL:-http://127.0.0.1:7410/healthz}"
HEALTH_DEADLINE="${SUBSTRATE_HEALTH_DEADLINE:-30}"
DEPLOY_SCRIPT="${SUBSTRATE_DEPLOY_SCRIPT:-$SCRIPT_DIR/deploy-release.sh}"
UNIT=substrate-mcp.service
TOKEN_NAME=SUBSTRATE_TOKEN_DUET
TYPES_PATH=packages/mcp-server/src/types.ts

die() {
	printf '%s\n' "enable-duet: $*" >&2
	exit 1
}

say() {
	printf '%s\n' "enable-duet: $*"
}

usage() {
	cat >&2 <<'EOF'
usage: enable-duet.sh [--operator | --remove] [--user NAME]

--user is the account Duet's connector runs as (default: $SUDO_USER). Its
~/.config/substrate/duet.token receives the token, mode 0600.
EOF
	exit 2
}

mode=notes
owner="${SUDO_USER:-}"
while [[ $# -gt 0 ]]; do
	case "$1" in
	--operator) [[ $mode == notes ]] || usage; mode=operator ;;
	--remove) [[ $mode == notes ]] || usage; mode=remove ;;
	--user) [[ $# -ge 2 ]] || usage; owner="$2"; shift ;;
	*) usage ;;
	esac
	shift
done

[[ -n $owner && $owner != root ]] || die "pass --user with the account Duet's connector runs as"
owner_uid=$(id -u "$owner" 2>/dev/null) || die "no such user: $owner"
owner_home=$(getent passwd "$owner" | cut -d: -f6)
[[ -n $owner_home && -d $owner_home ]] || die "user $owner has no home directory"
[[ -f $ENV_FILE && -r $ENV_FILE && -w $ENV_FILE ]] || die "cannot read and write $ENV_FILE (run with sudo)"

as_owner() {
	if [[ $(id -u) == "$owner_uid" ]]; then
		"$@"
	else
		runuser -u "$owner" -- "$@"
	fi
}

# Last assignment wins, as in systemd. Surrounding quotes are dropped.
env_get() {
	local line value=""
	while IFS= read -r line || [[ -n $line ]]; do
		[[ $line == "$1="* ]] && value="${line#*=}"
	done <"$ENV_FILE"
	if [[ ${#value} -ge 2 && ${value:0:1} == "${value: -1}" && (${value:0:1} == "'" || ${value:0:1} == '"') ]]; then
		value="${value:1:${#value}-2}"
	fi
	printf '%s' "$value"
}

# Rewrites NAME in place, keeping the file's inode, owner and mode. An empty
# value removes the line.
env_set() {
	local name="$1" value="$2" tmp
	tmp=$(mktemp "$ENV_FILE.XXXXXX")
	grep -v "^$name=" "$ENV_FILE" >"$tmp" || true
	if [[ -n $value ]]; then
		[[ $value != *"'"* ]] || die "$name holds a single quote; edit $ENV_FILE by hand"
		if [[ $value =~ ^[A-Za-z0-9_,.:/@-]+$ ]]; then
			printf '%s=%s\n' "$name" "$value" >>"$tmp"
		else
			printf "%s='%s'\n" "$name" "$value" >>"$tmp"
		fi
	fi
	cat "$tmp" >"$ENV_FILE"
	rm -f "$tmp"
}

# list_edit NAME add|drop MEMBER, for comma or space separated lists.
list_edit() {
	local name="$1" op="$2" member="$3" item out=()
	local current
	current=$(env_get "$name")
	for item in ${current//,/ }; do
		[[ $item == "$member" ]] || out+=("$item")
	done
	[[ $op == add ]] && out+=("$member")
	local IFS=,
	env_set "$name" "${out[*]-}"
}

is_on() {
	case "$(env_get "$1" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')" in
	on | 1 | true | yes) return 0 ;;
	*) return 1 ;;
	esac
}

release_has_duet() {
	grep -q '^[[:space:]]*"duet",' "$RELEASE_ROOT/current/$TYPES_PATH" 2>/dev/null
}

deploy_main() {
	local sha tag bun_bin
	# The deploy runs git and bun as root against the owner's checkout.
	export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$REPO"
	as_owner git -C "$REPO" fetch -q origin main || die "could not fetch origin/main in $REPO"
	sha=$(as_owner git -C "$REPO" rev-parse --verify 'origin/main^{commit}')
	as_owner git -C "$REPO" show "$sha:$TYPES_PATH" | grep -q '^[[:space:]]*"duet",' ||
		die "origin/main does not have the duet surface yet; merge it first"
	tag="release-$(date -u +%Y%m%d)-${sha:0:8}"
	as_owner git -C "$REPO" rev-parse -q --verify "refs/tags/$tag" >/dev/null || as_owner git -C "$REPO" tag "$tag" "$sha"
	bun_bin=$(sed -n 's/^ExecStart=\([^[:space:]]*\).*/\1/p' "$UNIT_FILE" 2>/dev/null | head -n 1)
	[[ -n $bun_bin && -x $bun_bin ]] && PATH="$(dirname -- "$bun_bin"):$PATH"
	say "deploying $tag (the release is older than the duet surface)"
	SUBSTRATE_REPO="$REPO" SUBSTRATE_MAIN_REF=origin/main SUBSTRATE_RELEASE_ROOT="$RELEASE_ROOT" \
		SUBSTRATE_DEPLOY_PREFLIGHT=enforce bash "$DEPLOY_SCRIPT" "$tag" || die "deploy failed; nothing else was changed"
}

restart_and_check() {
	local deadline
	systemctl restart "$UNIT" || return 1
	deadline=$((SECONDS + HEALTH_DEADLINE))
	while ((SECONDS <= deadline)); do
		if curl -fsS -m 5 -o /dev/null "$HEALTH_URL" 2>/dev/null && systemctl is-active --quiet "$UNIT"; then
			return 0
		fi
		sleep 1
	done
	return 1
}

# Every refusal that can be known up front happens before anything changes.
if [[ $mode != remove ]]; then
	is_on SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE ||
		die "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE is not on in $ENV_FILE; steering writes would fail. See docs/live-steering.md"
	# The server refuses to boot (exit 78) on a token naming no surface, so the
	# release must know `duet` before the token is written.
	release_has_duet || deploy_main
	release_has_duet || die "the current release still lacks the duet surface"
fi

backup="$ENV_FILE.bak-duet-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p "$ENV_FILE" "$backup"

token=$(env_get "$TOKEN_NAME")
if [[ $mode == remove ]]; then
	if [[ -n $token ]]; then list_edit SUBSTRATE_OPERATOR_TOKENS drop "$token"; fi
	list_edit SUBSTRATE_PLANNING_STEERING_PRINCIPALS drop duet
	list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS drop duet
	env_set "$TOKEN_NAME" ""
else
	if [[ -z $token ]]; then
		token=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
		env_set "$TOKEN_NAME" "$token"
	fi
	env_set SUBSTRATE_PLANNING_STEERING on
	env_set SUBSTRATE_STEERING_MESSAGING on
	# The public session digest is how a non-operator finds live sessions.
	env_set SUBSTRATE_BRIEF_SESSIONS on
	list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS add duet
	if [[ $mode == operator ]]; then
		list_edit SUBSTRATE_OPERATOR_TOKENS add "$token"
		list_edit SUBSTRATE_PLANNING_STEERING_PRINCIPALS add duet
	else
		list_edit SUBSTRATE_OPERATOR_TOKENS drop "$token"
		list_edit SUBSTRATE_PLANNING_STEERING_PRINCIPALS drop duet
	fi
	# A configured repository scope grants a missing surface nothing.
	scopes=$(env_get SUBSTRATE_REPO_SCOPES)
	if [[ -n $scopes ]]; then
		scopes=$(SCOPES="$scopes" python3 -I -c '
import json, os
scopes = json.loads(os.environ["SCOPES"])
scopes.setdefault("duet", list(scopes.get("claude-code", [])))
print(json.dumps(scopes, separators=(",", ":")))
') || die "SUBSTRATE_REPO_SCOPES is not valid JSON"
		env_set SUBSTRATE_REPO_SCOPES "$scopes"
		say "repository scope for duet follows claude-code"
	fi
fi

if ! restart_and_check; then
	cat "$backup" >"$ENV_FILE"
	restart_and_check || die "substrate-mcp is unhealthy even with the previous env file; check journalctl -u $UNIT"
	die "substrate-mcp did not come up with the Duet settings; the previous env file is restored"
fi

token_dir="$owner_home/.config/substrate"
token_file="$token_dir/duet.token"
if [[ $mode == remove ]]; then
	as_owner rm -f "$token_file"
	say "done: Duet's token and grants are removed"
else
	as_owner mkdir -p -m 700 "$token_dir"
	printf '%s\n' "$token" | as_owner sh -c 'umask 077; cat >"$1.tmp" && mv -f "$1.tmp" "$1"' sh "$token_file"
	say "done: Duet connected ($mode grant); token in $token_file"
fi
say "previous env file kept at $backup"
