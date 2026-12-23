#!/usr/bin/env bash
# Connect Claude Duet to this host's substrate-mcp. Run as root on the host,
# from a clone root owns (docs/duet-surface.md).
#
# It deploys the clone's commit when the pinned release predates the `duet`
# surface, mints Duet a fresh surface token (server side in the env file, client
# side in an owner-only file Duet's bridge reads), turns on the steering it
# needs, restarts substrate-mcp and checks health. Anything that fails puts the
# previous env file back and restarts again. No token value is ever printed.
#
# Grants, declarative: each run sets exactly the grant asked for.
#   default     Duet sends annotate and redirect notes as an agent principal.
#   --operator  also queue pause. This adds Duet's token to
#               SUBSTRATE_OPERATOR_TOKENS, which carries EVERY operator power
#               (see docs/duet-surface.md), not only steering.
#   --remove    revoke Duet's token and grants. Flags stay as they are.
#
# Every step on the connector account's files runs as that account, so it can
# reach nothing the account could not reach by itself.
#
# Tests point SUBSTRATE_ENV_FILE, SUBSTRATE_RELEASE_ROOT, SUBSTRATE_UNIT_FILE,
# SUBSTRATE_HEALTH_URL and PATH at stubs.
set -euo pipefail

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd)
REPO=$(CDPATH='' cd -- "$SCRIPT_DIR/../.." && pwd)
ENV_FILE="${SUBSTRATE_ENV_FILE:-/etc/substrate/substrate.env}"
RELEASE_ROOT="${SUBSTRATE_RELEASE_ROOT:-/opt/agent-substrate}"
UNIT_FILE="${SUBSTRATE_UNIT_FILE:-/etc/systemd/system/substrate-mcp.service}"
HEALTH_URL="${SUBSTRATE_HEALTH_URL:-http://127.0.0.1:7410/healthz}"
HEALTH_DEADLINE="${SUBSTRATE_HEALTH_DEADLINE:-30}"
UNIT=substrate-mcp.service
TOKEN_NAME=SUBSTRATE_TOKEN_DUET
TYPES_PATH=packages/mcp-server/src/types.ts
OWNER_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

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

[[ $owner != root ]] || die "pass --user with the account Duet's connector runs as, not root"
[[ $HEALTH_DEADLINE =~ ^[1-9][0-9]*$ ]] || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"

# --remove still revokes on the server when the account is already gone.
owner_uid=""
owner_home=""
if [[ -n $owner ]]; then
	owner_uid=$(id -u "$owner" 2>/dev/null) || owner_uid=""
	owner_home=$(getent passwd "$owner" 2>/dev/null | cut -d: -f6) || owner_home=""
fi
owner_valid=0
[[ -n $owner_uid && -n $owner_home && -d $owner_home ]] && owner_valid=1
if [[ $mode != remove && $owner_valid != 1 ]]; then
	[[ -n $owner ]] || die "pass --user with the account Duet's connector runs as"
	die "user $owner does not exist or has no home directory"
fi
token_file="$owner_home/.config/substrate/duet.token"
[[ -f $ENV_FILE && -r $ENV_FILE && -w $ENV_FILE ]] || die "cannot read and write $ENV_FILE (run with sudo)"

# Run a command as the connector's account with a clean environment and a fixed
# PATH. `runuser -u` cannot take `-l` (util-linux refuses the pair).
as_owner() {
	local -a clean=(env -i "HOME=$owner_home" "USER=$owner" "LOGNAME=$owner" "PATH=$OWNER_PATH")
	if [[ $(id -u) == "$owner_uid" ]]; then
		"${clean[@]}" "$@"
	else
		runuser -u "$owner" -- "${clean[@]}" "$@"
	fi
}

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
	tmp=$(mktemp "$ENV_FILE.tmp.XXXXXX") || return 1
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
	# systemd would expand or misparse these, so never write them.
	[[ $value != *[$'\n\r$\\\'']* ]] || die "$name holds a character systemd would change; edit $ENV_FILE by hand"
	next=$(mktemp "$ENV_FILE.next.XXXXXX") || die "cannot write next to $ENV_FILE"
	grep -v -E "^[[:space:]]*${name}=" "$ENV_FILE" >"$next" || [[ $? == 1 ]] || die "cannot read $ENV_FILE"
	if [[ -n $value ]]; then
		if [[ $value =~ ^[A-Za-z0-9_,.:/@-]+$ ]]; then
			printf '%s=%s\n' "$name" "$value" >>"$next"
		else
			printf "%s='%s'\n" "$name" "$value" >>"$next"
		fi
	fi
	install_env_file "$next" || die "cannot write $ENV_FILE"
	rm -f "$next"
}

