const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parsePhpstan } = require('./static-analysis-report');

function writeReport(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phpstan-report-'));
  const report = path.join(dir, 'phpstan-report.json');
  fs.writeFileSync(report, contents);
  return report;
}

test('parses PHPStan top-level errors as configuration failures', () => {
  const report = writeReport(JSON.stringify({
    totals: { errors: 1, file_errors: 0 },
    files: [],
    errors: ["File '/tmp/runner/phpstan.neon' is missing or is not readable."],
  }));

  const findings = parsePhpstan(report);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].tool, 'PHPStan');
  assert.equal(findings[0].configError, true);
  assert.match(findings[0].message, /phpstan\.neon/);
});

test('parses a missing-include error payload that has no files key', () => {
  const report = writeReport(JSON.stringify({
    tool: 'phpstan',
    raw: ["File '/tmp/runner/phpstan.neon.dist' is missing or is not readable."],
  }));

  const findings = parsePhpstan(report);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].configError, true);
  assert.match(findings[0].message, /phpstan\.neon\.dist/);
});

test('parses non-JSON PHPStan output as a configuration failure', () => {
  const report = writeReport('PHPStan failed: Invalid configuration.\n');
  const findings = parsePhpstan(report);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].configError, true);
  assert.match(findings[0].message, /did not return JSON/);
});

test('still parses ordinary PHPStan file errors', () => {
  const report = writeReport(JSON.stringify({
    totals: { errors: 0, file_errors: 1 },
    files: {
      'src/Bad.php': {
        errors: 1,
        messages: [{ message: 'Call to undefined method missing().', line: 12 }],
      },
    },
    errors: [],
  }));

  const findings = parsePhpstan(report);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'src/Bad.php');
  assert.equal(findings[0].line, 12);
  assert.equal(findings[0].configError, undefined);
});
