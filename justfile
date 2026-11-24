# `just --list --unsorted`
[group('default')]
default:
    @just --list --unsorted

ci := env("CI", "")

# Every recipe runs the lockfile's vite-plus, not whichever global `vp` the caller's PATH has: a stale global CLI chunks the client build differently and moves the bundle byte ceilings
export PATH := justfile_directory() / "node_modules/.bin" + ":" + env("PATH")

port := "7526"
preview_port := "7527"

# Install dependencies
[group('setup')]
install:
    pnpm install
    just ensure-sqlite-native

# Verify better-sqlite3 native modules match the active Node runtime
[group('setup')]
ensure-sqlite-native:
    #!/usr/bin/env bash
    set -euo pipefail
    shopt -s nullglob
    for package_json in node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3/package.json; do
        package_dir="$PWD/$(dirname "$package_json")"
        if node -e 'const Database = require(process.argv[1]); new Database(":memory:").close();' "$package_dir" >/dev/null 2>&1; then
            continue
        fi
        rm -rf "$package_dir/build"
        pnpm --dir "$package_dir" run build-release
        node -e 'const Database = require(process.argv[1]); new Database(":memory:").close();' "$package_dir"
    done

# Link the ccb-context-mirror CLI mod into ~/.claude/skills, where every Claude Code session auto-loads it; it mirrors each turn's context breakdown for the session rail's Context card
[group('setup')]
install-context-mirror:
    mkdir -p ~/.claude/skills
    ln -sfn "{{ justfile_directory() }}/mods/ccb-context-mirror" ~/.claude/skills/ccb-context-mirror

# Check the ccb-context-mirror mod's manifest and hooks module the way Claude Code loads them
[group('setup')]
validate-context-mirror:
    claude plugin validate mods/ccb-context-mirror

# Run dev server with Vite
dev *args: install
    PORT={{ port }} scripts/server.sh dev vp dev {{ args }}

# Build and (re)start the production server in the background. Idempotent: stops any existing server first, so double-starting never leaves an orphan. No launchd service manages this — `just stop` is the only reaper.
start: install build
    PORT={{ port }} scripts/server.sh start

# Stop the production server
stop:
    PORT={{ port }} scripts/server.sh stop

# Restart the production server without rebuilding
restart:
    PORT={{ port }} scripts/server.sh restart

# Show production server status
status:
    PORT={{ port }} scripts/server.sh status

# PORT=7527 vp run start
start-preview *args: install build
    PORT={{ preview_port }} vp run start {{ args }}

# Run linter
lint: install
    vp lint {{ if ci != "" { "--format github" } else { "--fix" } }}

# Run formatter
format: install
    pre-commit run just-fmt --all-files
    oxfmt-next-line {{ if ci != "" { "--check" } else { "" } }}

# Run checks (lint; formatting is `just format`, `typecheck` runs tsc)
check *args: install
    scripts/clean-env.sh vp run --cache check {{ if ci != "" { "" } else { "--fix" } }} {{ args }}

[private]
_test *args:
    vp run --cache test:run {{ args }}
    just test-real-shell

# Run tests
test *args: install
    just _test {{ args }}

# Run the shell pty tests with vitest directly: under `vp run`, vite-plus's file tracer swaps /bin/sh and /bin/bash for its own Oils osh, so the login-shell test would not exercise the real shell. Its own reporter keeps the suite's timings.json
test-real-shell: install
    node node_modules/vitest/dist/cli.js run --reporter=minimal tests/shell-pty.test.ts

# Run the perf suite with the large fixture tier and print a table of the measured counts
[group('perf')]
perf *args: install
    PERF_LARGE=1 vp exec vitest run tests/perf {{ args }}
    just perf-table

# Print a table of the perf counts the last test run measured against their ceilings
[group('perf')]
perf-table: install
    vp exec tsx scripts/perf-ceilings.ts --table

# Ratchet the cold-load JS bytes of `/` and `/session/$id` from the client build manifest. Run after `just build`; `just verify` runs it
[group('perf')]
perf-bundle: install
    vp exec tsx scripts/perf-bundle.ts

# Check the client build keeps Node built-ins out of every chunk and Shiki grammars and markdown-it out of the entry's static graph. Run after `just build`; `just verify` runs it
client-boundaries: install
    vp exec tsx scripts/client-boundaries.ts

