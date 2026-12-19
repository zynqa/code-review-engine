const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assembleStaticAnalysisReport,
  toolExitFailsBackstop,
  reportHasContent,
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
    /PHPStan is skipped because the workflow does not install a full Magento dependency graph for these repos\. PHPCS and PHPMD still run\./
  );
  assert.doesNotMatch(workflow, /PHPStan and PHPMD are skipped/);
});

test('standalone Magento modules skip PHPStan and Composer install, and still run PHPMD', () => {
  const workflow = reviewWorkflow();
  const install = stepBlock(workflow, 'Install project dependencies for static analysis');
  const phpstan = stepBlock(workflow, 'PHPStan');
  const phpmd = stepBlock(workflow, 'PHP Mess Detector');

  assert.match(install, /is_standalone_module_repo != 'true'/);
  assert.match(phpstan, /php_count != '0'/);
  assert.match(phpstan, /is_standalone_module_repo != 'true'/);
  assert.match(phpmd, /php_count != '0'/);
  assert.doesNotMatch(phpmd, /is_standalone_module_repo/);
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
