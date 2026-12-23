#!/usr/bin/env bash

# Java 21 or newer, and Maven: JAVA_HOME's java when it is set, else the one on the PATH - the same on macOS, Linux
# and Windows (Git Bash). Not macOS's /usr/libexec/java_home, which no other OS has.
JAVA="java"
[ -n "${JAVA_HOME:-}" ] && JAVA="$JAVA_HOME/bin/java"
if ! "$JAVA" -version >/dev/null 2>&1; then
  echo "Error: Java is not installed (no $JAVA)."
  exit 69
fi
JAVA_VERSION="$("$JAVA" -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -n 1)"
if [ -z "$JAVA_VERSION" ] || [ "$JAVA_VERSION" -lt 21 ]; then
  echo "Error: Java 21 or newer is needed; $JAVA is Java ${JAVA_VERSION:-of a version it does not say}."
  exit 69
fi
if ! command -v mvn >/dev/null 2>&1; then
  echo "Error: Maven (mvn) is not installed."
  exit 69
fi
"$JAVA" -version
mvn --version

# Check if build folder name is provided
if [ -z "$1" ]; then
  printf "Error: No build folder name provided.\n"
  printf "Usage: $0 <build_folder_name> <conformance_tests_folder>\n"
  exit 1
fi

# Check if conformance tests folder name is provided
if [ -z "$2" ]; then
  printf "Error: No conformance tests folder name provided.\n"
  printf "Usage: $0 <build_folder_name> <conformance_tests_folder>\n"
  exit 1
fi

# Resolve the conformance tests folder to an absolute path so it can be used
# after changing into the working folder ($2 may be relative to the invocation
# directory on older harnesses; turri passes it as an absolute path - on Windows
# C:/Users/..., which a test for a leading / would take for a relative one).
CONFORMANCE_TESTS_FOLDER="$(cd "$2" 2>/dev/null && pwd)" || {
  printf "Error: the conformance tests folder '%s' does not exist.\n" "$2"
  exit 2
}

# Conformance tests live in the conformance tests folder and nowhere else. One in the
# build folder is in the wrong place: nothing would run it as part of the suite. Refuse.
MISPLACED=$( (grep -rlE --exclude=".turri*" --exclude-dir=target --exclude-dir=.m2 \
    "(conformance tests|(conformance|acceptance) scenario [a-z0-9-]+) of [^[:space:]:]+:[a-z0-9-]+" "$1" 2>/dev/null; \
  find "$1" -type f \( -ipath "*conformance*" -o -ipath "*acceptance*" \) -iname "*test*" \
    -not -name ".turri*" -not -path "*/target/*" -not -path "*/.m2/*" 2>/dev/null) | sort -u)
if [ -n "$MISPLACED" ]; then
  printf "Error: conformance tests found in the build folder %s - they belong in the conformance tests folder %s:\n%s\n" "$1" "$2" "$MISPLACED" >&2
  exit 1
fi

cd "$1" || exit 2
echo "Building in $PWD; checking $CONFORMANCE_TESTS_FOLDER"
REPO="$PWD/target/turri-maven"
mvn -Dmaven.repo.local="$REPO" install -DskipTests || exit $?
# The suite pom uses <directory>${turri.output}</directory> to keep its outputs outside the suite.
SUITE=(-f "$CONFORMANCE_TESTS_FOLDER/pom.xml" -Dmaven.repo.local="$REPO" -Dturri.output="$PWD/target/turri-conformance")

# Static checks of the conformance tests - their own Maven project, so only their findings: compiled with every javac
# lint warning an error, the flags pinned here rather than in the tests' pom. A formatter runs only when the test reqs
# name one.
STATIC_CHECKS_FAILED=80
echo "Static checks of the conformance tests in $(pwd)..."
echo "+ mvn -Dmaven.compiler.showWarnings=true -Dmaven.compiler.failOnWarning=true -Dmaven.compiler.compilerArgument=-Xlint:all test-compile"
mvn "${SUITE[@]}" -Dmaven.compiler.showWarnings=true -Dmaven.compiler.failOnWarning=true -Dmaven.compiler.compilerArgument=-Xlint:all test-compile
CHECKS=$?
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - the findings are above"

echo "Running Java conformance tests in $CONFORMANCE_TESTS_FOLDER..."
mvn "${SUITE[@]}" -DfailIfNoTests=true test
exit_code=$?

# The suite's own exit code when it failed; 80 when only the static checks of the tests did; 0 when both pass
if [ $exit_code -ne 0 ]; then
    exit $exit_code
fi
if [ "$CHECKS" -ne 0 ]; then
    echo "The conformance tests pass, and their static checks do not."
    exit $STATIC_CHECKS_FAILED
fi
exit 0
