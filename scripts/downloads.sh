#!/usr/bin/env bash
# How many times each release's APK has been downloaded from GitHub.
# Needs the GitHub CLI (gh), signed in. Usage: scripts/downloads.sh
#
# These are downloads, not installs: someone who updates is counted again on the new
# release, and our own release checks count too. The highest single release is the best
# guess at how many people have the app.
set -euo pipefail

repo="basit-devBE/finance-tracker"

gh api "repos/$repo/releases" --paginate --jq '
  .[] | [.tag_name, (.published_at // "" | .[0:10]), ([.assets[] | select(.name | endswith(".apk")) | .download_count] | add // 0)] | @tsv
' | awk -F'\t' '
  BEGIN { printf "%-10s %-12s %9s\n", "Release", "Published", "Downloads" }
  { printf "%-10s %-12s %9d\n", $1, $2, $3; total += $3; if ($3 > top) top = $3 }
  END { printf "\nAll releases: %d   Highest single release: %d\n", total, top }
'
