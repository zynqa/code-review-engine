const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assembleStaticAnalysisReport,
  toolExitFailsBackstop,
  reportHasContent,
  buildSummary,
  collectToolCrashes,
  parsePhpstan,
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

test('standalone Magento modules collect runtime PHP files for PHPMD', () => {
  const workflow = reviewWorkflow();
  assert.doesNotMatch(
    workflow,
    /const phpFiles = isStandaloneModuleRepo\s*\?\s*\[\]/
  );
  assert.match(workflow, /const phpFiles = phpcsFiles\.filter\(isRuntimeAnalysisTarget\);/);
  assert.match(
    workflow,
    /PHPStan runs only when COMPOSER_AUTH is configured and project dependency bootstrap creates vendor\/autoload\.php/
  );
  assert.match(
    workflow,
    /Skipping PHPStan for this standalone Magento module repository because it has no phpstan\.neon/
  );
  assert.match(workflow, /PHPCS and PHPMD still run/);
  assert.match(workflow, /enable-standalone-phpstan: true/);
  assert.doesNotMatch(workflow, /PHPStan and PHPMD are skipped/);
});

test('standalone Magento modules bootstrap dependencies only when opted in and COMPOSER_AUTH is set', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');
  const phpstan = stepBlock(workflow, 'PHPStan');
  const phpmd = stepBlock(workflow, 'PHP Mess Detector');
  const phpcs = stepBlock(workflow, 'PHP_CodeSniffer');
  const audit = stepBlock(workflow, 'Composer audit');

  assert.match(workflow, /COMPOSER_AUTH_CONFIGURED: \$\{\{ secrets\.COMPOSER_AUTH != '' && 'true' \|\| 'false' \}\}/);
  assert.match(install, /is_standalone_module_repo != 'true'/);
  assert.match(install, /standalone_phpstan_opt_in == 'true'/);
  assert.match(install, /env\.COMPOSER_AUTH_CONFIGURED == 'true'/);
  assert.doesNotMatch(install, /if:.*secrets\./);
  assert.match(install, /hashFiles\('composer\.json'\) != ''/);
  assert.match(install, /continue-on-error: true/);
  assert.match(phpstan, /php_count != '0'/);
  assert.match(phpstan, /standalone_phpstan_opt_in == 'true'/);
  assert.match(phpstan, /autoload_present == 'true'/);
  assert.match(phpstan, /install-deps\.outcome == 'success'/);
  assert.match(phpmd, /php_count != '0'/);
  assert.doesNotMatch(phpmd, /is_standalone_module_repo/);
  assert.doesNotMatch(phpmd, /standalone_phpstan_opt_in/);
  assert.doesNotMatch(phpcs, /standalone_phpstan_opt_in/);
  assert.doesNotMatch(audit, /standalone_phpstan_opt_in/);
});

test('enable-standalone-phpstan is an optional workflow_call input defaulting to false', () => {
  const workflow = reviewWorkflow();
  assert.match(
    workflow,
    /enable-standalone-phpstan:\n\s+description: 'Run Composer bootstrap and PHPStan on standalone Magento module repos even without a repo phpstan\.neon config\.'\n\s+required: false\n\s+default: false\n\s+type: boolean/
  );
});

test('Collect changed files detects phpstan config and standalone PHPStan opt-in', () => {
  const collect = stepBlock(reviewWorkflow(), 'Collect changed files');
  assert.match(collect, /ENABLE_STANDALONE_PHPSTAN: \$\{\{ inputs\.enable-standalone-phpstan \}\}/);
  assert.match(collect, /\['phpstan\.neon', 'phpstan\.neon\.dist', 'phpstan\.dist\.neon'\]/);
  assert.match(collect, /phpstanConfigFiles\.some\(\(name\) => fs\.existsSync\(name\)\)/);
  assert.match(
    collect,
    /const standalonePhpstanOptIn = isStandaloneModuleRepo && \(hasPhpstanConfig \|\| enableStandalonePhpstan\);/
  );
  assert.match(collect, /core\.setOutput\('has_phpstan_config'/);
  assert.match(collect, /core\.setOutput\('standalone_phpstan_opt_in'/);
});

test('standalone Magento module without phpstan.neon and enable-standalone-phpstan false skips install-deps and PHPStan', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');
  const phpstan = stepBlock(workflow, 'PHPStan');
  const phpcs = stepBlock(workflow, 'PHP_CodeSniffer');
  const phpmd = stepBlock(workflow, 'PHP Mess Detector');
  const report = stepBlock(workflow, 'Publish static-analysis findings');
  const fail = stepBlock(workflow, 'Fail on static-analysis findings');

  // Standalone bootstrap requires the opt-in output. Default false plus no config
  // leaves standalone_phpstan_opt_in false, so both steps skip.
  assert.match(
    install,
    /is_standalone_module_repo != 'true' \|\| \(steps\.changed-files\.outputs\.standalone_phpstan_opt_in == 'true' && env\.COMPOSER_AUTH_CONFIGURED == 'true'/
  );
  assert.match(
    phpstan,
    /is_standalone_module_repo == 'true' && steps\.changed-files\.outputs\.standalone_phpstan_opt_in == 'true' && steps\.install-deps\.outcome == 'success'/
  );
  assert.match(phpcs, /steps\.changed-files\.outputs\.phpcs_count != '0'/);
  assert.match(phpmd, /inputs\.stack != 'laravel' && steps\.changed-files\.outputs\.php_count != '0'/);
  assert.match(report, /STANDALONE_PHPSTAN_OPT_IN: \$\{\{ steps\.changed-files\.outputs\.standalone_phpstan_opt_in \}\}/);
  assert.match(report, /DEPS_INSTALL_OUTCOME: \$\{\{ steps\.install-deps\.outcome \}\}/);
  assert.match(
    fail,
    /steps\.install-deps\.outcome \}\}" = "failure" \] && \[ "\$\{\{ steps\.changed-files\.outputs\.is_standalone_module_repo \}\}" != "true"/
  );
});