# list_edit NAME add|drop MEMBER for a comma separated list. An entry holding
# whitespace is refused rather than split into two credentials.
list_edit() {
	local name="$1" op="$2" member="$3" current item out=()
	local -a items=()
	current=$(env_get "$name")
	IFS=, read -r -a items <<<"$current" || true
	for item in ${items[@]+"${items[@]}"}; do
		item="${item#"${item%%[![:space:]]*}"}"
		item="${item%"${item##*[![:space:]]}"}"
		[[ -n $item && $item != *[[:space:]]* ]] || die "$name holds an empty or spaced entry; edit $ENV_FILE by hand"
		[[ $item == "$member" ]] || out+=("$item")
	done
	[[ $op == add ]] && out+=("$member")
	local IFS=,
	env_set "$name" "${out[*]-}"
}

is_on() {
	case "$(env_get "$1" | tr '[:upper:]' '[:lower:]')" in
	on | 1 | true | yes) return 0 ;;
	*) return 1 ;;
	esac
}

release_has_duet() {
	grep -q '^[[:space:]]*"duet",' "$RELEASE_ROOT/current/$TYPES_PATH" 2>/dev/null
}

# Deploy exactly the commit this script came from. The clone must belong to the
# user running the script, so root runs no git config, hook or script that
# another account can write.
deploy_clone() {
	local sha tag existing bun_bin
	[[ -O $REPO && -O $REPO/.git && -O $SCRIPT_DIR/deploy-release.sh ]] ||
		die "the release needs deploying and $REPO is not a clone this user owns; see docs/duet-surface.md"
	sha=$(git -C "$REPO" rev-parse --verify 'HEAD^{commit}') || die "$REPO has no commit to deploy"
	git -C "$REPO" show "$sha:$TYPES_PATH" | grep -q '^[[:space:]]*"duet",' ||
		die "$sha does not have the duet surface; clone main after it merges"
	tag="release-$(date -u +%Y%m%d)-${sha:0:8}"
	if existing=$(git -C "$REPO" rev-parse -q --verify "refs/tags/$tag^{commit}"); then
		[[ $existing == "$sha" ]] || die "tag $tag already names $existing, not $sha"
	else
		git -C "$REPO" tag "$tag" "$sha" || die "could not tag $sha as $tag"
	fi
	bun_bin=$(sed -n 's/^ExecStart=\([^[:space:]]*\).*/\1/p' "$UNIT_FILE" 2>/dev/null | head -n 1) || bun_bin=""
	if [[ -n $bun_bin && -x $bun_bin ]]; then PATH="$(dirname -- "$bun_bin"):$PATH"; fi
	say "deploying $tag (the release is older than the duet surface)"
	SUBSTRATE_REPO="$REPO" SUBSTRATE_MAIN_REF=origin/main SUBSTRATE_RELEASE_ROOT="$RELEASE_ROOT" \
		SUBSTRATE_DEPLOY_PREFLIGHT=enforce bash "$SCRIPT_DIR/deploy-release.sh" "$tag" ||
		die "deploy failed; the env file was not touched"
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
rollback_on_exit() {
	local status=$?
	trap - EXIT
	if [[ $status -ne 0 && -n $backup ]]; then
		if install_env_file "$backup" && restart_and_check; then
			say "the previous env file is restored" >&2
		else
			say "could not restore a healthy service; the previous env file is $backup, check journalctl -u $UNIT" >&2
		fi
	fi
	exit "$status"
}

# A configured repository scope grants a missing surface nothing.
scopes_json=""
scopes=$(env_get SUBSTRATE_REPO_SCOPES)
if [[ $mode != remove && -n $scopes ]]; then
	scopes_json=$(SCOPES="$scopes" python3 -I -c '
import json, os, sys
scopes = json.loads(os.environ["SCOPES"])
if not isinstance(scopes, dict) or not isinstance(scopes.get("claude-code", []), list):
    sys.exit(1)
scopes.setdefault("duet", list(scopes.get("claude-code", [])))
print(json.dumps(scopes, separators=(",", ":")))
') || die "SUBSTRATE_REPO_SCOPES must be a JSON object of lists"
fi

# Every refusal that can be known up front happens before anything changes.
if [[ $mode != remove ]]; then
	is_on SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE ||
		die "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE is not on in $ENV_FILE; steering writes would fail. See docs/live-steering.md"
	# The server refuses to boot (exit 78) on a token naming no surface, so the
	# release must know `duet` before the token is written.
	if ! release_has_duet; then deploy_clone; fi
	release_has_duet || die "the current release still lacks the duet surface"
fi

# The tokens Duet holds now, on either side, so every earlier grant is revoked.
old_tokens=()
current=$(env_get "$TOKEN_NAME")
if [[ -n $current ]]; then old_tokens+=("$current"); fi
if [[ $owner_valid == 1 ]] && current=$(as_owner cat -- "$token_file" 2>/dev/null); then
	if [[ $current =~ ^[0-9a-f]{64}$ ]]; then
		old_tokens+=("$current")
	else
		say "warning: $token_file does not hold a token this script wrote; check SUBSTRATE_OPERATOR_TOKENS for a leftover" >&2
	fi
fi

trap rollback_on_exit EXIT
(umask 077 && cp "$ENV_FILE" "$ENV_FILE.bak-duet") || die "cannot back up $ENV_FILE"
backup="$ENV_FILE.bak-duet"

for current in ${old_tokens[@]+"${old_tokens[@]}"}; do
	list_edit SUBSTRATE_OPERATOR_TOKENS drop "$current"
done
list_edit SUBSTRATE_PLANNING_STEERING_PRINCIPALS drop duet
list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS drop duet

token=""
if [[ $mode == remove ]]; then
	env_set "$TOKEN_NAME" ""
else
	# A new token every run, so a copy of an earlier one gains nothing when the
	# grant changes.
	token=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
	env_set "$TOKEN_NAME" "$token"
	env_set SUBSTRATE_PLANNING_STEERING on
	env_set SUBSTRATE_STEERING_MESSAGING on
	# The public session digest is how a non-operator finds live sessions.
	env_set SUBSTRATE_BRIEF_SESSIONS on
	list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS add duet
	if [[ $mode == operator ]]; then
		list_edit SUBSTRATE_OPERATOR_TOKENS add "$token"
		list_edit SUBSTRATE_PLANNING_STEERING_PRINCIPALS add duet
	fi
	if [[ -n $scopes_json ]]; then
		env_set SUBSTRATE_REPO_SCOPES "$scopes_json"
		say "repository scope for duet follows claude-code"
	fi
fi

restart_and_check || die "substrate-mcp did not come up with the Duet settings"

# The client file changes only once the server accepts the new settings, and a
# failure here still rolls the server back.
if [[ $mode == remove ]]; then
	# The server accepted the revocation, so nothing from here may undo it.
	trap - EXIT
	if [[ $owner_valid == 1 ]]; then
		as_owner rm -f -- "$token_file" || die "revoked on the server, but $token_file could not be deleted; delete it by hand"
	fi
else
	printf '%s\n' "$token" | as_owner sh -c '
		umask 077
		dir=$(dirname -- "$1")
		mkdir -p -- "$dir" && chmod 700 -- "$dir" || exit 1
		tmp=$(mktemp "$1.tmp.XXXXXX") || exit 1
		cat >"$tmp" && mv -f -- "$tmp" "$1" || { rm -f -- "$tmp"; exit 1; }
	' sh "$token_file" || die "cannot write $token_file"
fi

trap - EXIT
if [[ $mode == remove ]]; then
	say "done: Duet's token and grants are removed"
else
	say "done: Duet connected ($mode grant); token in $token_file"
fi
say "previous env file kept at $backup"
