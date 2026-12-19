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

function writeReports(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-backstop-'));
  for (const [name, contents] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), contents);
  }
  return dir;
}

function changedLines(entries) {
  return new Map(
    Object.entries(entries).map(([filePath, lines]) => [filePath, new Set(lines)])
  );
}

function backstopFails(assembled, tool, exitCode, reportName) {
  const reportPath = path.join(assembled.reportsDir, reportName);
  const parsedKey = `${tool}_parsed_findings`;
  return assembled.outputs.has_findings === 'true' || toolExitFailsBackstop({
    exitCode,
    parsedFindings: assembled.outputs[parsedKey],
    reportPresent: reportHasContent(reportPath),
  });
}

test('PHPCS findings only on unchanged lines do not fail the check', () => {
  const reportsDir = writeReports({
    'phpcs-report.json': JSON.stringify({
      files: {
        'app/code/Vendor/Module/Model/Legacy.php': {
          messages: [{
            line: 40,
            message: 'Opening brace should be on a new line',
            source: 'PSR2.Classes.ClassDeclaration.OpenBraceNewLine',
            type: 'ERROR',
          }],
        },
      },
    }),
  });
  const assembled = {
    ...assembleStaticAnalysisReport(
      reportsDir,
      changedLines({ 'app/code/Vendor/Module/Model/Legacy.php': [12] })
    ),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.total_findings, '0');
  assert.equal(assembled.outputs.phpcs_findings, '0');
  assert.equal(assembled.outputs.phpcs_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpcs', '1', 'phpcs-report.json'), false);
});

test('PHPMD findings only on unchanged lines do not fail the check', () => {
  const reportsDir = writeReports({
    'phpmd-report.xml': `<?xml version="1.0" encoding="UTF-8" ?>
<pmd version="3.0.0" tool="phpmd">
  <file name="app/code/Vendor/Module/Model/Legacy.php">
    <violation beginline="8" endline="8" rule="EvalExpression" ruleset="Design Rules" priority="1">
      The method run() contains an eval expression.
    </violation>
  </file>
</pmd>`,
  });
  const assembled = {
    ...assembleStaticAnalysisReport(
      reportsDir,
      changedLines({ 'app/code/Vendor/Module/Model/Legacy.php': [20] })
    ),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpmd_findings, '0');
  assert.equal(assembled.outputs.phpmd_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpmd', '2', 'phpmd-report.xml'), false);
});

test('PHPStan findings only on unchanged lines do not fail the check', () => {
  const reportsDir = writeReports({
    'phpstan-report.json': JSON.stringify({
      totals: { errors: 0, file_errors: 1 },
      files: {
        'app/code/Vendor/Module/Model/Legacy.php': {
          errors: 1,
          messages: [{ message: 'Call to undefined method missing().', line: 18 }],
        },
      },
      errors: [],
    }),
  });
  const assembled = {
    ...assembleStaticAnalysisReport(
      reportsDir,
      changedLines({ 'app/code/Vendor/Module/Model/Legacy.php': [4] })
    ),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpstan_findings, '0');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpstan', '1', 'phpstan-report.json'), false);
});

test('PHPStan findings in untouched files do not fail the check', () => {
  const reportsDir = writeReports({
    'phpstan-report.json': JSON.stringify({
      totals: { errors: 0, file_errors: 1 },
      files: {
        'app/Legacy/Untouched.php': {
          errors: 1,
          messages: [{ message: 'Parameter $id has no type specified.', line: 9 }],
        },
      },
      errors: [],
    }),
  });
  const assembled = {
    ...assembleStaticAnalysisReport(
      reportsDir,
      changedLines({ 'app/Http/Controllers/OrderController.php': [22] })
    ),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpstan', '1', 'phpstan-report.json'), false);
});

test('findings on changed lines still fail the check', () => {
  const reportsDir = writeReports({
    'phpcs-report.json': JSON.stringify({
      files: {
        'src/New.php': {
          messages: [{
            line: 7,
            message: 'Missing declare(strict_types=1)',
            source: 'Zynqa.Files.StrictTypesDeclaration',
            type: 'ERROR',
          }],
        },
      },
    }),
  });
  const assembled = {
    ...assembleStaticAnalysisReport(reportsDir, changedLines({ 'src/New.php': [7] })),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'true');
  assert.equal(assembled.outputs.total_findings, '1');
  assert.equal(assembled.outputs.phpcs_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpcs', '1', 'phpcs-report.json'), true);
});

test('PHPStan config errors still fail the check', () => {
  const reportsDir = writeReports({
    'phpstan-report.json': JSON.stringify({
      totals: { errors: 1, file_errors: 0 },
      files: [],
      errors: ["File '/tmp/runner/phpstan.neon' is missing or is not readable."],
    }),
  });
  const assembled = {
    ...assembleStaticAnalysisReport(reportsDir, changedLines({ 'src/New.php': [1] })),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'true');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpstan', '1', 'phpstan-report.json'), true);
});

test('PHPStan non-JSON output still fails the check', () => {
  const reportsDir = writeReports({
    'phpstan-report.json': 'PHPStan failed: Invalid configuration.\n',
  });
  const assembled = {
    ...assembleStaticAnalysisReport(reportsDir, changedLines({ 'src/New.php': [1] })),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'true');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '1');
  assert.equal(backstopFails(assembled, 'phpstan', '1', 'phpstan-report.json'), true);
});

test('PHPStan empty report with a non-zero exit still fails the check', () => {
  const reportsDir = writeReports({
    'phpstan-report.json': '',
  });
  const assembled = {
    ...assembleStaticAnalysisReport(reportsDir, changedLines({ 'src/New.php': [1] })),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '0');
  assert.equal(backstopFails(assembled, 'phpstan', '1', 'phpstan-report.json'), true);
});

test('PHPStan missing report with a non-zero exit still fails the check', () => {
  const reportsDir = writeReports({});
  const assembled = {
    ...assembleStaticAnalysisReport(reportsDir, changedLines({ 'src/New.php': [1] })),
    reportsDir,
  };

  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.phpstan_parsed_findings, '0');
  assert.equal(backstopFails(assembled, 'phpstan', '1', 'phpstan-report.json'), true);
});