test('standalone Magento module with phpstan.neon or a dist variant opts into install-deps and PHPStan', () => {
  const collect = stepBlock(reviewWorkflow(), 'Collect changed files');
  const install = stepBlock(reviewWorkflow(), 'Install project dependencies for static analysis');
  const phpstan = stepBlock(reviewWorkflow(), 'PHPStan');

  assert.match(collect, /'phpstan\.neon'/);
  assert.match(collect, /'phpstan\.neon\.dist'/);
  assert.match(collect, /'phpstan\.dist\.neon'/);
  assert.match(collect, /hasPhpstanConfig \|\| enableStandalonePhpstan/);
  assert.match(install, /standalone_phpstan_opt_in == 'true' && env\.COMPOSER_AUTH_CONFIGURED == 'true'/);
  assert.match(phpstan, /standalone_phpstan_opt_in == 'true' && steps\.install-deps\.outcome == 'success'/);
});

test('standalone Magento module with enable-standalone-phpstan true opts into install-deps and PHPStan', () => {
  const collect = stepBlock(reviewWorkflow(), 'Collect changed files');
  const install = stepBlock(reviewWorkflow(), 'Install project dependencies for static analysis');
  const phpstan = stepBlock(reviewWorkflow(), 'PHPStan');

  assert.match(collect, /ENABLE_STANDALONE_PHPSTAN/);
  assert.match(collect, /enableStandalonePhpstan/);
  assert.match(install, /standalone_phpstan_opt_in == 'true'/);
  assert.match(install, /env\.COMPOSER_AUTH_CONFIGURED == 'true'/);
  assert.match(phpstan, /standalone_phpstan_opt_in == 'true'/);
});

test('non-standalone Magento and Laravel apps keep the existing dependency bootstrap and PHPStan conditions', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');
  const phpstan = stepBlock(workflow, 'PHPStan');
  const vendorCache = stepBlock(workflow, 'Cache project vendor (static analysis)');

  assert.match(
    install,
    /steps\.changed-files\.outputs\.php_count != '0' && \(steps\.changed-files\.outputs\.is_standalone_module_repo != 'true' \|\|/
  );
  assert.match(
    phpstan,
    /is_standalone_module_repo != 'true' && steps\.install-deps\.outcome != 'failure'/
  );
  assert.match(
    vendorCache,
    /is_standalone_module_repo != 'true' && hashFiles\('composer\.lock'\) != ''/
  );
  assert.match(vendorCache, /enable-static-analysis == true/);
  assert.doesNotMatch(install, /inputs\.enable-standalone-phpstan/);
  assert.doesNotMatch(phpstan, /inputs\.enable-standalone-phpstan/);
});

