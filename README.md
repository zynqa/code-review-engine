# Zynqa Code Review Engine

Reusable GitHub Actions review engine for Zynqa Magento and Laravel repositories.

The engine combines deterministic validation, PR-scoped static analysis, optional AI review, and automatic merge handling in a single reusable workflow and a single billed job.

## Workflow Overview

```
PR Opened/Updated
  → Plan whether this head SHA already passed
  → PR validation (optional)
  → Magento module registration validation (optional)
  → Static analysis on changed files only (optional)
  → Claude AI review (optional)
  → PHPUnit tests (optional)
  → Auto-approval + merge gate (optional, based only on enabled checks)
```

All of those checks run in a single `Code Review` job so a typical pull request bills one rounded GitHub Actions minute instead of one minute per short check. The reusable workflow cancels an in-progress run for the same pull request when a newer event arrives.

## What the Engine Does

### PR conventions

Optional validation for:
- PR title format: `KEY-123: Summary`
- branch name includes the Jira ticket
- PR description contains the Jira link
- commit subjects start with the Jira ticket

The job posts a sticky PR comment with pass/fail status.

### Magento module registration

Optional validation for newly introduced Magento modules.

- Local modules added under `app/code/<Vendor>/<Module>/` must be enabled in `app/etc/config.php`
- Composer-added Magento modules are inspected from `composer.lock`
- Composer modules are accepted when package metadata shows registration evidence

This check is usually enabled for Magento application repos and disabled for standalone module repos.

### Static analysis

Runs only against files changed in the PR, not the whole repository. Findings on unchanged lines, and PHPStan findings in untouched files that a project config still scans, are ignored. A PHPCS, PHPStan, or PHPMD run that exits non-zero with no parsed findings still fails the check, because that usually means the tool crashed. The sticky summary names each crashed tool, its exit code, and a sanitized stderr excerpt, and it does not claim that no issues were found. Changed paths are written as NUL-separated lists and passed as separate arguments, so spaces and shell metacharacters in filenames cannot change the command.

Standalone Magento module repositories (`composer.json` type `magento2-module`, or type `metapackage` on the Magento stack, and no `app/etc/config.php`) always run PHPCS and PHPMD on changed files. Composer dependency bootstrap and PHPStan run on those repositories only when the module opts in: a root `phpstan.neon`, `phpstan.neon.dist`, or `phpstan.dist.neon` is present, or the caller sets `enable-standalone-phpstan: true`. Without that opt-in, the workflow skips `composer install` and PHPStan so an incomplete `composer.json` (often only `magento/framework`) cannot produce a cascade of unknown-class errors. Magento application repositories and Laravel repositories keep the existing full dependency bootstrap and PHPStan behavior.

When a standalone module opts in, `COMPOSER_AUTH` is configured, and `composer.json` is present, the workflow bootstraps project dependencies (`composer install` when `composer.lock` exists, otherwise `composer update` with the same flags used for libraries). Before that bootstrap, standalone Magento modules register the Composer repositories from `standalone-composer-repositories` with `composer config --global`, so `magento/framework` and `ogl/*` resolve without rewriting the repository `composer.json`. If that bootstrap creates `vendor/autoload.php`, PHPStan runs, including `bitexpert/phpstan-magento` when `vendor/magento/framework` is installed. If the module did not opt in, `COMPOSER_AUTH` is empty, or the standalone bootstrap fails, PHPStan is skipped cleanly, PHPCS and PHPMD still run, and the summary comment explains why PHPStan was skipped.

If the project dependency install fails, the static-analysis summary posts the real Composer error after redacting credentials, tokens, and embedded URL passwords. The `allow-plugins` hint appears only when the captured error actually mentions plugin blocking. Authentication failures include a hint to configure `COMPOSER_AUTH`.

Composer downloads are cached with `actions/cache` using the OS, PHP version, stack, and a hash of `composer.lock` plus `composer.json`. Including `composer.json` gives standalone Magento modules and libraries without a lockfile a stable cache key. A missing lockfile still restores the nearest download cache for that OS and PHP version. Global analysis tools (`phpcs`, `phpstan`, `phpmd`, and the Magento extras) are cached from Composer's global home, excluding `config.json` and `auth.json`. A Magento cache hit is reused only when `phpstan-magento` and the Magento2 PHPCS standard are present. When `composer.lock` exists, the project `vendor/` directory is cached by lockfile hash in both static analysis and tests. Static analysis skips `composer install` on an exact hit because that job already runs `--no-plugins --no-scripts`. The tests job still runs `composer install` after a restore so Composer scripts and plugins execute.

