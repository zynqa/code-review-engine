const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  parseComposerAudit,
  applyComposerAuditBaseline,
  assembleStaticAnalysisReport,
  buildSummary,
  composerAdvisoryKey,
} = require('./static-analysis-report');

function writeReport(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'composer-audit-'));
  const report = path.join(dir, 'composer-audit.json');
  fs.writeFileSync(report, contents);
  return report;
}

function writeAuditDir({ pr, base, baseline }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'composer-audit-baseline-'));
  if (pr !== undefined) {
    fs.writeFileSync(path.join(dir, 'composer-audit.json'), typeof pr === 'string' ? pr : JSON.stringify(pr));
  }
  if (base !== undefined) {
    fs.writeFileSync(path.join(dir, 'composer-audit-base.json'), typeof base === 'string' ? base : JSON.stringify(base));
  }
  if (baseline !== undefined) {
    fs.writeFileSync(
      path.join(dir, 'composer-audit-baseline.json'),
      typeof baseline === 'string' ? baseline : JSON.stringify(baseline)
    );
  }
  return dir;
}

function advisory(packageName, overrides = {}) {
  return {
    advisoryId: 'PKSA-1234',
    packageName,
    title: 'Remote code execution',
    cve: 'CVE-2026-0001',
    link: 'https://example.test/advisory',
    severity: 'high',
    ...overrides,
  };
}

function reviewWorkflow() {
  return fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/review.yml'),
    'utf8'
  );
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

test('only pre-existing advisories are non-blocking and summarized', () => {
  const shared = advisory('guzzlehttp/guzzle');
  const dir = writeAuditDir({
    pr: {
      advisories: {
        'guzzlehttp/guzzle': [shared],
        'composer/composer': [advisory('composer/composer', { advisoryId: 'PKSA-9999', title: 'Path traversal' })],
      },
      abandoned: {},
    },
    base: {
      advisories: {
        'guzzlehttp/guzzle': [shared],
        'composer/composer': [advisory('composer/composer', { advisoryId: 'PKSA-9999', title: 'Path traversal' })],
      },
      abandoned: {},
    },
    baseline: { baseLockfile: true },
  });

  const assembled = assembleStaticAnalysisReport(dir, new Map());
  assert.equal(assembled.audit.findings.length, 0);
  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.outputs.total_findings, '0');
  assert.equal(assembled.audit.preexistingAdvisoryCount, 2);
  assert.equal(assembled.audit.preexistingPackageCount, 2);

  const summary = buildSummary(assembled.findings, '', assembled.audit);
  assert.match(summary, /No static-analysis issues were found/);
  assert.match(
    summary,
    /Pre-existing Composer security advisories on base branch \(not blocking, not introduced by this PR\): 2 advisories across 2 packages/
  );
  assert.doesNotMatch(summary, /Found \*\*/);
});

test('mix of pre-existing and new advisories blocks only the new ones', () => {
  const preexisting = advisory('guzzlehttp/guzzle');
  const introduced = advisory('vendor/new-package', {
    advisoryId: 'PKSA-NEW',
    title: 'SQL injection',
    cve: 'CVE-2026-9999',
  });
  const dir = writeAuditDir({
    pr: {
      advisories: {
        'guzzlehttp/guzzle': [preexisting],
        'vendor/new-package': [introduced],
      },
      abandoned: { 'swiftmailer/swiftmailer': 'symfony/mailer' },
    },
    base: {
      advisories: {
        'guzzlehttp/guzzle': [preexisting],
      },
      abandoned: {},
    },
    baseline: { baseLockfile: true },
  });

  const assembled = assembleStaticAnalysisReport(dir, new Map());
  assert.equal(assembled.outputs.has_findings, 'true');
  assert.equal(assembled.audit.findings.length, 1);
  assert.equal(assembled.audit.findings[0].packageName, 'vendor/new-package');
  assert.equal(assembled.audit.findings[0].rule, 'PKSA-NEW');
  assert.equal(assembled.audit.preexistingAdvisoryCount, 1);
  assert.equal(assembled.audit.preexistingPackageCount, 1);
  assert.deepEqual(assembled.audit.abandoned, ['swiftmailer/swiftmailer (use symfony/mailer)']);

  const summary = buildSummary(assembled.findings, '', assembled.audit);
  assert.match(summary, /Found \*\*1\*\* issue/);
  assert.match(summary, /\*\*Composer Audit\*\*: 1/);
  assert.match(
    summary,
    /Pre-existing Composer security advisories on base branch \(not blocking, not introduced by this PR\): 1 advisory across 1 package/
  );
  assert.match(summary, /Abandoned Composer packages/);
});

test('newly added composer.lock treats every advisory as new and blocking', () => {
  const dir = writeAuditDir({
    pr: {
      advisories: {
        'guzzlehttp/guzzle': [advisory('guzzlehttp/guzzle')],
      },
      abandoned: {},
    },
    baseline: { baseLockfile: false },
  });

  const assembled = assembleStaticAnalysisReport(dir, new Map());
  assert.equal(assembled.outputs.has_findings, 'true');
  assert.equal(assembled.audit.findings.length, 1);
  assert.equal(assembled.audit.preexistingAdvisoryCount, 0);

  const summary = buildSummary(assembled.findings, '', assembled.audit);
  assert.match(summary, /Found \*\*1\*\* issue/);
  assert.doesNotMatch(summary, /Pre-existing Composer security advisories/);
});

