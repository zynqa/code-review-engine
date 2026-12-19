const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  redactComposerSecrets,
  extractComposerError,
  composerErrorMentionsAllowPlugins,
  composerErrorLooksLikeAuthFailure,
  composerErrorLooksLikeVersionConflict,
  readComposerInstallLog,
  buildSummary,
} = require('./static-analysis-report');

function reviewWorkflow() {
  return fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/review.yml'),
    'utf8'
  );
}

function stepBlock(workflow, stepName) {
  const start = workflow.indexOf(`- name: ${stepName}`);
  assert.notEqual(start, -1, `missing step ${stepName}`);
  const next = workflow.indexOf('\n      - name: ', start + 1);
  return next === -1 ? workflow.slice(start) : workflow.slice(start, next);
}

const AUTH_FAILURE_LOG = `
In GitDownloader.php line 412:

  Failed to clone https://github.com/ebizmarts/brippo-payments.git via https, ssh protocols, aborting.

  - https://github.com/ebizmarts/brippo-payments.git
    fatal: Authentication failed for 'https://github.com/ebizmarts/brippo-payments.git/'
    HTTP Basic: Access denied
`;

const VERSION_CONFLICT_LOG = `
Loading composer repositories with package information
Updating dependencies
Your requirements could not be resolved to an installable set of packages.

  Problem 1
    - Root composer.json requires vendor/pkg ^2.0, found vendor/pkg[1.4.0] but it does not match the constraint.
`;

const ALLOW_PLUGINS_LOG = `
vendor/plugin-pkg contains a Composer plugin which is blocked by your allow-plugins config. You may add it to the list if you consider it safe.
You can run "composer config allow-plugins.vendor/plugin-pkg true" to enable it.
`;

const GENERIC_LOG = `
The following exception is caused by a process timeout while reading packages.json
`;

test('extracts an HTTP Basic auth failure from the Composer log', () => {
  const excerpt = extractComposerError(AUTH_FAILURE_LOG);
  assert.match(excerpt, /Failed to clone https:\/\/github.com\/ebizmarts\/brippo-payments\.git/);
  assert.match(excerpt, /HTTP Basic: Access denied/);
  assert.equal(composerErrorLooksLikeAuthFailure(AUTH_FAILURE_LOG), true);
  assert.equal(composerErrorMentionsAllowPlugins(AUTH_FAILURE_LOG), false);
});

test('extracts a version conflict from the Composer log', () => {
  const excerpt = extractComposerError(VERSION_CONFLICT_LOG);
  assert.match(excerpt, /Your requirements could not be resolved/);
  assert.match(excerpt, /does not match the constraint/);
  assert.equal(composerErrorLooksLikeVersionConflict(VERSION_CONFLICT_LOG), true);
  assert.equal(composerErrorLooksLikeAuthFailure(VERSION_CONFLICT_LOG), false);
});

test('extracts an allow-plugins error from the Composer log', () => {
  const excerpt = extractComposerError(ALLOW_PLUGINS_LOG);
  assert.match(excerpt, /allow-plugins/);
  assert.equal(composerErrorMentionsAllowPlugins(ALLOW_PLUGINS_LOG), true);
});

test('extracts a generic Composer error when no known class matches', () => {
  const excerpt = extractComposerError(GENERIC_LOG);
  assert.match(excerpt, /process timeout while reading packages\.json/);
  assert.equal(composerErrorLooksLikeAuthFailure(GENERIC_LOG), false);
  assert.equal(composerErrorMentionsAllowPlugins(GENERIC_LOG), false);
});

test('missing Composer log is reported without inventing an allow-plugins cause', () => {
  const missing = path.join(os.tmpdir(), `missing-composer-install-${Date.now()}.log`);
  assert.equal(readComposerInstallLog(missing), '');
  assert.equal(extractComposerError(''), '');

  const summary = buildSummary([], 'failure', {}, { composerInstallLog: '' });
  assert.match(summary, /Composer install log was missing or empty/);
  assert.doesNotMatch(summary, /allow-plugins/);
});

