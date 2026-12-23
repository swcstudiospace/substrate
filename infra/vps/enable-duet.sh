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

SCRIPT_PATH=$(readlink -f -- "$0" 2>/dev/null || printf '%s' "$0")
SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$SCRIPT_PATH")" && pwd)
SCRIPT_PATH="$SCRIPT_DIR/$(basename -- "$SCRIPT_PATH")"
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

[[ $HEALTH_DEADLINE =~ ^[0-9]+$ ]] || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"
HEALTH_DEADLINE=$((10#$HEALTH_DEADLINE))
((HEALTH_DEADLINE > 0)) || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"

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

# --remove must still work when the connector account is already gone: it
# only needs the server env file. Token-file handling is skipped then.
owner_valid=0
owner_uid=""
owner_home=""
if [[ -n $owner && $owner != root ]] && owner_uid=$(id -u "$owner" 2>/dev/null) &&
	owner_home=$(getent passwd "$owner" 2>/dev/null | cut -d: -f6) && [[ -n $owner_home && -d $owner_home ]]; then
	owner_valid=1
fi
if [[ $mode != remove && $owner_valid != 1 ]]; then
	[[ -n $owner && $owner != root ]] || die "pass --user with the account Duet's connector runs as"
	[[ -n $owner_uid ]] || die "no such user: $owner"
	die "user $owner has no home directory"
fi
[[ -f $ENV_FILE && -r $ENV_FILE && -w $ENV_FILE ]] || die "cannot read and write $ENV_FILE (run with sudo)"

token_dir=""
token_file=""
if [[ -n $owner_home ]]; then
	token_dir="$owner_home/.config/substrate"
	token_file="$token_dir/duet.token"
fi
# Refuse symlinked token paths in every mode, before anything changes: writing
# or removing through a symlinked dir would act outside the owner's real home.
if [[ $owner_valid == 1 ]]; then
	[[ ! -L $token_dir ]] || die "$token_dir is a symlink; refusing to use the token file through it"
	[[ ! -L $(dirname -- "$token_dir") ]] || die "$(dirname -- "$token_dir") is a symlink; refusing to use the token file through it"
fi

backup=""
committed=0
token_file_snapshot=0
token_file_existed=0
token_file_prior=""

# Drop git-redirection and loader variables from the caller's environment;
# a login shell via runuser resets the rest (PATH, GIT_CONFIG_*, HOME).
as_owner() {
	if [[ $(id -u) == "$owner_uid" ]]; then
		env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR \
			-u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES \
			-u GIT_NAMESPACE -u GIT_PREFIX -u GIT_CEILING_DIRECTORIES \
			-u LD_PRELOAD -u LD_LIBRARY_PATH "$@"
	else
		runuser -u "$owner" -l -- env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE \
			-u GIT_COMMON_DIR -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES \
			-u GIT_NAMESPACE -u GIT_PREFIX -u GIT_CEILING_DIRECTORIES \
			-u LD_PRELOAD -u LD_LIBRARY_PATH "$@"
	fi
}

# systemd EnvironmentFile accepts leading whitespace and an `export`
# prefix; env_get and env_set must both recognise (and remove) those forms.
env_assignment_re='^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*[[:space:]]*='

# Last assignment wins, as in systemd. Surrounding quotes are dropped.
env_get() {
	local line value=""
	while IFS= read -r line || [[ -n $line ]]; do
		if [[ $line =~ ^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*= ]]; then
			value="${line#*=}"
		fi
	done <"$ENV_FILE"
	value="${value#"${value%%[![:space:]]*}"}"
	value="${value%"${value##*[![:space:]]}"}"
	if [[ ${#value} -ge 2 && (${value:0:1} == "'" || ${value:0:1} == '"') && ${value:0:1} == "${value: -1}" ]]; then
		value="${value:1:${#value}-2}"
	fi
	printf '%s' "$value"
}

# Atomically replace $ENV_FILE with $1's contents (same dir, mode/owner
# preserved), so a failed write never leaves it truncated.
install_env_file() {
	local src="$1" tmp
	tmp=$(mktemp "$(dirname -- "$ENV_FILE")/.enable-duet.XXXXXX") || return 1
	if ! cat "$src" >"$tmp"; then
		rm -f "$tmp"
		return 1
	fi
	chmod --reference="$ENV_FILE" "$tmp" 2>/dev/null || chmod 600 "$tmp" || true
	chown --reference="$ENV_FILE" "$tmp" 2>/dev/null || true
	mv -f "$tmp" "$ENV_FILE"
}

restore_backup() {
	[[ -n $backup && -f $backup ]] || return 1
	install_env_file "$backup"
}

# The token file is part of the commit: snapshot it before env edits so a
# failed restart can put it back (or remove a newly written one) alongside
# the env file, instead of leaving it inconsistent with the restored env.
snapshot_token_file() {
	[[ $owner_valid == 1 && -n $token_file ]] || return 0
	token_file_snapshot=1
	if [[ -f $token_file ]]; then
		token_file_existed=1
		token_file_prior=$(cat -- "$token_file") || return 1
	fi
}

restore_token_file() {
	[[ $token_file_snapshot == 1 && $owner_valid == 1 && -n $token_file ]] || return 0
	if [[ $token_file_existed == 1 ]]; then
		as_owner mkdir -p -m 700 "$token_dir" || return 1
		as_owner chmod 700 "$token_dir" || return 1
		printf '%s\n' "$token_file_prior" | as_owner sh -c 'umask 077; tmp=$(mktemp "$1.tmp.XXXXXX") || exit 1; cat >"$tmp" || { rm -f "$tmp"; exit 1; }; chmod 600 "$tmp" || { rm -f "$tmp"; exit 1; }; mv -f "$tmp" "$1"' sh "$token_file"
	else
		as_owner rm -f "$token_file"
	fi
}

# Roll back any half-applied env edits: restore the backup atomically and
# restart, preserving the original exit status. No-op once committed.
rollback_on_exit() {
	local status=$?
	trap - EXIT
	if [[ $status -ne 0 && -n $backup && $committed != 1 ]]; then
		local restored=1
		restore_backup || { restored=0; printf '%s\n' "enable-duet: could not restore $backup to $ENV_FILE" >&2; }
		restore_token_file || { restored=0; printf '%s\n' "enable-duet: could not restore the previous token file $token_file" >&2; }
		if [[ $restored == 1 ]]; then
			restart_and_check >/dev/null 2>&1 || \
				printf '%s\n' "enable-duet: rollback restart failed; check journalctl -u $UNIT" >&2
		fi
	fi
	exit "$status"
}
trap rollback_on_exit EXIT

prune_backups() {
	local -a files=()
	local f i
	shopt -s nullglob
	files=("$ENV_FILE".bak-duet-*)
	shopt -u nullglob
	for ((i = 0; i < ${#files[@]} - 5; i++)); do
		rm -f -- "${files[i]}"
	done
}

# Rewrites NAME, keeping the file's owner and mode (via atomic rename).
# An empty value removes every assignment of NAME, in any accepted form.
env_set() {
	local name="$1" value="$2" tmp
	case "$value" in
	*$'\n'* | *$'\r'*) die "$name holds a newline; edit $ENV_FILE by hand" ;;
esac
	# systemd would expand $ and process backslash escapes (and a single
	# quote cannot be represented in the single-quoted form below); refuse
	# rather than silently change the value on the next parse.
	if [[ $value == *'$'* || $value == *\\* || $value == *"'"* ]]; then
		die "$name holds a character systemd would expand or misparse (\$, backslash or single quote); edit $ENV_FILE by hand"
	fi
	tmp=$(mktemp "$ENV_FILE.XXXXXX") || die "cannot write a temporary file next to $ENV_FILE"
	grep -v -E "^[[:space:]]*(export[[:space:]]+)?${name}[[:space:]]*=" "$ENV_FILE" >"$tmp" || true
	if [[ -n $value ]]; then
		if [[ $value =~ ^[A-Za-z0-9_,.:/@-]+$ ]]; then
			printf '%s=%s\n' "$name" "$value" >>"$tmp"
		else
			printf "%s='%s'\n" "$name" "$value" >>"$tmp"
		fi
	fi
	if ! install_env_file "$tmp"; then
		rm -f "$tmp"
		die "cannot write $ENV_FILE"
	fi
	rm -f "$tmp"
}

# list_edit NAME add|drop MEMBER, for comma-separated lists (the server's
# form; whitespace after a comma is trimmed). Split only on commas and
# refuse entries holding whitespace or empty entries: splitting a quoted
# token such as "a b" into two would silently invent credentials. `read -a`
# splits without pathname expansion, so a token such as `*` is preserved
# verbatim instead of expanding to filenames in the cwd.
list_edit() {
	local name="$1" op="$2" member="$3" item trimmed out=()
	local current trimmed_current
	local -a raw_items=() items=()
	[[ -n $member ]] || die "$name member must not be empty"
	case "$member" in
	*','* | *' '* | *$'\t'*) die "$name member holds a comma or whitespace; edit $ENV_FILE by hand" ;;
	esac
	current=$(env_get "$name")
	if [[ -n $current ]]; then
		trimmed_current="${current#"${current%%[![:space:]]*}"}"
		trimmed_current="${trimmed_current%"${trimmed_current##*[![:space:]]}"}"
		case "$trimmed_current" in
		','* | *',' | *',,'*) die "$name holds an empty entry; edit $ENV_FILE by hand" ;;
		esac
		IFS=',' read -r -a raw_items <<<"$current" || true
		for item in ${raw_items[@]+"${raw_items[@]}"}; do
			trimmed="${item#"${item%%[![:space:]]*}"}"
			trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
			[[ -n $trimmed ]] || die "$name holds an empty entry; edit $ENV_FILE by hand"
			case "$trimmed" in
			*' '* | *$'\t'*) die "$name holds an entry with whitespace; edit $ENV_FILE by hand" ;;
			esac
			items+=("$trimmed")
		done
	fi
	for item in ${items[@]+"${items[@]}"}; do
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

validate_repo() {
	local top origin_url
	[[ -f $REPO/$TYPES_PATH && -f $REPO/infra/vps/deploy-release.sh ]] ||
		die "$REPO is not a substrate checkout (missing expected files)"
	[[ $SCRIPT_PATH == "$REPO/infra/vps/enable-duet.sh" ]] ||
		die "this script is not $REPO/infra/vps/enable-duet.sh; run it from a substrate checkout, not a copy or symlink"
	top=$(as_owner git -c safe.directory="$REPO" -C "$REPO" rev-parse --show-toplevel 2>/dev/null) ||
		die "$REPO is not a git checkout"
	top=$(CDPATH='' cd -- "$top" && pwd) || die "$REPO is not a git checkout"
	[[ $top == "$REPO" ]] ||
		die "$REPO is not the top of its git checkout (top is $top); refusing to deploy it"
	origin_url=$(as_owner git -c safe.directory="$REPO" -C "$REPO" remote get-url origin 2>/dev/null) ||
		die "no origin remote in $REPO"
	[[ $origin_url == *substrate* ]] ||
		die "origin in $REPO ($origin_url) is not a substrate remote; refusing to deploy it"
	[[ -f $DEPLOY_SCRIPT ]] || die "deploy script $DEPLOY_SCRIPT does not exist"
}

deploy_main() {
	local sha tag bun_bin existing
	validate_repo
	# The deploy script runs git as root against the owner's checkout.
	export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$REPO"
	as_owner git -c safe.directory="$REPO" -C "$REPO" fetch -q origin main || die "could not fetch origin/main in $REPO"
	sha=$(as_owner git -c safe.directory="$REPO" -C "$REPO" rev-parse --verify 'origin/main^{commit}')
	as_owner git -c safe.directory="$REPO" -C "$REPO" show "$sha:$TYPES_PATH" | grep -q '^[[:space:]]*"duet",' ||
		die "origin/main does not have the duet surface yet; merge it first"
	tag="release-$(date -u +%Y%m%d)-${sha:0:8}"
	existing=$(as_owner git -c safe.directory="$REPO" -C "$REPO" rev-parse -q --verify "refs/tags/$tag^{commit}" 2>/dev/null || true)
	if [[ -n $existing ]]; then
		[[ $existing == "$sha" ]] ||
			die "tag $tag already exists at $existing, not at origin/main $sha; refusing to deploy the wrong release"
	else
		as_owner git -c safe.directory="$REPO" -C "$REPO" tag "$tag" "$sha"
	fi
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

# Validate/compute the repository-scope migration before any env edit, so
# a malformed SUBSTRATE_REPO_SCOPES dies with the file untouched (the EXIT
# trap is the backstop for later failures).
scopes_json=""
if [[ $mode != remove ]]; then
	scopes=$(env_get SUBSTRATE_REPO_SCOPES)
	if [[ -n $scopes ]]; then
		scopes_json=$(SCOPES="$scopes" python3 -I -c '
import json, os, sys
scopes = json.loads(os.environ["SCOPES"])
if not isinstance(scopes, dict):
    sys.exit("SUBSTRATE_REPO_SCOPES must be a JSON object")
cc = scopes.get("claude-code", [])
if not isinstance(cc, list) or not all(isinstance(v, str) for v in cc):
    sys.exit("SUBSTRATE_REPO_SCOPES claude-code must be a list of strings")
scopes.setdefault("duet", list(cc))
print(json.dumps(scopes, separators=(",", ":")))
') || die "SUBSTRATE_REPO_SCOPES must be a JSON object whose claude-code value is a list of strings"
	fi
fi

backup="$ENV_FILE.bak-duet-$(date -u +%Y%m%dT%H%M%SZ)-$$"
(umask 077 && cp "$ENV_FILE" "$backup") || die "cannot back up $ENV_FILE to $backup"
chmod 600 "$backup" || die "cannot restrict $backup"
snapshot_token_file || die "cannot read the existing token file $token_file"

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
	# Computed and validated before the backup above.
	if [[ -n $scopes_json ]]; then
		env_set SUBSTRATE_REPO_SCOPES "$scopes_json"
		say "repository scope for duet follows claude-code"
	fi
fi

# Token file first, health check second: the EXIT trap restores both the
# env backup and the snapshot token file (or removes a newly written one)
# before restarting, so a failed check never leaves them inconsistent.
if [[ $mode == remove ]]; then
	# rm on the path removes a symlink itself, never its target; a symlinked
	# token_dir was already refused above, in this mode too.
	if [[ $owner_valid == 1 ]]; then
		as_owner rm -f "$token_file"
	fi
else
	as_owner mkdir -p -m 700 "$token_dir"
	as_owner chmod 700 "$token_dir"
	printf '%s\n' "$token" | as_owner sh -c 'umask 077; tmp=$(mktemp "$1.tmp.XXXXXX") || exit 1; cat >"$tmp" || { rm -f "$tmp"; exit 1; }; chmod 600 "$tmp" || { rm -f "$tmp"; exit 1; }; mv -f "$tmp" "$1"' sh "$token_file"
fi

if ! restart_and_check; then
	die "substrate-mcp did not come up with the Duet settings; the previous env file and token file are restored"
fi

if [[ $mode == remove ]]; then
	if [[ $owner_valid == 1 ]]; then
		say "done: Duet's token and grants are removed"
	else
		say "done: Duet's token and grants are removed from $ENV_FILE (user ${owner:-unknown} is absent, so no token file was removed)"
	fi
else
	say "done: Duet connected ($mode grant); token in $token_file"
fi
committed=1
prune_backups
say "previous env file kept at $backup (older duet backups pruned to the newest 5)"
