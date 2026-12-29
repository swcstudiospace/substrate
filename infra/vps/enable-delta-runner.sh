#!/usr/bin/env bash
# Set up the Delta runner resident on this host (docs/delta-rooms.md#the-runner-resident). Run as root, from a clone root owns.
#
# It deploys the clone's commit when the pinned release predates the `delta` surface, creates the unprivileged substrate-runner user, turns off its
# lingering and masks its user manager so nothing of it runs outside the units, installs and
# starts the sandboxed runner and the resident's unit, creates each allowlisted repository's checkout and anchor thread, mints the `delta` token
# (server side in the env file, resident side in a root-only credential file), adds `delta` to the rooms surfaces and the steering agent principals,
# restarts substrate-mcp and checks health. A failure after the env file changed puts the previous one back. No token value is ever printed.
# It never sets SUBSTRATE_DELTA_RUNNER: turn it on by hand once a probe turn has run on this host.
#
#   --remove    stop and disable the runner units and revoke the token and grants. The user, its files and the user manager mask stay.
#
# It requires rooms, steering, steering messaging and the steering audit table on already, and SUBSTRATE_DELTA_WATCH off: a turn holds the
# runner's Delta sign-in, so it can post a notice that the watch would deliver as another surface's.
#
# Before the first run: Delta installed root-owned under /opt/delta-runner, a root-owned bare mirror per repository at
# /opt/delta-runner/mirrors/<owner>/<name>.git, and /etc/substrate/delta-runner.env naming SUBSTRATE_DELTA_RUNNER_REPOS.
#
# Tests point SUBSTRATE_ENV_FILE, SUBSTRATE_RELEASE_ROOT, SUBSTRATE_UNIT_FILE, SUBSTRATE_HEALTH_URL, SUBSTRATE_DELTA_* and PATH at stubs.
set -euo pipefail

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd)
REPO=$(CDPATH='' cd -- "$SCRIPT_DIR/../.." && pwd)
ENV_FILE="${SUBSTRATE_ENV_FILE:-/etc/substrate/substrate.env}"
RUNNER_ENV="${SUBSTRATE_DELTA_RUNNER_ENV_FILE:-/etc/substrate/delta-runner.env}"
TOKEN_FILE="${SUBSTRATE_DELTA_TOKEN_FILE:-/etc/substrate/delta-runner.token}"
RELEASE_ROOT="${SUBSTRATE_RELEASE_ROOT:-/opt/agent-substrate}"
UNIT_FILE="${SUBSTRATE_UNIT_FILE:-/etc/systemd/system/substrate-mcp.service}"
UNIT_DIR="${SUBSTRATE_DELTA_UNIT_DIR:-/etc/systemd/system}"
PREFIX="${SUBSTRATE_DELTA_PREFIX:-/opt/delta-runner}"
RUNNER_HOME="${SUBSTRATE_DELTA_HOME:-/var/lib/substrate-runner}"
WAKER_HOME="${SUBSTRATE_DELTA_WAKER_HOME:-/var/lib/substrate-delta-waker}"
HEALTH_URL="${SUBSTRATE_HEALTH_URL:-http://127.0.0.1:7410/healthz}"
HEALTH_DEADLINE="${SUBSTRATE_HEALTH_DEADLINE:-30}"
UNIT=substrate-mcp.service
RUNNER=substrate-runner
RUNNER_UNIT=delta-runner-resident.service
WAKER_UNIT=substrate-delta-waker.service
TOKEN_NAME=SUBSTRATE_TOKEN_DELTA
TYPES_PATH=packages/mcp-server/src/types.ts
RUNNER_PATH=/usr/local/bin:/usr/bin:/bin

die() {
	printf '%s\n' "enable-delta-runner: $*" >&2
	exit 1
}

say() {
	printf '%s\n' "enable-delta-runner: $*"
}

mode=enable
case "$#:${1:-}" in
0:) ;;
1:--remove) mode=remove ;;
*)
	printf '%s\n' "usage: enable-delta-runner.sh [--remove]" >&2
	exit 2
	;;
esac
[[ $HEALTH_DEADLINE =~ ^[1-9][0-9]*$ ]] || die "SUBSTRATE_HEALTH_DEADLINE must be a positive integer"
[[ -f $ENV_FILE && -r $ENV_FILE && -w $ENV_FILE ]] || die "cannot read and write $ENV_FILE (run with sudo)"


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

# Run a command as the runner user with a clean environment and a fixed PATH,
# from /: nothing in a directory the runner can write is picked up by root.
as_runner() {
	(cd / && runuser -u "$RUNNER" -- env -i "HOME=$RUNNER_HOME" "USER=$RUNNER" "LOGNAME=$RUNNER" "PATH=$RUNNER_PATH" "GIT_CONFIG_GLOBAL=$PREFIX/gitconfig" "$@")
}

