#!/usr/bin/env bash
# Rebuilds mathieu/integration on the latest official Orca release and launches the perso Windows build.
# Fork-only (Bubu31/orca). Usage and exit codes: scripts/perso-update.md.
set -euo pipefail

EXIT_LAUNCHED=0
EXIT_ERROR=1
EXIT_NOTHING=10
EXIT_CONFLICT=20
EXIT_CHECKS=30

usage() {
  cat <<'EOF'
Usage: scripts/perso-update.sh [--force] [--official] [--no-push] [--skip-checks] [--tag vX.Y.Z]

  --force        rebuild even if the last perso build already sits on the latest official release
  --official     final build: drop the perso update channel so the app returns to stablyai/orca updates
  --no-push      rebuild and check locally, push nothing
  --skip-checks  skip typecheck and check:changed
  --tag vX.Y.Z   base on this official tag instead of the latest release

Exit codes: 0 build launched, 10 nothing to do, 20 unresolved conflict, 30 checks failed, 1 other error.
Env: PERSO_WORKTREE (default ~/orca-perso), PERSO_PR_BRANCHES ("branch:pr[:keep] ..."), PERSO_FORK_BRANCHES, PERSO_ADAPTED_PREFIX.
EOF
}

# Run from a copy: the rebuild rewrites this file in the worktree bash is reading from.
if [[ -z "${PERSO_UPDATE_COPY:-}" ]]; then
  copy="$(mktemp -t perso-update.XXXXXX.sh)"
  cp "$0" "$copy"
  PERSO_UPDATE_COPY="$copy" PERSO_UPDATE_SOURCE_REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)" \
    exec bash "$copy" "$@"
fi
trap 'rm -f "$PERSO_UPDATE_COPY"' EXIT

FORK_REPO=Bubu31/orca
UPSTREAM_REPO=stablyai/orca
INTEGRATION_BRANCH=mathieu/integration
WORKTREE="${PERSO_WORKTREE:-$HOME/orca-perso}"
# <branch>:<upstream PR number>[:keep]; a PR merged into the base tag is dropped, a closed one is skipped
# unless marked keep: then its perso/ copy is replayed and kept up to date.
PR_BRANCHES="${PERSO_PR_BRANCHES:-feat/bot-groups-hide:59565:keep feat/bot-dashboard:59758}"
FORK_BRANCHES="${PERSO_FORK_BRANCHES:-fork/bot-chat-close}"
BUILD_BRANCH=fork/perso-build
CHANNEL_BRANCH=fork/perso-update-channel
# Per PR branch, its commits as last built, rebased onto that official tag (generated).
ADAPTED_PREFIX="${PERSO_ADAPTED_PREFIX:-perso/}"

force=0 official=0 push=1 checks=1 base_tag=''
while [[ $# -gt 0 ]]; do
  case "$1" in
    --force) force=1 ;;
    --official) official=1 ;;
    --no-push) push=0 ;;
    --skip-checks) checks=0 ;;
    --tag) base_tag="${2:?--tag needs a value}"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option $1" >&2; usage >&2; exit $EXIT_ERROR ;;
  esac
  shift
done