test('standalone-composer-repositories defaults to Magento and Zynqa and wires composer config --global', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');

  assert.match(
    workflow,
    /standalone-composer-repositories:[\s\S]*?type: string[\s\S]*?default: 'https:\/\/repo\.magento\.com\/,https:\/\/repo\.zynqa\.com\/'|standalone-composer-repositories:[\s\S]*?default: 'https:\/\/repo\.magento\.com\/,https:\/\/repo\.zynqa\.com\/'[\s\S]*?type: string/
  );
  assert.match(install, /STANDALONE_COMPOSER_REPOSITORIES: \$\{\{ inputs\.standalone-composer-repositories \}\}/);
  assert.match(install, /composer config --global "repositories\.\$\{repo_name\}" composer "\$url"/);
  assert.match(install, /repo_name="magento"/);
  assert.match(install, /repo_name="zynqa"/);
  assert.match(install, /https:\/\/repo\.magento\.com\//);
  assert.match(install, /https:\/\/repo\.zynqa\.com\//);
  assert.match(install, /REVIEW_STACK: \$\{\{ inputs\.stack \}\}/);
  assert.match(install, /IS_STANDALONE_MODULE_REPO: \$\{\{ steps\.changed-files\.outputs\.is_standalone_module_repo \}\}/);
  assert.match(install, /\[ "\$\{REVIEW_STACK:-\}" = "magento" \]/);
  assert.match(install, /\[ "\$\{IS_STANDALONE_MODULE_REPO:-\}" = "true" \]/);
  assert.match(install, /\[ "\$\{COMPOSER_AUTH_CONFIGURED:-\}" = "true" \]/);
  assert.match(install, /if \[ -z "\$\{raw\}" \]; then/);
  assert.match(install, /Skipping unsafe Composer repository URL/);
  assert.match(install, /Skipping invalid Composer repository URL/);
  assert.doesNotMatch(install, /composer config repositories\./);
  assert.doesNotMatch(install, /composer\.json.*"repositories"/);
});

test('Magento metapackage repos are standalone only when app/etc/config.php is absent', () => {
  const workflow = reviewWorkflow();
  const collect = stepBlock(workflow, 'Collect changed files');

  assert.match(collect, /REVIEW_STACK: \$\{\{ inputs\.stack \}\}/);
  assert.match(collect, /fs\.existsSync\('composer\.json'\) && !fs\.existsSync\('app\/etc\/config\.php'\)/);
  assert.match(collect, /composerJson\.type === 'magento2-module'/);
  assert.match(collect, /reviewStack === 'magento' && composerJson\.type === 'metapackage'/);
  assert.match(
    collect,
    /composerJson\.type === 'magento2-module' \|\|\s+\(reviewStack === 'magento' && composerJson\.type === 'metapackage'\)/
  );
});

test('review.yml never references secrets in any if expression', () => {
  const workflow = reviewWorkflow();
  const lines = workflow.split('\n');
  let inIfBlock = false;
  let ifIndent = 0;

  for (const line of lines) {
    const ifMatch = line.match(/^(\s*)if:/);
    if (ifMatch) {
      inIfBlock = /if:\s*[|>]/.test(line);
      ifIndent = ifMatch[1].length;
      assert.doesNotMatch(line, /secrets\./, `secrets context is not allowed in: ${line.trim()}`);
      continue;
    }

    if (!inIfBlock) {
      continue;
    }

    const indent = (line.match(/^(\s*)/) || ['', ''])[1].length;
    if (line.trim() === '' || indent > ifIndent) {
      assert.doesNotMatch(line, /secrets\./, `secrets context is not allowed in: ${line.trim()}`);
      continue;
    }

    inIfBlock = false;
  }
});

test('standalone PHPStan skip summary explains a missing COMPOSER_AUTH secret', () => {
  const summary = buildSummary([], 'skipped', {}, {
    isStandaloneModuleRepo: 'true',
    standalonePhpstanOptIn: 'true',
    composerAuthConfigured: 'false',
    phpstanOutcome: 'skipped',
  });

  assert.match(summary, /PHPStan was skipped/);
  assert.match(summary, /COMPOSER_AUTH/);
  assert.match(summary, /PHPCS and PHPMD still ran/);
  assert.doesNotMatch(summary, /allow-plugins/);
});

test('standalone module without phpstan opt-in skips PHPStan without reporting an install failure', () => {
  const summary = buildSummary([], 'skipped', {}, {
    isStandaloneModuleRepo: 'true',
    standalonePhpstanOptIn: 'false',
    composerAuthConfigured: 'true',
    phpstanOutcome: 'skipped',
  });

  assert.match(summary, /PHPStan was skipped/);
  assert.match(summary, /phpstan\.neon/);
  assert.match(summary, /enable-standalone-phpstan/);
  assert.match(summary, /PHPCS and PHPMD still ran/);
  assert.match(summary, /No static-analysis issues were found/);
  assert.doesNotMatch(summary, /:warning:/);
  assert.doesNotMatch(summary, /dependency bootstrap failed/);
  assert.doesNotMatch(summary, /dependency install failed/);
  assert.doesNotMatch(summary, /COMPOSER_AUTH/);
});

test('skipped standalone PHPStan with no phpstan.json does not crash the report parser', () => {
  const reportsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-phpstan-skip-'));
  fs.writeFileSync(
    path.join(reportsDir, 'phpcs-report.json'),
    JSON.stringify({ files: {} })
  );
  fs.writeFileSync(
    path.join(reportsDir, 'phpmd-report.xml'),
    '<?xml version="1.0" encoding="UTF-8" ?>\n<pmd version="3.0.0" tool="phpmd">\n</pmd>\n'
  );

  assert.deepEqual(parsePhpstan(path.join(reportsDir, 'phpstan-report.json')), []);
  assert.deepEqual(parsePhpstan(path.join(reportsDir, 'phpstan.json')), []);

  const assembled = assembleStaticAnalysisReport(
    reportsDir,
    new Map([['Model/Good.php', new Set([4])]])
  );
  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '0');

  const crashes = collectToolCrashes({
    reportsDir,
    exitCodes: { phpcs: '0', phpstan: '', phpmd: '0' },
    parsedFindings: {
      phpcs: assembled.outputs.phpcs_parsed_findings,
      phpstan: assembled.outputs.phpstan_parsed_findings,
      phpmd: assembled.outputs.phpmd_parsed_findings,
    },
    logs: {},
  });
  assert.equal(crashes.length, 0);
  assert.equal(
    toolExitFailsBackstop({
      exitCode: '',
      parsedFindings: assembled.outputs.phpstan_parsed_findings,
      reportPresent: reportHasContent(path.join(reportsDir, 'phpstan-report.json')),
    }),
    false
  );
});

