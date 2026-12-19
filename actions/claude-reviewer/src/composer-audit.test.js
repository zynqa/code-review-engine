const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseComposerAudit, buildSummary } = require('./static-analysis-report');

function writeReport(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'composer-audit-'));
  const report = path.join(dir, 'composer-audit.json');
  fs.writeFileSync(report, contents);
  return report;
}

test('parses Composer audit advisories as blocking lockfile findings', () => {
  const report = writeReport(JSON.stringify({
    advisories: {
      'vendor/package': [
        {
          advisoryId: 'PKSA-1234',
          packageName: 'vendor/package',
          title: 'Remote code execution',
          cve: 'CVE-2026-0001',
          link: 'https://example.test/advisory',
          severity: 'high',
        },
      ],
    },
    abandoned: {},
  }));

  const parsed = parseComposerAudit(report);
  assert.equal(parsed.unavailable, false);
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].tool, 'Composer Audit');
  assert.equal(parsed.findings[0].path, 'composer.lock');
  assert.equal(parsed.findings[0].line, 1);
  assert.equal(parsed.findings[0].rule, 'PKSA-1234');
  assert.match(parsed.findings[0].message, /vendor\/package: Remote code execution CVE-2026-0001 \[high\]/);
});

test('reports abandoned packages without turning them into findings', () => {
  const report = writeReport(JSON.stringify({
    advisories: {},
    abandoned: {
      'swiftmailer/swiftmailer': 'symfony/mailer',
    },
  }));

  const parsed = parseComposerAudit(report);
  assert.equal(parsed.findings.length, 0);
  assert.deepEqual(parsed.abandoned, ['swiftmailer/swiftmailer (use symfony/mailer)']);

  const summary = buildSummary([], '', parsed);
  assert.match(summary, /Abandoned Composer packages/);
  assert.match(summary, /swiftmailer\/swiftmailer/);
  assert.match(summary, /No static-analysis issues were found/);
});

test('treats an unavailable audit as a non-blocking summary warning', () => {
  const report = writeReport(JSON.stringify({
    unavailable: true,
    reason: 'Packagist was unreachable',
  }));

  const parsed = parseComposerAudit(report);
  assert.equal(parsed.unavailable, true);
  assert.equal(parsed.findings.length, 0);

  const summary = buildSummary([], '', parsed);
  assert.match(summary, /Composer audit did not run: Packagist was unreachable/);
  assert.match(summary, /does not fail the check/);
});

test('treats invalid audit JSON as unavailable rather than a finding', () => {
  const report = writeReport('No packages - skipping audit.\n');
  const parsed = parseComposerAudit(report);
  assert.equal(parsed.unavailable, true);
  assert.equal(parsed.findings.length, 0);
});
