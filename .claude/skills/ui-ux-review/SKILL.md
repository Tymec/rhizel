---
name: ui-ux-review
description: Run an iterative UI/UX review, redesign, and visual QA loop (up to 3 passes) against the repository's design specifications across desktop, phone, and theme variants.
argument-hint: "[scope or focus area] [--sync-main]"
disable-model-invocation: true
---

# Iterative UI/UX Review

Audit, align, and polish web UI screens against the project's design specifications in a disciplined, bounded loop (maximum 3 passes). Arguments: `$ARGUMENTS`

- A scope or focus area (e.g., `new screens`, `settings`, `phone nav`) narrows Pass 1 before broadening to the full app in subsequent passes.
- `--sync-main` pulls/merges the latest default branch into the current feature branch before reviewing newly introduced or updated screens.

**Guardrails:**
- Never merge to the default branch, push to a remote, or deploy unless the user explicitly asks.
- Preserve all existing functionality, data bindings, routes, and business logic — visual and UX improvements must not introduce behavioral regressions.
- Follow the repository's own commit, lint, typecheck, and test conventions before every commit.

---

## 0. Context & Baseline

1. **Read the project's UI design specifications** — always start with `docs/spec/08-ui-style-guide.md` (the canonical agent styling & pre-review checklist) and `docs/design/2026-11-21-app-ui-design.md`, plus any feature design docs or handoff notes specified by the user.
2. **Inspect the branch state:**
   - Run `git status`, `git log --oneline -n 15`, and `git diff --stat <base>..HEAD` to understand what was already changed and what remains.
3. **Sync with base branch (if requested or `--sync-main`):**
   - Merge the latest base branch cleanly into the feature branch.
   - Resolve every merge conflict carefully without dropping feature logic or approved UI conventions.
   - Run the project's lint, typecheck, and test suite immediately after resolving conflicts to confirm a green baseline.
   - List all new or significantly updated screens and components brought in by the merge.

---

## Iterative Execution Loop (Max 3 Passes)

Repeat the following 3-stage pass at most **3 times**, stopping early as soon as the exit criteria are met.

### Stage 1: Assess & Execute

- Verify what previous passes or contributors already completed.
- Identify remaining specification gaps, newly merged screens that diverge from the design system, and requested UX improvements.
- Implement changes cleanly:
  - Reuse shared design tokens, component primitives, layout grids, and dialog/sheet contracts instead of one-off styles.
  - Keep dark mode, light mode, and any supported color schemes tokenized (no hardcoded colors that break contrast in alternate themes).
  - Keep action labels concise and unambiguous when the surrounding header or dialog title already names the object.
  - Update the design specification doc if an approved convention is added or clarified.

### Stage 2: Critical Review (Hostile QA & UX Auditor)

Switch hats and audit both your own changes and any prior changes on the branch with zero leniency:

1. **Automated checks:** Run the project's full lint, typecheck, and test suites (every workspace package).
2. **Visual & DOM audit:** Render the running web app (backed by realistic mock or fixture data covering populated, empty, loading, and error states) and capture screenshots across:
   - **Desktop** (e.g., `1440×900`) — core screens, secondary screens, detail pages, and key dialogs/sheets.
   - **Phone** (e.g., `390×844`) — matching coverage of core screens, secondary screens, detail pages, and bottom sheets.
   - **Themes / color schemes** — dark and light modes (and representative screens for every supported palette).
3. **Programmatic checks during capture:**
   - Check every captured route/dialog for horizontal overflow (`documentElement.scrollWidth > window.innerWidth`), clipped interactive controls, and zero console/page errors.
4. **Inspect every screenshot carefully for:**
   - Functional regressions, broken data bindings, or violated design specifications.
   - Unfinished handoff items or inconsistent UI patterns (headers, spacing, cards, dialog footers, button hierarchy).
   - Layout, overflow, wrapping, text truncation, or responsive breakpoint issues on both desktop and phone.
   - Missing or broken edge-case states (loading skeletons, empty states, error banners, disabled states).
   - Accessibility and contrast failures (focus rings, touch target sizes ≥ 44 px, readable contrast in both dark and light themes, proper ARIA roles/labels).
5. **Triage findings strictly:**
   - **Critical:** broken flows, regressions, unreadable contrast, overlapping/clipped controls, console errors, failing checks.
   - **Major:** clear spec violations, inconsistent dialog/nav/layout patterns, awkward responsive wrapping, missing edge states.
   - **Minor:** subtle polish items (only fix if quick and clearly valuable; never trigger another pass for subjective nitpicks).

### Stage 3: Fix & Verify

- Fix **all Critical and Major issues** found in Stage 2 (including any left behind from prior work).
- Re-run lint, typecheck, and full test suites.
- Re-capture and visually inspect affected screenshots to verify fixes resolved the issues without introducing new regressions.
- Update the screenshot gallery (both desktop and phone views, plus theme comparisons) so the user can inspect every screen easily. When addressing user feedback or follow-up fixes, include a dedicated **`Fixed`** tab/section right next to **`All`** listing the specific screens and dialogs updated in that pass.
- **After each green pass:**
  - Commit your changes on the feature branch (staging explicit file paths only).
  - Briefly update any user-specified handoff/status notes with what was completed and what remains, so work can resume cleanly if interrupted.

---

## Exit Criteria

Stop immediately when **all** of the following hold (or after **3 passes**):

- Base branch (if synced) is merged cleanly with zero conflict regressions.
- All scoped tasks and newly merged screen redesigns are complete.
- Lint, typecheck, and full test suites pass across all packages.
- **0 Critical** and **0 Major** visual, layout, accessibility, or functional issues remain.

Do **not** invent subjective nitpicks just to keep looping.

---

## Final Summary Format

When exiting the loop, report concisely:

1. **Completed work:** key redesigns, UX fixes, and spec updates landed on the branch.
2. **Pass-by-pass audit log:** what Critical/Major issues were caught and fixed in each pass.
3. **Verification:** lint, typecheck, test counts, DOM overflow / console error counts.
4. **Screenshot gallery:** clickable links to the updated gallery (desktop, phone, and theme captures).
5. **Remaining items / next step:** anything awaiting user decision (e.g., push, PR update, merge, or deploy).