test('unreadable base audit JSON degrades without blocking pre-existing advisories', () => {
  const dir = writeAuditDir({
    pr: {
      advisories: {
        'guzzlehttp/guzzle': [advisory('guzzlehttp/guzzle')],
        'composer/composer': [advisory('composer/composer', { advisoryId: 'PKSA-9999' })],
      },
      abandoned: {},
    },
    base: 'No packages - skipping audit.\n',
    baseline: { baseLockfile: true },
  });

  const assembled = assembleStaticAnalysisReport(dir, new Map());
  assert.equal(assembled.outputs.has_findings, 'false');
  assert.equal(assembled.audit.findings.length, 0);
  assert.equal(assembled.audit.baselineUnavailable, true);
  assert.equal(assembled.audit.nonBlockingAdvisoryCount, 2);

  const summary = buildSummary(assembled.findings, '', assembled.audit);
  assert.match(summary, /Composer audit baseline against the base branch could not be computed/);
  assert.match(summary, /does not fail the check/);
  assert.match(summary, /not blocking because the base-branch baseline was unavailable/);
  assert.match(summary, /No static-analysis issues were found/);
});

test('missing base audit JSON with an existing base lockfile also degrades safely', () => {
  const dir = writeAuditDir({
    pr: {
      advisories: {
        'guzzlehttp/guzzle': [advisory('guzzlehttp/guzzle')],
      },
      abandoned: {},
    },
    baseline: { baseLockfile: true },
  });

  const parsed = applyComposerAuditBaseline(
    parseComposerAudit(path.join(dir, 'composer-audit.json')),
    dir
  );
  assert.equal(parsed.findings.length, 0);
  assert.equal(parsed.baselineUnavailable, true);
});

test('advisory matching falls back to cve, link, then title when advisoryId is missing', () => {
  assert.equal(
    composerAdvisoryKey('vendor/package', { cve: 'CVE-2026-0001', title: 'Ignored when CVE exists' }),
    'vendor/package::cve::CVE-2026-0001'
  );
  assert.equal(
    composerAdvisoryKey('vendor/package', { link: 'https://example.test/advisory' }),
    'vendor/package::link::https://example.test/advisory'
  );
  assert.equal(
    composerAdvisoryKey('vendor/package', { title: 'Remote code execution' }),
    'vendor/package::title::Remote code execution'
  );

  const withoutId = {
    packageName: 'vendor/package',
    title: 'Remote code execution',
    cve: 'CVE-2026-0001',
    link: 'https://example.test/advisory',
    severity: 'high',
  };
  const dir = writeAuditDir({
    pr: { advisories: { 'vendor/package': [withoutId] }, abandoned: {} },
    base: { advisories: { 'vendor/package': [withoutId] }, abandoned: {} },
    baseline: { baseLockfile: true },
  });

  const assembled = assembleStaticAnalysisReport(dir, new Map());
  assert.equal(assembled.audit.findings.length, 0);
  assert.equal(assembled.audit.preexistingAdvisoryCount, 1);
  assert.equal(assembled.outputs.has_findings, 'false');
});

test('unavailable PR audit JSON keeps existing non-blocking behavior', () => {
  const dir = writeAuditDir({
    pr: { unavailable: true, reason: 'Packagist was unreachable' },
    baseline: { baseLockfile: true },
    base: { advisories: {}, abandoned: {} },
  });

  const assembled = assembleStaticAnalysisReport(dir, new Map());
  assert.equal(assembled.audit.unavailable, true);
  assert.equal(assembled.outputs.has_findings, 'false');

  const summary = buildSummary(assembled.findings, '', assembled.audit);
  assert.match(summary, /Composer audit did not run: Packagist was unreachable/);
});

test('review workflow baselines composer audit against the PR base commit', () => {
  const workflow = reviewWorkflow();
  const start = workflow.indexOf('- name: Composer audit');
  assert.notEqual(start, -1);
  const next = workflow.indexOf('\n      - name: ', start + 1);
  const step = workflow.slice(start, next);

  assert.match(step, /BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(step, /BASE_REF: \$\{\{ github\.event\.pull_request\.base\.ref \}\}/);
  assert.match(step, /composer audit --locked --abandoned=report --format=json/);
  assert.match(step, /--working-dir="\$\{base_dir\}"/);
  assert.match(step, /composer-audit-base\.json/);
  assert.match(step, /git show "\$\{base_rev\}:composer\.lock"/);
  assert.match(step, /git show "\$\{base_rev\}:composer\.json"/);
  assert.match(step, /mktemp -d/);
  assert.match(step, /Retrying once/);
  assert.doesNotMatch(step, /secrets\./);
  assert.match(workflow, /COMPOSER_AUDIT_BASE_PATH: \$\{\{ github\.workspace \}\}\/composer-audit-base\.json/);
});
