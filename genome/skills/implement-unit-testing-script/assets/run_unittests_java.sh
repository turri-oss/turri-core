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

# Check if subfolder name is provided
if [ -z "$1" ]; then
  echo "Error: No subfolder name provided."
  echo "Usage: $0 <subfolder_name>"
  exit 1
fi

cd "$1" || exit 2

# Static checks: the code compiled with every javac lint warning an error - the flags pinned here, not in the pom.
# A formatter runs only when the implementation reqs name one (mvn spotless:check, say). Every check runs, and the
# tests run whatever they said.
STATIC_CHECKS_FAILED=80
echo "Running the static checks in $(pwd)..."
echo "+ mvn -Dmaven.compiler.showWarnings=true -Dmaven.compiler.failOnWarning=true -Dmaven.compiler.compilerArgument=-Xlint:all test-compile"
mvn -Dmaven.compiler.showWarnings=true -Dmaven.compiler.failOnWarning=true \
  -Dmaven.compiler.compilerArgument=-Xlint:all test-compile
CHECKS=$?
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - the findings are above"

# Execute all Java unittests in the subfolder
echo "Running Java unittests in $(pwd)..."
echo "+ mvn test"
mvn test
TESTS=$?

# The tests' own exit code when they failed; 80 when only the static checks did; 0 when both pass.
if [ "$TESTS" -ne 0 ]; then
  STATUS=$TESTS
elif [ "$CHECKS" -ne 0 ]; then
  STATUS=$STATIC_CHECKS_FAILED
else
  STATUS=0
fi
echo "static checks: exit $CHECKS; unit tests: exit $TESTS; exit $STATUS (build $(pwd))"
exit "$STATUS"