test('redacts URL credentials, Bearer tokens, and GitHub PATs from error excerpts', () => {
  const raw = [
    'Failed to download https://deploy-user:s3cret-pass@repo.example.test/dist/pkg.zip',
    'Authorization: Bearer abc.def.ghi',
    'Authorization: Basic dXNlcjpwYXNz',
    'token github_pat_11AAAAAAA0abcdefghijklmnopqrstuvwxyz123456',
    'token ghp_abcdefghijklmnopqrstuvwxyz1234567890ABCD',
    'COMPOSER_AUTH={"github-oauth":{"github.com":"ghp_leakedtokenvalue1234567890"}}',
  ].join('\n');

  const sanitized = redactComposerSecrets(raw);
  assert.doesNotMatch(sanitized, /s3cret-pass/);
  assert.doesNotMatch(sanitized, /deploy-user:s3cret-pass/);
  assert.doesNotMatch(sanitized, /abc\.def\.ghi/);
  assert.doesNotMatch(sanitized, /dXNlcjpwYXNz/);
  assert.doesNotMatch(sanitized, /github_pat_11AAAAAAA0abcdefghijklmnopqrstuvwxyz123456/);
  assert.doesNotMatch(sanitized, /ghp_abcdefghijklmnopqrstuvwxyz1234567890ABCD/);
  assert.doesNotMatch(sanitized, /ghp_leakedtokenvalue1234567890/);
  assert.match(sanitized, /https:\/\/\[redacted\]@repo\.example\.test/);
  assert.match(sanitized, /Bearer \[redacted\]/);

  const excerpt = extractComposerError(raw);
  assert.doesNotMatch(excerpt, /s3cret-pass/);
  assert.doesNotMatch(excerpt, /ghp_abcdefghijklmnopqrstuvwxyz1234567890ABCD/);
});

test('auth failure summary includes the real error and COMPOSER_AUTH hint', () => {
  const summary = buildSummary([], 'failure', {}, { composerInstallLog: AUTH_FAILURE_LOG });
  assert.match(summary, /HTTP Basic: Access denied/);
  assert.match(summary, /COMPOSER_AUTH/);
  assert.match(summary, /Organization Actions secret/);
  assert.doesNotMatch(summary, /allow-plugins/);
});

test('allow-plugins summary includes the plugin hint only for that error', () => {
  const summary = buildSummary([], 'failure', {}, { composerInstallLog: ALLOW_PLUGINS_LOG });
  assert.match(summary, /allow-plugins/);
  assert.match(summary, /plugin blocking/);
});

test('version conflict summary names the constraint error', () => {
  const summary = buildSummary([], 'failure', {}, { composerInstallLog: VERSION_CONFLICT_LOG });
  assert.match(summary, /does not match the constraint/);
  assert.match(summary, /version or constraint conflict/);
  assert.doesNotMatch(summary, /allow-plugins/);
});

test('review.yml declares optional COMPOSER_AUTH and passes it without leaking', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');
  const testsInstall = stepBlock(workflow, 'Install dependencies');
  const report = stepBlock(workflow, 'Publish static-analysis findings');

  assert.match(workflow, /COMPOSER_AUTH:\n\s+required: false/);
  assert.match(install, /COMPOSER_AUTH: \$\{\{ secrets\.COMPOSER_AUTH \}\}/);
  assert.match(install, /unset COMPOSER_AUTH/);
  assert.match(install, /composer-install\.log/);
  assert.match(testsInstall, /COMPOSER_AUTH: \$\{\{ secrets\.COMPOSER_AUTH \}\}/);
  assert.match(testsInstall, /unset COMPOSER_AUTH/);
  assert.match(report, /COMPOSER_INSTALL_LOG:/);
  assert.match(report, /COMPOSER_AUTH_CONFIGURED:/);
  assert.doesNotMatch(workflow, /echo .*COMPOSER_AUTH/);
  assert.doesNotMatch(workflow, /printenv COMPOSER_AUTH/);
  assert.doesNotMatch(report, /secrets\.COMPOSER_AUTH \}\}/);
});