# A turn could otherwise have logind start user@UID, whose units run outside the runner's sandbox, and keep it across reboots.
lock_user_manager() {
	local uid
	uid=$(id -u "$RUNNER") || die "cannot read the uid of $RUNNER"
	loginctl disable-linger "$RUNNER" || die "cannot disable lingering for $RUNNER"
	systemctl mask --now "user@$uid.service" || die "cannot mask user@$uid.service"
}

# The first string under one of the keys $1.. in the JSON lines on stdin.
json_field() {
	python3 -I -c '
import json, sys
def find(value, key):
    if isinstance(value, dict):
        if isinstance(value.get(key), str) and value[key]:
            return value[key]
        for child in value.values():
            found = find(child, key)
            if found:
                return found
    return None
text = sys.stdin.read()
documents = []
try:
    documents.append(json.loads(text))
except ValueError:
    for line in text.splitlines():
        try:
            documents.append(json.loads(line))
        except ValueError:
            pass
for key in sys.argv[1:]:
    for document in documents:
        found = find(document, key)
        if found:
            print(found)
            sys.exit(0)
sys.exit(1)
' "$@"
}

release_has_delta() {
	grep -q '^[[:space:]]*"delta",' "$RELEASE_ROOT/current/$TYPES_PATH" 2>/dev/null
}