When `composer.lock` is added or modified and the file is present, the job runs `composer audit --locked --abandoned=report --format=json` on the pull request lockfile. If `composer.lock` also exists on the pull request base commit (`github.event.pull_request.base.sha`, the same base identifier used elsewhere in this workflow), the job extracts that lockfile and `composer.json` into a temporary directory and audits them with `--working-dir`. Composer requires `composer.json` next to `composer.lock` for `--locked`; a stub file is written only when the base commit has a lockfile and no `composer.json`. Advisories are matched by package name and `advisoryId`, falling back to `cve`, `link`, or `title` when `advisoryId` is missing. Advisories already present on the base branch are listed in the summary as a pre-existing count and do not fail the check or produce blocking annotations. Advisories that are new in the pull request, including every advisory when `composer.lock` is newly added, are reported on `composer.lock` and fail the check. Abandoned packages are listed in the summary and do not fail the check. If Composer does not return JSON for the pull request audit, including when the advisory service is unreachable, the summary says the audit did not run and the check does not fail for that reason. If the base lockfile exists but the base-branch audit cannot be computed, the summary says the baseline was unavailable and pull request advisories are reported as non-blocking so a transient advisory-service error cannot turn pre-existing findings into failures.

Laravel analysis includes Larastan only when `vendor/laravel/framework` is installed, the project does not already depend on `larastan/larastan` or `nunomaduro/larastan`, PHPStan is 2.x, and Laravel is 11.44.2+, 12.4.1+, or 13.x. If those constraints do not match, or the Larastan install fails, the job continues with plain PHPStan and the project's own config.

Tools, installed by the workflow when the project does not already vendor them:

| Tool | Constraint | Notes |
|---|---|---|
| PHP_CodeSniffer | `^3.13.6` | 4.x cannot load Magento Coding Standard 42 |
| Magento Coding Standard | `^42` | Magento stack only. Includes PSR-12 rules used by Magento |
| PHPStan | `^2.4` | Level 6 for Magento. Laravel uses the project's own config and may run `vendor/bin/phpstan`. Magento analysis that loads the global `bitexpert/phpstan-magento` extension runs the global PHPStan 2 binary, even when the project vendors PHPStan 1.x, and still loads `vendor/autoload.php`. On standalone Magento module repositories, PHPStan runs only after the module opts in (`phpstan.neon`, `phpstan.neon.dist`, `phpstan.dist.neon`, or `enable-standalone-phpstan: true`) and a successful `COMPOSER_AUTH` dependency bootstrap |
| bitexpert/phpstan-magento | `^0.45` | Included only when `vendor/magento/framework` is installed. Loaded by the global PHPStan install that matches this extension |
| PHPMD | `^3.0` | Curated rules in `config/phpmd.xml`. A vendored PHPMD 2 binary still runs, via `config/phpmd2.xml`. Runs on Magento application and standalone module repositories |
| Laravel Pint | `^1.30` | Laravel stack fallback when the project has no Pint. PHP 8.2 resolves the newest 8.2-compatible release; PHP 8.3+ gets the current 1.x |

The default analysis PHP stays `8.2` so existing callers are unchanged. Magento 2.4.8 can pass `8.3` or `8.4`. Magento 2.4.9 needs `8.3` or newer. Node.js for the reviewer is 26.

Outputs:
- GitHub file and line annotations
- inline PR review comments on offending lines
- sticky PR summary comment with counts by tool

