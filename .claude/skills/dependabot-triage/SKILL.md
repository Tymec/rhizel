---
name: dependabot-triage
description: Investigate every open Dependabot PR (CI failures, breaking changes, real usage in this repo) and check the Dependabot config, then recommend merge / fix / close for each. Read-only; acts only when asked.
argument-hint: "[PR numbers...] [verify]"
disable-model-invocation: true
---

# Dependabot triage

Investigate open Dependabot PRs and report a verdict for each. Arguments: `$ARGUMENTS`
- PR numbers → only those PRs; none → every open PR authored by Dependabot.
- `verify` → also run the checks locally on each npm PR (step 4).

**Read-only.** Never merge, close, comment on, rebase (`@dependabot rebase`) or push to a PR, and never edit
files, unless the user asks after seeing the report.

## 1. Collect

```sh
gh pr list --author app/dependabot --state open \
  --json number,title,headRefName,headRefOid,createdAt,mergeable,statusCheckRollup,files,body
```

For each PR, record: ecosystem (from the branch name, e.g. `dependabot/npm_and_yarn/...`,
`dependabot/docker_compose/...`, `dependabot/github_actions/...`), every package with its from → to
version, whether each update is **semver-major**, and the check results.

Read the manifest diff without the lockfile noise:
`gh pr diff <n> | awk '/^diff --git/{skip=/pnpm-lock\.yaml/} !skip'`.

## 2. Find the cause of every failing check

A red check is the most important signal, so don't stop at "CI failed".

```sh
gh run list --branch <headRefName> --limit 1 --json databaseId,headSha
gh run view <id> --log-failed
```

Find the **first** real error: `TypeError`, `SyntaxError`, `does not provide an export`, `ERR_`, a type
error, or a failing assertion with its stack. Tie it to the bumped package and to the exact line in our
code (`file:line`). If many tests fail, they usually share one root cause, so find it.

Also say when a passing check doesn't prove much. For example, if our tests mock a service
(Apprise, push, MQTT), a new version of that service's image was never actually tested.

## 3. Assess each update

Run these checks for every semver-major update, and for any minor update CI didn't catch:

- **Release notes / changelog:** read them from the PR body, or with
  `gh release view <tag> -R <owner/repo>`. List the breaking changes.
- **How we use it:** `grep -rn "<package>" server/src web/src packages/*/src`, plus config files.
  Match each breaking change against our real usage. Say whether it affects us, and point to `file:line`.
- **npm package shape changes** (ESM-only, export map, default export removed, `engines`, bundled
  types): download the new tarball and look at it, without running anything:
  `cd <scratchpad>/<pkg> && npm pack <pkg>@<ver> && tar xzf *.tgz`, then read `package/package.json`
  (`type`, `exports`, `main`, `types`, `engines`) and the entry file's exports.
  Check whether the matching `@types/*` package still fits.
- **Runtime alignment:**
  - `@types/node` must stay on the Node major we run. That major is set in `package.json` `engines`,
    `mise.toml`, and the Dockerfile's build and runtime images. A newer `@types/node` major is a
    no-merge: it lets code use APIs that don't exist at runtime.
  - A new `engines.node` requirement in a dependency must fit our Node major.
- **Framework majors** (React, react-router, Fastify, Drizzle, Vite, Vitest, TypeScript, Biome):
  even when CI is green, recommend a separate, deliberate upgrade branch. Don't merge them as part of
  a grouped bump.
- **Docker / compose images:** check the image's changelog for changed endpoints, auth defaults, env
  vars, ports, volumes or the user it runs as. Compare them with how `deploy/docker-compose.yml` and
  the server use it. A `db` or `mosquitto` bump fails `server/test/image-tags.test.ts` until
  `server/test/image.ts` and the root `package.json` script (`dev:db` or `dev:mqtt`) use the same tag:
  that's the expected fix, part of the same PR.
- **GitHub Actions:** look for changed inputs/outputs or a changed runner/Node requirement in our
  workflows.

## 4. Optional local verification (`verify`)

For npm PRs, use a throwaway worktree so the user's checkout is untouched:

```sh
git fetch origin <headRefName>
git worktree add <scratchpad>/pr-<n> FETCH_HEAD
cd <scratchpad>/pr-<n> && mise exec -- pnpm install --frozen-lockfile \
  && mise exec -- pnpm lint && mise exec -- pnpm -r typecheck && mise exec -- pnpm -r test
git worktree remove --force <scratchpad>/pr-<n>
```

If a fix looks small (e.g. one import change), you may try it inside the worktree to confirm the
diagnosis. Report it as a suggested patch; don't commit it.

## 5. Check the Dependabot config

Compare `.github/dependabot.yml` against the repo:

- Every ecosystem we use has an entry with the right `directory`: npm (pnpm workspace root), every
  `Dockerfile`, every compose file, and `.github/workflows`.
- **Can each image actually be updated?** Dependabot doesn't update a `FROM ${ARG}` (image set by a
  build argument), a tag it can't parse (an interpolated `${VAR:-latest}` tag, our own image) or a
  floating tag without a digest whose next tag is an ignored major. Flag every such line; a distro in
  the image name (`-debian12`) needs a manual move.
- **Grouping:** one `"*"` group that mixes major updates with patches lets one breaking major block
  every safe update. Suggest a minor/patch group, with major updates arriving as separate PRs.
- **Ignores** that should exist: `@types/node` semver-major (keep it on our Node major), and the
  framework majors we deliberately hold back.
- Stale config: entries for files or directories that no longer exist.

Give the suggested config as a YAML snippet. Don't edit the file.

## 6. Report

Start with a table, one row per PR:

| PR | Updates | CI | Breaking for us? | Verdict |
| --- | --- | --- | --- | --- |

Verdicts: **Merge**, **Merge after checking X**, **Fix then merge** (give the fix), **Split** (which
packages to keep or drop), **Close** (and what should replace it: an ignore rule or a separate branch).

Then, for each PR, give short evidence: the root cause with `file:line`, the breaking changes that
affect us and the ones that don't, and what CI does and doesn't cover.

Then list the config problems with the suggested YAML.

End with a numbered list of proposed actions, in order. Wait for the user to choose before doing any
of them. After merging anything, follow the project's own deploy rules.
