# Agent working rules

This repo's workspace is shared across concurrent agent runs. The checked-out
branch at the start of your session belongs to whichever issue last used the
workspace — it is very unlikely to be yours.

## Branch per issue (mandatory)

Every issue gets its own branch cut from `origin/main` before the first commit.

Before your first commit:

```
git fetch origin
git checkout -b <type>/<issue-id>-<slug> origin/main
```

Before every commit, verify the branch matches the issue you are actually
working:

```
git branch --show-current
```

If it does not match, stop and cut the correct branch first. Never commit
"just this once" onto a branch left over from a previous run to save time.

**Why this is mandatory, not a suggestion:** PR #77 (`feat/pit-366-bingo-layout-fixes`)
accumulated six commits from five unrelated issues — spanning the Bingo
layout fix, two CPFA content fixes, a holding-page feature, the image
build, and the install/release workflows — because each run committed onto
whatever branch the shared sandbox happened to have checked out. The PR grew
to 27 files / +1401/-17, went `CONFLICTING`, and became unreviewable and
unmergeable as a unit. A separate, confirmed deliverable (PIT-368's venue
address) landed on that branch and was missing from the PR that actually
shipped the CPFA site (PIT-370). See PIT-371 for the full incident.

A PR whose commit subjects reference more than one issue key is a sign this
rule was broken, not a style nit — treat it as a correctness bug in the PR,
not a cleanup task for review time.