# Deploy exactly the commit this script came from. The clone must belong to the
# user running the script, so root runs no git config, hook or script that
# another account can write.
deploy_clone() {
	local sha tag existing bun_bin
	[[ -O $REPO && -O $REPO/.git && -O $SCRIPT_DIR/deploy-release.sh ]] ||
		die "the release needs deploying and $REPO is not a clone this user owns"
	sha=$(git -C "$REPO" rev-parse --verify 'HEAD^{commit}') || die "$REPO has no commit to deploy"
	git -C "$REPO" show "$sha:$TYPES_PATH" | grep -q '^[[:space:]]*"delta",' ||
		die "$sha does not have the delta surface; clone main after it merges"
	tag="release-$(date -u +%Y%m%d)-${sha:0:8}"
	if existing=$(git -C "$REPO" rev-parse -q --verify "refs/tags/$tag^{commit}"); then
		[[ $existing == "$sha" ]] || die "tag $tag already names $existing, not $sha"
	else
		git -C "$REPO" tag "$tag" "$sha" || die "could not tag $sha as $tag"
	fi
	bun_bin=$(sed -n 's/^ExecStart=\([^[:space:]]*\).*/\1/p' "$UNIT_FILE" 2>/dev/null | head -n 1) || bun_bin=""
	if [[ -n $bun_bin && -x $bun_bin ]]; then PATH="$(dirname -- "$bun_bin"):$PATH"; fi
	say "deploying $tag (the release is older than the delta surface)"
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

# The allowlist, `owner/name=/path` entries, read the way systemd reads it.
repos=()
checkouts=()
if [[ $mode != remove ]]; then
	[[ -r $RUNNER_ENV ]] || die "write $RUNNER_ENV first (SUBSTRATE_DELTA_RUNNER_REPOS=owner/name=$RUNNER_HOME/repos/name)"
	list=$(ENV_FILE="$RUNNER_ENV" && env_get SUBSTRATE_DELTA_RUNNER_REPOS)
	IFS=, read -r -a entries <<<"$list" || true
	for entry in ${entries[@]+"${entries[@]}"}; do
		entry="${entry//[[:space:]]/}"
		[[ -n $entry ]] || continue
		[[ $entry =~ ^([A-Za-z0-9_-][A-Za-z0-9._-]*/[A-Za-z0-9_-][A-Za-z0-9._-]*)=(.+)$ ]] || die "SUBSTRATE_DELTA_RUNNER_REPOS holds an entry that is not owner/name=/path"
		repo="${BASH_REMATCH[1],,}"
		path="${BASH_REMATCH[2]}"
		[[ $path == "$RUNNER_HOME"/repos/* && $path != *..* ]] || die "the checkout of $repo must be under $RUNNER_HOME/repos"
		repos+=("$repo")
		checkouts+=("$path")
	done
	((${#repos[@]})) || die "SUBSTRATE_DELTA_RUNNER_REPOS in $RUNNER_ENV names no repository"

	# Every refusal that can be known up front happens before anything changes.
	is_on SUBSTRATE_DELTA_ROOMS || die "SUBSTRATE_DELTA_ROOMS is not on in $ENV_FILE; see docs/delta-rooms.md"
	for flag in SUBSTRATE_PLANNING_STEERING SUBSTRATE_STEERING_MESSAGING; do
		is_on "$flag" || die "$flag is not on in $ENV_FILE; see docs/live-steering.md"
	done
	is_on SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE ||
		die "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE is not on in $ENV_FILE; steering writes would fail. See docs/live-steering.md"
	if is_on SUBSTRATE_DELTA_WATCH; then
		die "SUBSTRATE_DELTA_WATCH is on in $ENV_FILE; a turn could post a notice the watch delivers as another surface. Turn it off first"
	fi
	[[ -x $PREFIX/bin/delta && -O $PREFIX/bin/delta ]] || die "install Delta root-owned under $PREFIX (bin/delta, bin/delta-app, lib)"
	for repo in "${repos[@]}"; do
		[[ -d $PREFIX/mirrors/$repo.git && -O $PREFIX/mirrors/$repo.git ]] ||
			die "create the root-owned mirror first: git clone --mirror <url> $PREFIX/mirrors/$repo.git"
	done
fi

# A configured repository scope grants a missing surface nothing: delta gets exactly the allowlist.
scopes_json=""
scopes=$(env_get SUBSTRATE_REPO_SCOPES)
if [[ -n $scopes ]]; then
	scopes_json=$(SCOPES="$scopes" python3 -I -c '
import json, os, sys
scopes = json.loads(os.environ["SCOPES"])
if not isinstance(scopes, dict):
    sys.exit(1)
if sys.argv[1:]:
    scopes["delta"] = sys.argv[1:]
else:
    scopes.pop("delta", None)
print(json.dumps(scopes, separators=(",", ":")))
' ${repos[@]+"${repos[@]}"}) || die "SUBSTRATE_REPO_SCOPES must be a JSON object"
fi

if [[ $mode != remove ]]; then
	if ! release_has_delta; then deploy_clone; fi
	release_has_delta || die "the current release still lacks the delta surface"

	if ! id -u "$RUNNER" >/dev/null 2>&1; then
		useradd --system --user-group --home-dir "$RUNNER_HOME" --create-home --shell /usr/sbin/nologin "$RUNNER" || die "cannot create $RUNNER"
	fi
	for group in $(id -nG "$RUNNER"); do
		case "$group" in
		root | sudo | adm | docker | lxd | incus | incus-admin | libvirt | disk | wheel) die "$RUNNER is in group $group; a turn would inherit it" ;;
		esac
	done

	# Nothing of the runner's may run outside its sandbox: stop the units, end
	# any app a sign-in left behind and drop its socket before starting over.
	lock_user_manager
	systemctl stop "$WAKER_UNIT" "$RUNNER_UNIT" 2>/dev/null || true
	pkill -KILL -u "$RUNNER" 2>/dev/null || true
	as_runner rm -rf -- "$RUNNER_HOME/.cache/delta-ipc"
	as_runner mkdir -p -m 700 -- "$RUNNER_HOME/repos"
	# The runner unit hides this directory, so it must exist before that unit starts.
	install -d -m 0700 -o "$RUNNER" -g "$RUNNER" "$WAKER_HOME" || die "cannot create $WAKER_HOME"

	install -d -m 0755 "$PREFIX"
	[[ -e $PREFIX/resolv.conf ]] || printf 'nameserver 1.1.1.1\nnameserver 9.9.9.9\n' >"$PREFIX/resolv.conf"
	chmod 0644 "$PREFIX/resolv.conf"
	: >"$PREFIX/gitconfig"
	for repo in "${repos[@]}"; do
		printf '[safe]\n\tdirectory = %s\n' "$PREFIX/mirrors/$repo.git" >>"$PREFIX/gitconfig"
	done
	chmod 0644 "$PREFIX/gitconfig"
	for index in "${!repos[@]}"; do
		if ! as_runner test -e "${checkouts[$index]}"; then
			as_runner git clone --no-hardlinks --quiet "$PREFIX/mirrors/${repos[$index]}.git" "${checkouts[$index]}" ||
				die "cannot clone ${repos[$index]}"
		fi
	done

	install -m 0644 "$SCRIPT_DIR/$RUNNER_UNIT" "$UNIT_DIR/$RUNNER_UNIT"
	install -m 0644 "$SCRIPT_DIR/$WAKER_UNIT" "$UNIT_DIR/$WAKER_UNIT"
	install -d -m 0755 "$UNIT_DIR/$RUNNER_UNIT.d" "$UNIT_DIR/$WAKER_UNIT.d"
	install -m 0644 "$SCRIPT_DIR/$WAKER_UNIT.d/30-sandbox.conf.example" "$UNIT_DIR/$WAKER_UNIT.d/30-sandbox.conf"
	install -m 0644 "$SCRIPT_DIR/$WAKER_UNIT.d/40-on-failure.conf" "$UNIT_DIR/$WAKER_UNIT.d/40-on-failure.conf"
	# The host's own public and tailnet addresses, which the unit cannot name.
	addresses=$(ip -o addr show scope global | awk '{ sub(/\/.*/, "", $4); printf "%s ", $4 }') || die "cannot list this host's addresses"
	[[ -n $addresses ]] || die "found no address of this host to deny"
	printf '[Service]\nIPAddressDeny=%s\n' "${addresses% }" >"$UNIT_DIR/$RUNNER_UNIT.d/10-host-addresses.conf"
	systemctl daemon-reload || die "systemctl daemon-reload failed"
	systemctl enable --now "$RUNNER_UNIT" || die "cannot start $RUNNER_UNIT"

	# The CLI starts an app of its own when none answers, outside the sandbox, so
	# it is not run before the runner's socket exists.
	deadline=$((SECONDS + HEALTH_DEADLINE))
	until [[ -n $(as_runner ls -A "$RUNNER_HOME/.cache/delta-ipc" 2>/dev/null) ]]; do
		((SECONDS <= deadline)) || die "$RUNNER_UNIT opened no socket; check journalctl -u $RUNNER_UNIT"
		sleep 1
	done
	as_runner "$PREFIX/bin/delta" --json auth status 2>/dev/null | json_field account_id >/dev/null ||
		die "the runner is not signed in. Run: sudo -u $RUNNER env HOME=$RUNNER_HOME $PREFIX/bin/delta auth login --no-browser ; approve the code, then run this again"

	for index in "${!repos[@]}"; do
		repo="${repos[$index]}"
		anchor=$(as_runner "$PREFIX/bin/delta" --json thread create --source substrate-runner --external-id "anchor:$repo" --visibility private |
			json_field thread_id) || die "cannot create the anchor thread of $repo"
		worktree=$(as_runner "$PREFIX/bin/delta" --json worktree create --reuse-checkout "${checkouts[$index]}" | json_field reference worktree_id) ||
			die "cannot create the Delta worktree of $repo"
		as_runner "$PREFIX/bin/delta" --json worktree attach "$worktree" --thread "$anchor" >/dev/null || die "cannot attach the worktree of $repo"
		say "anchor thread of $repo: $anchor"
	done
fi

trap rollback_on_exit EXIT
(umask 077 && cp "$ENV_FILE" "$ENV_FILE.bak-delta") || die "cannot back up $ENV_FILE"
backup="$ENV_FILE.bak-delta"

list_edit SUBSTRATE_DELTA_SURFACES drop delta
list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS drop delta

token=""
if [[ $mode == remove ]]; then
	env_set "$TOKEN_NAME" ""
else
	# A new token every run, so a copy of an earlier one gains nothing.
	token=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
	env_set "$TOKEN_NAME" "$token"
	list_edit SUBSTRATE_DELTA_SURFACES add delta
	list_edit SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS add delta
fi
if [[ -n $scopes_json ]]; then env_set SUBSTRATE_REPO_SCOPES "$scopes_json"; fi

restart_and_check || die "substrate-mcp did not come up with the delta settings"

# The resident's credential changes only once the server accepts the new
# settings, and a failure here still rolls the server back.
if [[ $mode == remove ]]; then
	# The server accepted the revocation, so nothing from here may undo it.
	trap - EXIT
	systemctl disable --now "$WAKER_UNIT" "$RUNNER_UNIT" || die "revoked on the server; stop $WAKER_UNIT and $RUNNER_UNIT by hand"
	rm -f -- "$TOKEN_FILE" || die "revoked on the server, but $TOKEN_FILE could not be deleted"
	# The user and its files stay, so it must still be unable to start anything of its own.
	if id -u "$RUNNER" >/dev/null 2>&1; then
		lock_user_manager
		pkill -KILL -u "$RUNNER" 2>/dev/null || true
	fi
	say "done: the runner units are stopped and delta's token and grants are removed"
else
	(umask 077 && printf '%s\n' "$token" >"$TOKEN_FILE.tmp" && mv -f -- "$TOKEN_FILE.tmp" "$TOKEN_FILE") || die "cannot write $TOKEN_FILE"
	systemctl enable "$WAKER_UNIT" || die "cannot enable $WAKER_UNIT"
	systemctl restart "$WAKER_UNIT" || die "cannot start $WAKER_UNIT; check journalctl -u $WAKER_UNIT"
	trap - EXIT
	say "done: set SUBSTRATE_DELTA_RUNNER=on in $RUNNER_ENV after a probe turn runs here, then: systemctl restart $WAKER_UNIT"
fi
say "previous env file kept at $backup"