Custom PHPCS rules in the engine currently include:
- required `declare(strict_types=1);` on PHP files, skipping `registration.php`, generated `app/etc/config.php` and `app/etc/env.php`, and Blade templates
- stateless Magento helpers, including constructor-promoted properties, but not method parameters, property-hook parameters, or files under `Test` / `Tests`
- forbidden runtime/debug functions such as `eval`, `die`, `var_dump`, `print_r`, `error_log`, including fully qualified calls
- direct `ObjectManager` usage, including `ObjectManager::getInstance()` after a `use` import. Tests are excluded
- deprecated `Setup/InstallSchema.php`, `InstallData.php`, `UpgradeSchema.php`, and `UpgradeData.php`
- admin controllers under `Controller/Adminhtml`: extend the backend action or a subclass, and declare `ADMIN_RESOURCE` when extending `Magento\Backend\App\Action` directly. Child controllers may inherit the constant. Tests are excluded
- inline `<script>`, `<style>`, style attributes, and DOM event handlers in `.phtml`. `text/x-magento-init` and `text/x-magento-template` are allowed. Email templates may use inline styles

On the Magento stack, superglobals are left to Magento Coding Standard, which already reports them. The Laravel standard keeps the engine's superglobal sniff and adds `dd()`, `dump()`, and `ray()`. Docblock-format and 120-character line-length rules from the Magento standard are not failed, because they duplicate native types and dominate changed-line reports. PHPMD no longer runs its naming, controversial, or static-access rules, or unused formal parameters.

### Claude AI review

Optional AI review that uses:
- GitHub PR context
- Jira context
- Confluence context
- Slack context

If AI review is enabled without `ANTHROPIC_API_KEY`, the job fails explicitly.

### Tests

Optional PHPUnit job for repos that have a working test suite. Composer downloads and, when `composer.lock` is present, the project `vendor/` directory are cached the same way as static analysis, with a separate cache key so a full `composer install` is never mixed with the `--no-plugins --no-scripts` analysis bootstrap. The tests job always runs `composer install` after restoring `vendor/`, so `post-install-cmd` and Composer plugins still run.

### Auto-merge gate

The final gate only evaluates checks that are enabled for the consumer repository. It runs in the same `Code Review` job after the enabled checks.

When `ready_for_review` or `reopened` arrives and the latest completed Code Review workflow run for the same head SHA concluded successfully, the engine skips static analysis, tests, AI review, module registration, and content policy, then still runs the auto-merge gate so a draft can be approved and merged. If that SHA has not passed yet, or the latest completed run failed, was cancelled, timed out, or otherwise did not succeed, the full checks run. An older success does not override a newer failure or cancel. An `edited` event that only changes the title or body re-runs PR convention checks when they are enabled and skips heavy analysis after a successful SHA review. An `edited` event that changes the base branch re-runs the full review, because the pull request diff changed.

Behavior:
- reloads the pull request from the GitHub API immediately before approving and immediately before merging, and decides from that live response. The workflow event payload stays frozen at the moment the run started
- skips the job successfully, without merging and without deleting the head branch, when the live pull request is not open, is a draft, has a head SHA other than the one this run reviewed, or carries a blocking label. A branch update performed by this gate is still merged; a later push is not
- skips the whole job when the triggering event already marks the pull request as a draft, so a draft never receives an approval from the gate. Callers that open drafts should include `ready_for_review` in `pull_request.types` so the gate runs once the pull request is marked ready
- optionally posts an approval review from the merge GitHub App (`zynqa-reviewer[bot]`) or `github-actions[bot]`, and skips a second approval when that bot already approved the current head commit
- selects an allowed repository merge method automatically
- updates the PR branch if needed, except for PRs into a base listed in `skip-update-branch-bases` (environment branches such as `staging`, whose unreleased work must not reach feature branches)
- prefers direct merge first
- falls back to GitHub native auto-merge when direct merge is blocked by repository rules

Blocking labels default to `do not merge`, `do-not-merge`, and `wip`, matched case-insensitively and only as the full label name. Set `blocking-labels` to a comma-separated list to replace that set. A blank value keeps the defaults.

## Adding to a New Project

1. Copy [project-template/code-review.yml](project-template/code-review.yml) into the consumer repo as `.github/workflows/code-review.yml`
2. Update the project-specific inputs
3. Keep `secrets: inherit`

Example:

```yaml
name: Code Review

on:
  pull_request:
    types: [opened, edited, synchronize, reopened, ready_for_review]

concurrency:
  group: review-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

jobs:
  review:
    uses: zynqa/code-review-engine/.github/workflows/review.yml@main
    with:
      magento-version: "2.4.5-p5"
      strict-mode: false
      jira-project-key: "PROJ"

      enable-pr-validation: false
      enable-auto-approval: false
      enable-module-registration: true
      enable-static-analysis: true
      enable-ai-review: false
      enable-tests: false
    secrets: inherit
```

