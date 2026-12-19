const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function reviewWorkflow() {
  return fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/review.yml'),
    'utf8'
  );
}

function jobBlock(workflow, jobId) {
  const start = workflow.indexOf(`\n  ${jobId}:\n`);
  assert.notEqual(start, -1, `missing job ${jobId}`);
  const rest = workflow.slice(start + 1);
  const next = rest.search(/\n  [a-z0-9-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next);
}

function stepBlock(job, stepName) {
  const start = job.indexOf(`- name: ${stepName}`);
  assert.notEqual(start, -1, `missing step ${stepName}`);
  const next = job.indexOf('\n      - name: ', start + 1);
  return next === -1 ? job.slice(start) : job.slice(start, next);
}

test('Composer download cache keys include composer.json in static-analysis and tests', () => {
  const workflow = reviewWorkflow();
  const staticAnalysis = jobBlock(workflow, 'static-analysis');
  const tests = jobBlock(workflow, 'tests');
  const staticCache = stepBlock(staticAnalysis, 'Cache Composer downloads');
  const testsCache = stepBlock(tests, 'Cache Composer downloads');

  assert.match(staticCache, /hashFiles\('composer\.lock', 'composer\.json'\)/);
  assert.doesNotMatch(staticCache, /hashFiles\('composer\.lock'\)\s*$/m);
  assert.match(
    testsCache,
    /key: composer-tests-\$\{\{ runner\.os \}\}-php\$\{\{ inputs\.php-version \}\}-\$\{\{ inputs\.stack \}\}-\$\{\{ hashFiles\('composer\.lock', 'composer\.json'\) \}\}/
  );
  assert.match(testsCache, /restore-keys:/);
  assert.match(testsCache, /composer-tests-\$\{\{ runner\.os \}\}-php\$\{\{ inputs\.php-version \}\}-\$\{\{ inputs\.stack \}\}-/);
});

test('tests job caches Composer downloads and project vendor', () => {
  const tests = jobBlock(reviewWorkflow(), 'tests');
  const cacheDir = stepBlock(tests, 'Get Composer cache directory');
  const downloads = stepBlock(tests, 'Cache Composer downloads');
  const vendor = stepBlock(tests, 'Cache project vendor (tests)');
  const install = stepBlock(tests, 'Install dependencies');

  assert.match(cacheDir, /composer config --global cache-dir/);
  assert.match(downloads, /uses: actions\/cache@v6/);
  assert.match(downloads, /path: \$\{\{ steps\.composer-cache-dir\.outputs\.dir \}\}/);
  assert.match(vendor, /uses: actions\/cache@v6/);
  assert.match(vendor, /if: hashFiles\('composer\.lock'\) != ''/);
  assert.match(vendor, /path: vendor/);
  assert.match(
    vendor,
    /key: composer-vendor-tests-v1-\$\{\{ runner\.os \}\}-php\$\{\{ inputs\.php-version \}\}-\$\{\{ inputs\.stack \}\}-\$\{\{ hashFiles\('composer\.lock'\) \}\}/
  );
  assert.doesNotMatch(vendor, /restore-keys:/);
  assert.match(install, /composer install --no-interaction --prefer-dist --no-progress/);
  assert.doesNotMatch(install, /skipping composer install/);
  assert.doesNotMatch(install, /CACHE_VENDOR_TESTS_HIT/);
});

test('static-analysis caches global tools without auth.json or config.json', () => {
  const staticAnalysis = jobBlock(reviewWorkflow(), 'static-analysis');
  const cacheDir = stepBlock(staticAnalysis, 'Get Composer cache directory');
  const toolsCache = stepBlock(staticAnalysis, 'Cache global analysis tools');
  const installTools = stepBlock(staticAnalysis, 'Install analysis tools');

  assert.match(cacheDir, /global_home=\$\(composer global config home\)/);
  assert.match(toolsCache, /uses: actions\/cache@v6/);
  assert.match(toolsCache, /\$\{\{ steps\.composer-cache-dir\.outputs\.global_home \}\}\/vendor/);
  assert.match(toolsCache, /\$\{\{ steps\.composer-cache-dir\.outputs\.global_home \}\}\/composer\.json/);
  assert.match(toolsCache, /\$\{\{ steps\.composer-cache-dir\.outputs\.global_home \}\}\/composer\.lock/);
  assert.doesNotMatch(toolsCache, /auth\.json/);
  assert.doesNotMatch(toolsCache, /config\.json/);
  assert.doesNotMatch(toolsCache, /restore-keys:/);
  assert.match(
    toolsCache,
    /key: composer-tools-v1-\$\{\{ runner\.os \}\}-php\$\{\{ inputs\.php-version \}\}-\$\{\{ inputs\.stack \}\}-\$\{\{ hashFiles\('\.code-review-engine\/\.github\/workflows\/review\.yml'\) \}\}/
  );
  assert.match(installTools, /GLOBAL_TOOLS_CACHE_HIT: \$\{\{ steps\.cache-global-tools\.outputs\.cache-hit \}\}/);
  assert.match(installTools, /\$\{global_bin\}\/phpcs/);
  assert.match(installTools, /\$\{global_bin\}\/phpstan/);
  assert.match(installTools, /\$\{global_bin\}\/phpmd/);
  assert.match(installTools, /Cached global analysis tools reused/);
  assert.match(installTools, /composer global require "\$\{packages\[@\]\}"/);
  assert.match(installTools, /inputs\.stack \}\}" = "magento"/);
  assert.match(installTools, /bitexpert\/phpstan-magento\/extension\.neon/);
  assert.match(installTools, /"\$\{global_bin\}\/phpcs" -i/);
  assert.match(installTools, /grep -q 'Magento2'/);
});

