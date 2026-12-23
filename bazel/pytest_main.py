"""Pytest entry point for the Python package suites under Bazel.

Usage: pytest_main.py <package path, e.g. packages/miner>

The suite runs against the runfiles copy of the package: pytest is pointed
at the package's tests/ directory by absolute path so it discovers the
package's own pyproject.toml (testpaths/pythonpath/markers) exactly as the
legacy `python -m pytest packages/<pkg>/tests` invocation does, while the
working directory stays in the writable test temp dir for any scratch files
the suite writes.
"""

import os
import sys

import pytest


def main() -> int:
    package = sys.argv[1]
    runfiles = os.path.join(os.environ["TEST_SRCDIR"], os.environ["TEST_WORKSPACE"])
    os.chdir(os.environ["TEST_TMPDIR"])
    tests_dir = os.path.join(runfiles, package, "tests")
    return pytest.main([tests_dir, "-q", "-p", "no:cacheprovider", *sys.argv[2:]])


if __name__ == "__main__":
    sys.exit(main())
