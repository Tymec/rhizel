---
name: repo-review
description: Use when someone asks for a periodic repo health review, a docs/specs/deploy freshness check, or "what's outdated, redundant or not needed" in this repo. Read-only investigation by parallel reviewers that ends in one cleanup handoff file for another agent.
argument-hint: "[areas: root deploy specs design code] [quick]"
disable-model-invocation: true
---

# Repo review

Periodic read-only audit of the repo and its docs. Output: one cleanup handoff file that another agent works
through. Arguments: `$ARGUMENTS`
- Area names → run only those reviewers (default: all five in [reviewers.md](reviewers.md)).
- `quick` → skip knip, typecheck and lint in the code reviewer, and the link check.

**You are the investigator, not the fixer.** Never edit, move, delete, commit, push or deploy, and never run
docker or SSH. The only files you write are the reviewer reports and the final handoff (see "Where the output
goes").

**Local additions.** If the local instructions (`CLAUDE.local.md` or similar) add review areas or rules, run
the extra areas as extra reviewers with the same contract, and apply the extra rules.

## Where the output goes

- If the local instructions name a private (git-ignored) folder for reviews, write
  `handoff-cleanup-YYYY-MM-DD.md` and `review/YYYY-MM-DD/` there.
- Otherwise write both to the session scratchpad, and give the full paths at the end.
- Never write them into a tracked path. Check with `git status --short` before you finish: it must show
  nothing new.

## 0. Orient (yourself, before dispatching)

Reviewers start cold, so establish the current state and put it in every reviewer prompt:

1. **Target:** the default branch's worktree (`git worktree list`). A detached or stale checkout is not the
   target. Record its SHA, the `origin` SHA, and ahead/behind.
2. **Branches in flight:** for each branch, ahead/behind the default branch, unpushed commits, open PRs
   (`gh pr list --state all --limit 20`), and a dirty worktree (`git -C <worktree> status --short`). A dirty
   tree means someone is working there.
3. **Milestones:** done and next, from `docs/spec/05-roadmap.md` and `CHANGELOG.md`.
4. **Shared files:** the files that in-flight branches change (`git diff --stat <default>...<branch>`). The
   cleanup agent must leave these until right before a merge.
5. **Last review:** if an earlier `handoff-cleanup-*.md` exists in the output folder, read it. The new handoff
   marks each old item fixed, still open or no longer relevant.

## 1. Dispatch reviewers in parallel

One background `general-purpose` agent per area, all in a single message. Build each prompt from the shared
contract, the state block from step 0 and the area brief in [reviewers.md](reviewers.md). Each reviewer writes
`<output folder>/review/YYYY-MM-DD/NN-<area>.md`.

## 2. Verify before you merge

Reviewers overstate. Check every **high** finding yourself (one grep or file read) and a sample of the
mediums. Drop or downgrade what doesn't hold, and mark what does as verified. Merge duplicates: the same stale
roadmap row is often found by the root, specs and design reviewers. Keep the first ID and list the others in
parentheses.

## 3. Write the handoff

Copy any scratch scripts worth rerunning next to the reports in `review/YYYY-MM-DD/`: the scratchpad gets
cleared, and the cleanup agent needs the evidence.

`handoff-cleanup-YYYY-MM-DD.md` is the merged, verified index into those reports. In this order:

1. **Header:** date, reviewed SHAs (default branch, `origin`), branches in flight, areas run, check results,
   counts per severity.
2. **Rules for the cleanup agent:**
   - a Conventional Branch `chore/repo-cleanup-YYYY-MM-DD` in its own worktree, made from the default branch;
   - tracked files and commit messages stay generic (no private hosts, ports, paths or personal data; real-life
     examples made generic);
   - the pre-commit trio before each commit (`mise exec -- pnpm lint`, `mise exec -- pnpm -r typecheck`,
     `mise exec -- pnpm -r test`), explicit paths staged, one batch per commit;
   - no push, merge or deploy without the owner;
   - the shared files from step 0, listed: edited only right before merge, after a rebase. Mark those batches
     ⏳;
   - IDs, section numbers and paths that code or tests cite are not renamed.
3. **Decisions for the owner:** numbered questions where the fix is a judgment call (delete or keep a spec,
   freeze or keep a design doc living). Each with a recommended answer.
4. **Since last review:** each earlier item fixed / still open / dropped. Omit on the first run.
5. **Findings by area:** one table per area, high first, with columns
   `ID | sev | file:line | problem → action`. IDs are the area letter plus a number (`D3`), so the cleanup
   agent and the owner can refer to them. Point to the report for the evidence.
6. **Checked and fine:** one line per item.
7. **Suggested order of work:** batches that can each be one commit, ⏳ on the ones that touch shared files.

Then tell the owner: the path, the counts per severity, the top 5 and the open decisions.

## Common mistakes

| Mistake | Fix |
|---|---|
| Reviewing a stale or detached checkout | Always the default branch's worktree; state its SHA in every prompt |
| Reusing last run's SHAs or branches | Recompute step 0 every run |
| Pasting reviewer claims unverified | Step 2: every high is verified |
| Copying secrets or private hosts into a report | Key names only |
| Fixing things "while you're there" | Read-only; everything goes in the handoff |
| Running the full test suite in a reviewer | It needs Docker (testcontainers); lint and typecheck only |
| A reviewer runs a local or personal script, or a copy of it, to "test" it | Forbidden by the contract; read the logic |
| One finding listed three times | Keep the first ID, list the others in parentheses |
