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
  assert.doesNotMatch(workflow, /PHPStan and PHPMD are skipped/);
});

test('standalone Magento modules bootstrap dependencies only when COMPOSER_AUTH is set', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');
  const phpstan = stepBlock(workflow, 'PHPStan');
  const phpmd = stepBlock(workflow, 'PHP Mess Detector');

  assert.match(workflow, /COMPOSER_AUTH_CONFIGURED: \$\{\{ secrets\.COMPOSER_AUTH != '' && 'true' \|\| 'false' \}\}/);
  assert.match(install, /is_standalone_module_repo != 'true'/);
  assert.match(install, /env\.COMPOSER_AUTH_CONFIGURED == 'true'/);
  assert.doesNotMatch(install, /if:.*secrets\./);
  assert.match(install, /hashFiles\('composer\.json'\) != ''/);
  assert.match(install, /continue-on-error: true/);
  assert.match(phpstan, /php_count != '0'/);
  assert.match(phpstan, /autoload_present == 'true'/);
  assert.match(phpstan, /install-deps\.outcome == 'success'/);
  assert.match(phpmd, /php_count != '0'/);
  assert.doesNotMatch(phpmd, /is_standalone_module_repo/);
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
    composerAuthConfigured: 'false',
    phpstanOutcome: 'skipped',
  });

  assert.match(summary, /PHPStan was skipped/);
  assert.match(summary, /COMPOSER_AUTH/);
  assert.match(summary, /PHPCS and PHPMD still ran/);
  assert.doesNotMatch(summary, /allow-plugins/);
});

test('standalone PHPStan skip summary includes the sanitized install error', () => {
  const summary = buildSummary([], 'failure', {}, {
    isStandaloneModuleRepo: 'true',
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
