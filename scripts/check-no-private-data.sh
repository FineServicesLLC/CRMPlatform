#!/usr/bin/env bash
# Fails if a tracked file looks like customer data or a credential file.
# The repository is public: only code, tests and the public reference
# specification belong in it.
set -euo pipefail

blocked='(^|/)(data|exports|imports)/|\.(csv|xlsx|xls|dump|bundle|pem|p12|key)$|(^|/)\.env'
found=$(git ls-files | grep -E "$blocked" || true)

if [ -n "$found" ]; then
  echo "These files must not be committed (customer data or credentials):"
  echo "$found"
  exit 1
fi
echo "No customer data or credential files are tracked."