test('vendor caches use distinct sa and tests prefixes and no restore-keys', () => {
  const workflow = reviewWorkflow();
  const staticVendor = stepBlock(jobBlock(workflow, 'static-analysis'), 'Cache project vendor (static analysis)');
  const testsVendor = stepBlock(jobBlock(workflow, 'tests'), 'Cache project vendor (tests)');

  assert.match(
    staticVendor,
    /if: steps\.changed-files\.outputs\.php_count != '0' && steps\.changed-files\.outputs\.is_standalone_module_repo != 'true' && hashFiles\('composer\.lock'\) != ''/
  );
  assert.match(staticVendor, /path: vendor/);
  assert.match(
    staticVendor,
    /key: composer-vendor-sa-v1-\$\{\{ runner\.os \}\}-php\$\{\{ inputs\.php-version \}\}-\$\{\{ inputs\.stack \}\}-\$\{\{ hashFiles\('composer\.lock'\) \}\}/
  );
  assert.doesNotMatch(staticVendor, /restore-keys:/);
  assert.match(
    testsVendor,
    /key: composer-vendor-tests-v1-\$\{\{ runner\.os \}\}-php\$\{\{ inputs\.php-version \}\}-\$\{\{ inputs\.stack \}\}-\$\{\{ hashFiles\('composer\.lock'\) \}\}/
  );
  assert.doesNotMatch(testsVendor, /restore-keys:/);
  assert.notEqual(
    staticVendor.match(/composer-vendor-sa-v1/)?.[0],
    testsVendor.match(/composer-vendor-tests-v1/)?.[0]
  );
});

test('install-deps emits autoload_present=true on vendor cache hit', () => {
  const install = stepBlock(
    jobBlock(reviewWorkflow(), 'static-analysis'),
    'Install project dependencies for static analysis'
  );

  assert.match(install, /CACHE_VENDOR_SA_HIT: \$\{\{ steps\.cache-vendor-sa\.outputs\.cache-hit \}\}/);
  assert.match(install, /CACHE_VENDOR_SA_HIT:-\}" = "true" \] && \[ -f vendor\/autoload\.php \]/);
  const cacheHitBranch = install.slice(
    install.indexOf('CACHE_VENDOR_SA_HIT'),
    install.indexOf('configure_standalone_composer_repositories()')
  );
  assert.match(cacheHitBranch, /autoload_present=true/);
  assert.match(cacheHitBranch, /exit 0/);
  assert.match(cacheHitBranch, /skipping composer install/);
});
