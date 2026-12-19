/**
 * Parser tests for report files. Requiring the module is safe because main()
 * only runs when the file is the process entry point.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decodeXml, parsePhpmd } = require('./static-analysis-report');

test('decodes the numeric entities PHPMD 3 writes into messages', () => {
  assert.equal(
    decodeXml('Avoid unused private fields such as &#039;$unused&#039;.'),
    "Avoid unused private fields such as '$unused'."
  );
});

test('parses a PHPMD 3 XML report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phpmd-'));
  const report = path.join(dir, 'phpmd-report.xml');
  fs.writeFileSync(
    report,
    `<?xml version="1.0" encoding="UTF-8" ?>
<pmd version="3.0.0" tool="phpmd">
  <file name="app/code/Vendor/Module/Model/Bad.php">
    <violation beginline="8" endline="8" rule="EvalExpression" ruleset="Design Rules" priority="1">
      The method run() contains an eval expression.
    </violation>
  </file>
</pmd>`
  );

  const findings = parsePhpmd(report);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].tool, 'PHPMD');
  assert.equal(findings[0].path, 'app/code/Vendor/Module/Model/Bad.php');
  assert.equal(findings[0].line, 8);
  assert.equal(findings[0].rule, 'EvalExpression');
  assert.equal(findings[0].level, 'error');
});
