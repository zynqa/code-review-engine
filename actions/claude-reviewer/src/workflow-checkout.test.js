const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('review workflow checks out the engine at the called workflow commit', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/review.yml'),
    'utf8'
  );

  assert.doesNotMatch(workflow, /ref: main/);
  assert.doesNotMatch(workflow, /repository: zynqa\/code-review-engine/);
  assert.match(workflow, /repository: \$\{\{ job\.workflow_repository \}\}/);
  assert.match(workflow, /ref: \$\{\{ job\.workflow_sha \}\}/);
  assert.doesNotMatch(workflow, /steps\.changed-files\.outputs\.phpcs_paths/);
  assert.doesNotMatch(workflow, /steps\.changed-files\.outputs\.php_paths/);
  assert.match(workflow, /composer_lock_changed/);
  assert.match(workflow, /actions\/cache@v6/);
  assert.match(workflow, /\$\{GITHUB_WORKSPACE\}\/\$\{config\}/);
  assert.match(workflow, /steps\.static-report\.outputs\.phpcs_parsed_findings/);
  assert.match(workflow, /steps\.static-report\.outputs\.phpstan_parsed_findings/);
  assert.match(workflow, /steps\.static-report\.outputs\.phpmd_parsed_findings/);
});

test('claude smoke workflow checks out the engine at the called workflow commit', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/claude-smoke.yml'),
    'utf8'
  );

  assert.match(workflow, /repository: \$\{\{ job\.workflow_repository \}\}/);
  assert.match(workflow, /ref: \$\{\{ job\.workflow_sha \}\}/);
  assert.doesNotMatch(workflow, /claude-reviewer@main/);
});