# Print n and p50/p75/p95 per field metric from the browser's journey samples, split into server/network/client time per build, origin and form factor
[group('perf')]
perf-report *args: install
    vp exec tsx scripts/perf-report.ts {{ args }}

# Count style recalcs, layouts, requests and layout shift for J1–J6 in headless Chromium on a fixture server (:7538). Diagnostic only; `--ratchet` gates the stable ones
[group('perf')]
perf-lab *args: install
    vp exec tsx scripts/perf-lab.ts {{ args }}

# Ratchet the browser-lab metrics proven stable against tests/perf/ceilings.json. Local only: too slow and load-sensitive for `just verify`
[group('perf')]
perf-lab-ratchet *args: install
    vp exec tsx scripts/perf-lab.ts --ratchet {{ args }}

# Run the browser lab 10 times on a fresh fixture server and write per-metric stability to .llm/perf/browser-lab-stability.md
[group('perf')]
perf-lab-stability *args: install
    vp exec tsx scripts/perf-lab-stability.ts {{ args }}

# Time the server lab journeys across the fixture sizes and write Spearman ρ of each lab count against wall time to .llm/perf/correlation.md
[group('perf')]
perf-correlate *args: install
    vp exec tsx scripts/perf-correlate.ts {{ args }}

# Rewrite tests/perf/ceilings.json to lowered and new measured counts. Manual only: never run from CI, a bot or a schedule
[group('perf')]
perf-ceilings: install
    vp exec tsx scripts/perf-ceilings.ts

# Type-check the project
typecheck: install
    vp run typecheck

# Build the project. Holds a per-worktree lock, so `just start` and a `git test run` building at once take turns instead of corrupting .output
build: install
    CCB_BUILD_SHA="$(git rev-parse --short HEAD)" scripts/with-lock.sh "$(git rev-parse --absolute-git-dir)/ccb-build.lock" scripts/clean-env.sh vp run --cache build:app

# Run Storybook dev server
storybook *args: install
    vp run storybook {{ args }}

# Regenerate documentation screenshots
[group('docs')]
screenshots *args: install
    vp exec playwright install --with-deps chromium
    vp exec tsx scripts/screenshots.ts {{ args }}

# Spend a few haiku tokens checking the background title/verdict calls run isolated from your Claude Code config (no tools, hooks, CLAUDE.md or MCP). Not part of precommit
background-claude-check: install
    vp exec tsx scripts/background-claude-check.ts

# Check the ⌘K palette footer stays one line with upstream's hints at 390, 700 and 1200px against a running dev server. Not part of precommit
[group('docs')]
palette-footer-layout *args: install
    vp exec tsx scripts/palette-footer-layout.ts {{ args }}

# Check transcript prose scales with a 20px root font size (25px line height at Medium) against a running dev server. Not part of precommit
[group('docs')]
transcript-prose-root-size *args: install
    vp exec tsx scripts/transcript-prose-root-size.ts {{ args }}

# Build static Storybook site
build-storybook: install
    vp run build-storybook

# Fail on dead code and duplicate exports. Check only: `fallow fix` would silence duplicates with blanket ignoreExports rules
fallow-check: install
    vp run fallow:ci

# Run pre-commit hooks on all files (same as CI's pre-commit job)
pre-commit: install
    pre-commit run --all-files

# Run all pre-commit checks
[arg("quick", long, value="true", help="Skip tests")]
verify quick="": (check "--quiet") format _verify-read-only (_verify-test quick)
    @echo "All pre-commit checks passed!"

# Read-only gates, once the fixers have rewritten the tree. Pre-commit's own fixers can run here too: they fail the run whenever they rewrite a file
[parallel]
[private]
_verify-read-only: _build-bundle fallow-check _verify-pre-commit

# `format` already formatted, and `fallow-check` already runs in parallel
[private]
_verify-pre-commit: install
    SKIP=oxfmt,fallow pre-commit run --all-files

[private]
_build-bundle: build perf-bundle client-boundaries

# Last, because the tests read the build's .output
[private]
_verify-test quick:
    {{ if quick != "true" { "just _test" } else { "true" } }}

# `verify`, teeing its output to .git/verify-logs and ending a failure with what failed. `git test run` runs this
[arg("quick", long, value="true", help="Skip tests")]
precommit quick="":
    node scripts/verify-log.mjs just verify {{ if quick == "true" { "--quick" } else { "" } }}