## Workflow Inputs

| Input | Default | Purpose |
|---|---|---|
| `stack` | `magento` | `magento` or `laravel`. Selects the PHPCS standard, formatter, and AI persona |
| `php-version` | `8.2` | PHP version for static analysis and tests |
| `magento-version` | `2.4.7` | Passed to the reviewer so AI guidance matches the target Magento version. Ignored when `stack` is not `magento` |
| `standalone-composer-repositories` | `https://repo.magento.com/,https://repo.zynqa.com/` | Comma-separated Composer repository URLs registered with `composer config --global` before standalone Magento module dependency bootstrap. Empty entries are skipped. A blank value skips extra repository configuration |
| `enable-standalone-phpstan` | `false` | Run Composer bootstrap and PHPStan on standalone Magento module repositories even when the repo has no `phpstan.neon`, `phpstan.neon.dist`, or `phpstan.dist.neon`. A standalone module that already ships one of those config files opts in without this input. Magento application and Laravel repositories ignore this input |
| `strict-mode` | `false` | Enables stricter AI review behavior |
| `jira-project-key` | `''` | Used for Jira ticket extraction and PR convention checks |
| `allowed-jira-project-keys` | `''` | Comma-separated extra Jira project keys accepted by PR validation |
| `enable-pr-validation` | `false` | Enforces PR title, branch, description, and commit conventions |
| `forbidden-content-patterns` | `''` | Newline-separated content policy patterns, `Label::regex` or a bare regex |
| `content-policy-allowed-terms` | `''` | Terms ignored by the content policy check |
| `enable-auto-approval` | `false` | Allows the merge GitHub App or `github-actions[bot]` to approve the PR before merge |
| `blocking-labels` | `do not merge,do-not-merge,wip` | Case-insensitive labels that stop auto-merge. Replaces the default list. A blank value keeps the defaults |
| `enable-module-registration` | `true` | Validates Magento module registration consistency |
| `enable-static-analysis` | `true` | Runs PHPCS, PHPStan, PHPMD, and Composer audit on the relevant changed files |
| `enable-ai-review` | `true` | Runs Claude AI review |
| `enable-tests` | `false` | Runs the test command |
| `test-command` | `vendor/bin/phpunit --testsuite unit` | Command run by the tests job. Laravel repos typically pass a Pest command |
| `skip-update-branch-bases` | `''` | Base branches whose PRs are merged without first merging the base into the head branch |
| `ai-provider` | `anthropic` | AI backend for the review job |

## Secrets

All secrets are optional at the workflow level, but some features depend on them.

| Secret | Required For | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | AI review | Required if `enable-ai-review: true` |
| `JIRA_TOKEN` | Jira context lookup | Optional unless AI/Jira context is needed |
| `JIRA_BASE_URL` | Jira link validation and context | Example: `https://zynqa.atlassian.net` |
| `CONFLUENCE_TOKEN` | Confluence context lookup | Optional |
| `CONFLUENCE_BASE_URL` | Confluence context lookup | Example: `https://zynqa.atlassian.net/wiki` |
| `SLACK_TOKEN` | Slack context lookup | Optional |
| `COMPOSER_AUTH` | Private Composer packages for static analysis and tests | Optional. Declare it once as a GitHub Organization Actions secret on `zynqa`. Consumer repositories that call this workflow with `secrets: inherit` receive it automatically, so no Composer credentials need to be stored in any repository. The workflow exports the secret only when it is non-empty, and never prints it. Standalone Magento modules use it to bootstrap dependencies and run PHPStan after they opt in with a PHPStan config file or `enable-standalone-phpstan: true`. |

## Recommended Profiles

### Magento application repository

Typical settings:

```yaml
with:
  magento-version: "2.4.5-p5"
  jira-project-key: "DPT"
  enable-pr-validation: true
  enable-auto-approval: true
  enable-module-registration: true
  enable-static-analysis: true
  enable-ai-review: false
  enable-tests: false
```

### Laravel repository

Typical settings:

