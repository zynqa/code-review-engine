const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  stripAnsiEscapeCodes,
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

const PACKAGIST_NETWORK_LOG = `
The "https://repo.packagist.org/packages.json" file could not be downloaded: failed to open stream: Connection timed out
https://repo.packagist.org could not be fully loaded, package information was loaded from the local cache and may be out of date
`;

const PACKAGIST_500_LOG = `
The "https://repo.packagist.org/packages.json" file could not be downloaded (HTTP/1.1 500 Internal Server Error)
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

test('Packagist network and 500 download failures are not treated as auth errors', () => {
  assert.equal(composerErrorLooksLikeAuthFailure(PACKAGIST_NETWORK_LOG), false);
  assert.equal(composerErrorLooksLikeAuthFailure(PACKAGIST_500_LOG), false);

  const networkSummary = buildSummary([], 'failure', {}, { composerInstallLog: PACKAGIST_NETWORK_LOG });
  assert.match(networkSummary, /could not be downloaded/);
  assert.doesNotMatch(networkSummary, /COMPOSER_AUTH/);
  assert.doesNotMatch(networkSummary, /authentication failure/);

  const serverSummary = buildSummary([], 'failure', {}, { composerInstallLog: PACKAGIST_500_LOG });
  assert.match(serverSummary, /500 Internal Server Error/);
  assert.doesNotMatch(serverSummary, /COMPOSER_AUTH/);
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
  assert.match(sanitized, /https:\/\/\[REDACTED\]@repo\.example\.test/);
  assert.match(sanitized, /Bearer \[REDACTED\]/);

  const excerpt = extractComposerError(raw);
  assert.doesNotMatch(excerpt, /s3cret-pass/);
  assert.doesNotMatch(excerpt, /ghp_abcdefghijklmnopqrstuvwxyz1234567890ABCD/);
});

test('strips ANSI escape codes from Composer error excerpts', () => {
  const raw = '\u001b[31mFailed to clone https://github.com/example/private.git\u001b[0m\n\u001b[1;33mAuthentication failed\u001b[0m';
  assert.equal(
    stripAnsiEscapeCodes(raw),
    'Failed to clone https://github.com/example/private.git\nAuthentication failed'
  );

  const excerpt = extractComposerError(raw);
  assert.doesNotMatch(excerpt, /\u001b\[/);
  assert.match(excerpt, /Authentication failed/);
});

test('redacts http-basic username and password, token-as-username URLs, and bare Basic tokens', () => {
  const raw = [
    'Failed to download https://x-access-token@github.com/zynqa/private-module.git',
    'Using auth.json credentials:',
    '{',
    '    "http-basic": {',
    '        "repo.magento.com": {',
    '            "username": "magento-public-key",',
    '            "password": "magento-private-key"',
    '        }',
    '    }',
    '}',
    'Basic dXNlcjpwYXNzd29yZA==',
  ].join('\n');

  const sanitized = redactComposerSecrets(raw);
  assert.match(sanitized, /https:\/\/\[REDACTED\]@github\.com\/zynqa\/private-module\.git/);
  assert.doesNotMatch(sanitized, /x-access-token@/);
  assert.doesNotMatch(sanitized, /magento-public-key/);
  assert.doesNotMatch(sanitized, /magento-private-key/);
  assert.match(sanitized, /"username": "\[REDACTED\]"/);
  assert.match(sanitized, /"password": "\[REDACTED\]"/);
  assert.match(sanitized, /Basic \[REDACTED\]/);
  assert.doesNotMatch(sanitized, /dXNlcjpwYXNzd29yZA==/);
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