log() { printf '[perso-update] %s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit $EXIT_ERROR; }

exec 9>"${TMPDIR:-/tmp}/orca-perso-update.lock"
flock -n 9 || die "another perso-update run is in progress"

if [[ ! -e "$WORKTREE/.git" ]]; then
  log "creating worktree $WORKTREE"
  git -C "$PERSO_UPDATE_SOURCE_REPO" worktree add -q --detach "$WORKTREE" >/dev/null
fi
cd "$WORKTREE"
# rerere replays conflict resolutions made once by hand; worktree-scoped so other worktrees are untouched.
git config extensions.worktreeConfig true
git config --worktree rerere.enabled true
git config --worktree rerere.autoUpdate true
git remote get-url upstream >/dev/null 2>&1 || git remote add upstream "https://github.com/$UPSTREAM_REPO.git"
if [[ -d "$(git rev-parse --git-path rebase-merge)" || -d "$(git rev-parse --git-path rebase-apply)" ]]; then
  log "a conflict is still being resolved in $WORKTREE: finish it (git add, git rebase --continue) or git rebase --abort"
  exit $EXIT_CONFLICT
fi
[[ -z "$(git status --porcelain)" ]] || die "$WORKTREE has uncommitted changes"

log "fetching"
git fetch -q --prune origin
git fetch -q upstream main
git fetch -q upstream 'refs/tags/v*:refs/tags/v*'

[[ -n "$base_tag" ]] || base_tag="$(gh release view --repo "$UPSTREAM_REPO" --json tagName -q .tagName)"
[[ "$base_tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "unexpected official tag '$base_tag'"
git rev-parse -q --verify "refs/tags/$base_tag" >/dev/null || die "tag $base_tag not fetched"
base_version="${base_tag#v}"

# Releases and pushed build tags both count, so a failed build never reuses its number.
perso_versions="$(
  {
    gh release list --repo "$FORK_REPO" --limit 200 --json tagName -q '.[].tagName' | sed -n 's/^v//p'
    git ls-remote --tags origin 'perso-v*' | sed -n 's#.*refs/tags/perso-v\([^^]*\)$#\1#p'
  } | grep -E '^[0-9]+\.[0-9]+\.[0-9]+-perso\.[0-9]+$' | sort -uV || true
)"
last_release="$(gh release list --repo "$FORK_REPO" --limit 200 --json tagName -q '.[].tagName' |
  sed -n 's/^v//p' | grep -E -- '-perso\.[0-9]+$' | sort -V | tail -1 || true)"
log "official: $base_tag, last perso release: ${last_release:-none}"
if [[ "${last_release%-perso.*}" == "$base_version" && $force -eq 0 ]]; then
  log "nothing to do: the last perso build is already based on $base_tag (use --force to rebuild)"
  exit $EXIT_NOTHING
fi
last_n="$(grep -F "$base_version-perso." <<<"$perso_versions" | sed 's/.*-perso\.//' | sort -n | tail -1 || true)"
version="$base_version-perso.$((${last_n:-0} + 1))"
log "building $version"

mapfile -t official_tags < <(git tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$')
work_branch=perso/integration-wip
git checkout -q -B "$work_branch" "refs/tags/$base_tag"
included=() adapted_sources=() shipped_branches=()

in_rebase() { [[ -d "$(git rev-parse --git-path rebase-merge)" ]]; }

# Replays only the ref's own commits (not upstream main, not release-tag commits) onto $2 and sets
# replay_tip ('' when it has none). Returns 1 with the rebase stopped on an unresolved conflict.
replay() {
  local ref="$1" onto="$2" own oldest base
  replay_tip=''
  own="$(git rev-list --reverse --topo-order "$ref" --not upstream/main "${official_tags[@]}")"
  [[ -n "$own" ]] || return 0
  oldest="$(head -1 <<<"$own")"
  base="$(git rev-parse "$oldest^")"
  if [[ "$(git rev-list --count "$base..$ref")" != "$(wc -l <<<"$own" | tr -d ' ')" ]]; then
    die "$ref is not a linear branch on upstream main or a release tag"
  fi
  git checkout -q --detach "$ref"
  if ! git rebase -q --onto "$onto" "$base" >/dev/null 2>&1; then
    # Continue while rerere resolved every conflicted file of the stopped commit.
    while in_rebase && [[ -z "$(git diff --name-only --diff-filter=U)" ]]; do
      log "${ref#origin/}: conflict resolved from a recorded resolution (rerere)"
      GIT_EDITOR=true git rebase --continue >/dev/null 2>&1 || true
    done
    in_rebase && return 1
  fi
  replay_tip="$(git rev-parse HEAD)"
}

conflict_exit() {
  log "CONFLICT replaying $1 onto $base_tag (+ branches before it), nothing pushed. Files:"
  git diff --name-only --diff-filter=U | sed 's/^/    /' >&2
  log "resolve in $WORKTREE: edit, git add, git rebase --continue (until done), then rerun;"
  log "rerere records the resolution and replays it on later runs. Or: git rebase --abort."
  exit $EXIT_CONFLICT
}

merge_replay() {
  git checkout -q "$work_branch"
  if [[ -z "$replay_tip" ]]; then
    log "$1: no commits of its own, skipped"
    return 1
  fi
  git merge -q --no-ff -m "Merge $1 ($2) into $INTEGRATION_BRANCH" "$replay_tip"
  included+=("$1 ($2)")
  log "$1: merged"
}

apply_branch() {
  replay "origin/$1" "$(git rev-parse "$work_branch")" || conflict_exit "$1"
  merge_replay "$1" "$2" || true
}

own_subjects() { git log --format=%s "$1" --not upstream/main "${official_tags[@]}" | sort; }

# PR branches follow upstream main and may need code newer than the tag: on a conflict, fall back to
# $ADAPTED_PREFIX<branch>, the same PR as built last time on the previous official tag.
apply_pr_branch() {
  local branch="$1" label="$2" adapted="$ADAPTED_PREFIX$1" onto files missing
  onto="$(git rev-parse "$work_branch")"
  if replay "origin/$branch" "$onto"; then
    merge_replay "$branch" "$label" && adapted_sources+=("$branch=origin/$branch")
    return 0
  fi
  git rev-parse -q --verify "origin/$adapted" >/dev/null || conflict_exit "$branch"
  files="$(git diff --name-only --diff-filter=U | paste -sd ' ')"
  git rebase --abort
  log "$branch conflicts on $base_tag ($files); trying $adapted"
  replay "origin/$adapted" "$onto" || conflict_exit "$adapted (after $branch conflicted on: $files)"
  missing="$(comm -13 <(own_subjects "origin/$adapted") <(own_subjects "origin/$branch"))"
  if [[ -n "$missing" ]]; then
    log "WARNING: commits of $branch not in $adapted, so not in this build:"
    sed 's/^/    /' <<<"$missing" >&2
  fi
  merge_replay "$branch" "$label, as adapted to the previous official release" &&
    adapted_sources+=("$branch=origin/$adapted")
  return 0
}

# A closed PR marked keep: its branch is no longer updated, so build from its perso/ copy.
apply_kept_branch() {
  local branch="$1" label="$2" adapted="$ADAPTED_PREFIX$1"
  if ! git rev-parse -q --verify "origin/$adapted" >/dev/null; then
    log "WARNING: $label is closed and kept but origin/$adapted is missing; trying origin/$branch"
    apply_pr_branch "$branch" "$label"
    return 0
  fi
  replay "origin/$adapted" "$(git rev-parse "$work_branch")" || conflict_exit "$adapted ($label)"
  merge_replay "$branch" "$label, closed, kept from $adapted" && adapted_sources+=("$branch=origin/$adapted")
  return 0
}

# Stores each PR as built, rebased onto the tag alone: the fallback for the next official release.
save_adapted() {
  local entry branch source
  for entry in "${adapted_sources[@]}"; do
    branch="${entry%%=*}" source="${entry#*=}"
    if replay "$source" "refs/tags/$base_tag" && [[ -n "$replay_tip" ]]; then
      if [[ $push -eq 0 ]]; then
        log "--no-push: $ADAPTED_PREFIX$branch would be $(git rev-parse --short "$replay_tip")"
      elif git push -q --force origin "$replay_tip:refs/heads/$ADAPTED_PREFIX$branch"; then
        log "$ADAPTED_PREFIX$branch: updated for $base_tag"
      else
        log "WARNING: could not push $ADAPTED_PREFIX$branch"
      fi
    else
      in_rebase && git rebase --abort
      log "WARNING: $branch does not replay alone on $base_tag; $ADAPTED_PREFIX$branch kept as is"
    fi
  done
  if [[ $push -eq 1 ]]; then
    for branch in "${shipped_branches[@]}"; do
      git rev-parse -q --verify "origin/$ADAPTED_PREFIX$branch" >/dev/null || continue
      git push -q origin --delete "$ADAPTED_PREFIX$branch" && log "$ADAPTED_PREFIX$branch: deleted (PR shipped)"
    done
  fi
  git checkout -q "$work_branch"
}

for entry in $PR_BRANCHES; do
  IFS=: read -r branch pr keep <<<"$entry"
  pr_info="$(gh pr view "$pr" --repo "$UPSTREAM_REPO" --json state,mergeCommit \
    -q '"\(.state) \(.mergeCommit.oid // "")"' 2>/dev/null)" || die "cannot read PR #$pr state"
  read -r state merge_sha <<<"$pr_info"
  case "$state" in
    OPEN) apply_pr_branch "$branch" "PR #$pr" ;;
    MERGED)
      if [[ -n "$merge_sha" ]] && git merge-base --is-ancestor "$merge_sha" "refs/tags/$base_tag" 2>/dev/null; then
        log "$branch: PR #$pr merged and shipped in $base_tag, dropped"
        shipped_branches+=("$branch")
      elif git rev-parse -q --verify "origin/$branch" >/dev/null; then
        apply_pr_branch "$branch" "PR #$pr, merged after $base_tag"
      else
        log "WARNING: PR #$pr merged after $base_tag but origin/$branch is gone; not in this build"
      fi
      ;;
    CLOSED)
      if [[ "$keep" == keep ]]; then
        apply_kept_branch "$branch" "PR #$pr"
      else
        log "WARNING: PR #$pr is closed, skipped"
      fi
      ;;
    *) log "WARNING: PR #$pr is $state, skipped" ;;
  esac