```yaml
with:
  stack: "laravel"
  php-version: "8.3"
  jira-project-key: "PROJ"
  enable-pr-validation: true
  enable-auto-approval: true
  enable-module-registration: false
  enable-static-analysis: true
  enable-ai-review: false
  enable-tests: false
  test-command: "vendor/bin/pest"
```

### Standalone Magento module repository

These repositories are detected when `composer.json` exists, `app/etc/config.php` is absent, and the package type is `magento2-module`, or `metapackage` on the Magento stack. They always run PHPCS and PHPMD. Composer bootstrap and PHPStan stay off unless the repository opts in by shipping `phpstan.neon`, `phpstan.neon.dist`, or `phpstan.dist.neon`, or by setting `enable-standalone-phpstan: true`. After that opt-in, `COMPOSER_AUTH` must be set so the workflow can register `standalone-composer-repositories` globally and bootstrap project dependencies. PHPStan runs when that bootstrap succeeds; otherwise PHPStan is skipped and the summary says why. A Magento `metapackage` that still contains `app/etc/config.php` is treated as an application repository.

Typical settings:

```yaml
with:
  magento-version: "2.4.5-p5"
  jira-project-key: "ESHOP3"
  enable-pr-validation: false
  enable-auto-approval: true
  enable-module-registration: false
  enable-static-analysis: true
  enable-ai-review: false
  enable-tests: false
  # PHPStan stays off unless the module has phpstan.neon (or a .dist variant).
  # Set true only when composer.json declares the full Magento dependency graph.
  enable-standalone-phpstan: false
```

## Repository Structure

```
code-review-engine/
├── .github/workflows/review.yml
├── actions/claude-reviewer/
│   ├── action.yml
│   └── src/
│       ├── index.js
│       ├── github.js
│       ├── jira.js
│       ├── confluence.js
│       ├── slack.js
│       ├── claude.js
│       ├── config.js
│       ├── pr-validation-check.js
│       ├── module-registration-check.js
│       ├── static-analysis-report.js
│       ├── review-run-plan.js
│       └── auto-merge-gate.js
├── phpcs/Zynqa/
├── prompts/
├── config/
└── project-template/code-review.yml
```

## Operational Notes

- Consumer repositories using `@main` pick up engine changes automatically, including the auto-merge state recheck. `blocking-labels` is optional; omitting it keeps the default label list. Each job checks out the review engine at the workflow commit that was called, so a repository that pins a tag or commit SHA runs the matching scripts, sniffs, and config.
- Repositories that open draft pull requests should add `ready_for_review` to the caller workflow's `pull_request` types. The gate does not merge a draft, and without that event it waits for a later `synchronize` or `edited` run. This is already how drafts behaved, because GitHub rejects merging them; the gate now skips those runs instead of failing. When the head SHA already passed, `ready_for_review` skips the heavy checks and still runs the auto-merge gate.
- Caller workflows should set `concurrency` with `cancel-in-progress: true`, keyed by workflow name and pull request number, as in [project-template/code-review.yml](project-template/code-review.yml). Keep that group distinct from the reusable workflow group `review-engine-<pr-or-ref>`.
- Template changes still need to be copied into consumer repositories when new inputs are introduced. After this consolidation, the called job check name is `review / Code Review` when the caller job id is `review`. Update required status checks that still name `review / PR Conventions`, `review / Magento Module Registration`, `review / Content Policy`, `review / Static Analysis`, `review / AI Reviewer`, `review / PHPUnit Tests`, or `review / Auto-merge Gate`.
- `enable-auto-approval` requires repository settings that allow GitHub Actions to approve pull requests.
- Auto-merge behavior also depends on the target repository's branch protection and ruleset configuration.
- Static analysis comments are PR-scoped and refreshed on each run.

## Local Development

Run commands from the repository root unless noted otherwise.

- `cd actions/claude-reviewer && npm ci`
- `cd actions/claude-reviewer && npm test`
- `cd actions/claude-reviewer && npm start`
- `node actions/claude-reviewer/src/index.js`
- `PHPCS_BIN=phpcs php phpcs/tests/run-sniff-tests.php` (PHP 8.4 so property-hook fixtures run)
- `RUN_TOOL_SMOKE=1 bash phpcs/tests/run-sniff-tests.sh` when PHPStan and PHPMD are on `PATH`
- `git diff -- .github/workflows/review.yml actions/claude-reviewer/src`