test('standalone PHPStan skip summary includes the sanitized install error', () => {
  const summary = buildSummary([], 'failure', {}, {
    isStandaloneModuleRepo: 'true',
    standalonePhpstanOptIn: 'true',
    composerAuthConfigured: 'true',
    phpstanOutcome: 'skipped',
    composerInstallLog: [
      'Failed to download vendor/private-module from dist: HTTP/1.1 403 Forbidden',
      'https://token-user:super-secret@repo.example.test/packages.json',
    ].join('\n'),
  });

  assert.match(summary, /Standalone Magento module dependency bootstrap failed/);
  assert.match(summary, /403 Forbidden/);
  assert.match(summary, /COMPOSER_AUTH/);
  assert.doesNotMatch(summary, /super-secret/);
  assert.doesNotMatch(summary, /token-user:super-secret/);
  assert.match(summary, /https:\/\/\[REDACTED\]@repo\.example\.test/);
});

test('standalone PHPStan success summary does not claim PHPStan was skipped', () => {
  const summary = buildSummary([], 'success', {}, {
    isStandaloneModuleRepo: 'true',
    standalonePhpstanOptIn: 'true',
    composerAuthConfigured: 'true',
    phpstanOutcome: 'success',
  });

  assert.match(summary, /No static-analysis issues were found/);
  assert.doesNotMatch(summary, /PHPStan was skipped/);
});

test('PHPMD findings still fail when PHPStan is skipped and produced no report', () => {
  const reportsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-phpmd-'));
  fs.writeFileSync(
    path.join(reportsDir, 'phpmd-report.xml'),
    `<?xml version="1.0" encoding="UTF-8" ?>
<pmd version="3.0.0" tool="phpmd">
  <file name="Model/Bad.php">
    <violation beginline="8" endline="8" rule="EvalExpression" ruleset="Design Rules" priority="1">
      The method run() contains an eval expression.
    </violation>
  </file>
</pmd>`
  );

  const assembled = assembleStaticAnalysisReport(
    reportsDir,
    new Map([['Model/Bad.php', new Set([8])]])
  );

  assert.equal(assembled.outputs.has_findings, 'true');
  assert.equal(assembled.outputs.phpmd_findings, '1');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '0');
  assert.equal(
    toolExitFailsBackstop({
      exitCode: '',
      parsedFindings: assembled.outputs.phpstan_parsed_findings,
      reportPresent: reportHasContent(path.join(reportsDir, 'phpstan-report.json')),
    }),
    false
  );
});

test('skipped PHPStan with no PHPMD findings does not fail the backstop', () => {
  const reportsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-clean-'));
  fs.writeFileSync(
    path.join(reportsDir, 'phpmd-report.xml'),
    '<?xml version="1.0" encoding="UTF-8" ?>\n<pmd version="3.0.0" tool="phpmd">\n</pmd>\n'
  );

  const assembled = assembleStaticAnalysisReport(
    reportsDir,
    new Map([['Model/Good.php', new Set([4])]])
  );

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '0');
  assert.equal(assembled.outputs.phpmd_parsed_findings, '0');
  assert.equal(
    toolExitFailsBackstop({
      exitCode: '',
      parsedFindings: assembled.outputs.phpstan_parsed_findings,
      reportPresent: false,
    }),
    false
  );
  assert.equal(
    toolExitFailsBackstop({
      exitCode: '0',
      parsedFindings: assembled.outputs.phpmd_parsed_findings,
      reportPresent: reportHasContent(path.join(reportsDir, 'phpmd-report.xml')),
    }),
    false
  );
});
