<!-- openwiki:v1 {"module":"bazel","sourcesHash":"2c88cf3a86794a63670f9fa2018c88aae61503883412ff23072a151806e992e7","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["bazel/pytest_main.py","bazel/run_bun_suite.sh","bazel/smoke_test.sh"]} -->
# bazel

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the entry points that run Python and Bun package test suites and a workspace smoke check under Bazel's test environment.

## Interface

- `bazel/pytest_main.py` exports `main() -> int`, invoked through the `if __name__ == "__main__":` guard as `sys.exit(main())`. It takes the package path as `sys.argv[1]` and forwards `sys.argv[2:]` verbatim to pytest.
- `bazel/run_bun_suite.sh` is a bash script taking one positional argument, the package directory, stored in `SCOPE`. Its final action is `exec bun test --timeout 30000 "$SCOPE"`, replacing the shell process.
- `bazel/smoke_test.sh` is a bash script taking no arguments and printing a single status line on success.

## Contracts

- `bazel/pytest_main.py` reads `TEST_SRCDIR` and `TEST_WORKSPACE` from the environment to build the runfiles root, calls `os.chdir(os.environ["TEST_TMPDIR"])`, then runs `pytest.main` on the absolute path `<​runfiles>/<​package>/tests` with `-q` and `-p no:cacheprovider` prepended to any extra arguments, returning pytest's return value as the process exit code. Missing environment variables raise `KeyError` and a missing package argument raises `IndexError`; neither is caught.
- `bazel/run_bun_suite.sh` runs under `set -euo pipefail`, so any failing command aborts the script. `${1:?package directory required (e.g. packages/cli)}` aborts if the argument is unset or empty. It requires `TEST_TMPDIR`, `TEST_SRCDIR`, and `TEST_WORKSPACE` to be set. It creates `$TEST_TMPDIR/bun-suite-<​scope>` with `/` replaced by `-`, copies the runfiles tree there with `tar --exclude=node_modules -chf`, initializes a git repository and makes one commit with fixed `user.name`/`user.email` and signing disabled, then runs `bun install --frozen-lockfile` with stdout discarded before the final `exec bun test`.
- `bazel/run_bun_suite.sh` locates `bun` first on `PATH`; if absent, it prepends the first of `$HOME/.bun/bin`, `/usr/local/bin`, or `/data/dev/bun/bin` containing an executable `bun`. If none is found it prints `bun not found` to stderr and exits 1.
- `bazel/smoke_test.sh` runs under `set -euo pipefail` and exits 1 with a stderr message if `TEST_SRCDIR` is unset or empty; otherwise it prints `bazel smoke ok on <​uname -s>/<​uname -m>`.

## Connections

- `bazel/pytest_main.py` depends on the standard library modules `os` and `sys` and on the third-party `pytest` package, plus the Bazel-provided environment variables `TEST_SRCDIR`, `TEST_WORKSPACE`, and `TEST_TMPDIR` and the runfiles layout `<​package>/tests`.
- `bazel/run_bun_suite.sh` depends on `bash`, `tar`, `git`, `bun`, `tr`, and `mkdir`, on the same three Bazel environment variables, on a committed `bun.lock` for the frozen install, and on `bun` being obtainable from the searched paths above.
- `bazel/smoke_test.sh` depends on `bash` and `uname` and on `TEST_SRCDIR` being set by the test runner.

## Review notes

- Check any change to the argument construction in `bazel/pytest_main.py`: the tests directory is passed as an absolute runfiles path, extra CLI arguments are appended after the fixed `-q -p no:cacheprovider` flags, and the working directory change to `TEST_TMPDIR` happens before pytest is invoked.
- Check that environment-variable access in `bazel/pytest_main.py` stays uncaught, so a misconfigured target fails loudly rather than falling back to a default path.
- In `bazel/run_bun_suite.sh`, verify the copy still dereferences symlinks (`-h`) and excludes `node_modules`, the git snapshot commit still precedes `bun install`, and the bun search order and 30000 ms timeout are unchanged, since later steps assume a writable, installed, git-backed tree.
- In `bazel/smoke_test.sh`, verify the `TEST_SRCDIR` guard uses the `:-` form so the check itself does not trip `set -u`.

<!-- openwiki:generated -->

## Files

- `bazel/pytest_main.py`
- `bazel/run_bun_suite.sh`
- `bazel/smoke_test.sh`