done
for branch in $FORK_BRANCHES; do
  apply_branch "$branch" "fork only"
done
apply_branch "$BUILD_BRANCH" "perso build workflow"
if [[ $official -eq 1 ]]; then
  log "--official: perso update channel left out; this build updates from $UPSTREAM_REPO"
else
  apply_branch "$CHANNEL_BRANCH" "perso update channel"
fi

if [[ ${#included[@]} -eq 0 || "${included[0]}" != *PR* ]]; then
  log "no upstream PR left in this build: consider --official to return to official updates"
fi

if [[ $checks -eq 1 ]]; then
  if [[ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt 22 && -s "$HOME/.nvm/nvm.sh" ]]; then
    set +u; source "$HOME/.nvm/nvm.sh" >/dev/null; nvm use -s 24 >/dev/null; set -u
  fi
  log "checks: pnpm install, typecheck, check:changed --base=$base_tag"
  if ! { pnpm install --frozen-lockfile >/dev/null && pnpm --dir mobile install --frozen-lockfile >/dev/null &&
    pnpm typecheck && pnpm check:changed --base="$base_tag"; }; then
    log "checks failed on $work_branch in $WORKTREE; nothing was pushed"
    exit $EXIT_CHECKS
  fi
fi

notes="Orca $version: official $base_tag"
for item in "${included[@]}"; do notes+=$'\n'"- $item"; done
[[ $official -eq 1 ]] && notes+=$'\n'"Final build: updates come from $UPSTREAM_REPO again."
if [[ $push -eq 0 ]]; then
  log "--no-push: $work_branch ready in $WORKTREE"
  printf '%s\n' "$notes" >&2
  save_adapted
  exit $EXIT_LAUNCHED
fi

git push -q --force-with-lease="$INTEGRATION_BRANCH" origin "HEAD:refs/heads/$INTEGRATION_BRANCH"
# The release tag is pushed here: Actions' token may not create a ref on a commit that changes workflows.
git tag -f "v$version" HEAD
git tag -a -f "perso-v$version" -m "$notes"
git push -q origin "refs/tags/v$version" "refs/tags/perso-v$version"
save_adapted
log "pushed $INTEGRATION_BRANCH and perso-v$version; build: https://github.com/$FORK_REPO/actions/workflows/fork-perso-windows-build.yml"
log "release (when green): https://github.com/$FORK_REPO/releases/tag/v$version"
echo "$version"
exit $EXIT_LAUNCHED
