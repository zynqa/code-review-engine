/**
 * Unit tests for static-analysis-report helpers.
 * Run with: node --test src/static-analysis-report.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSummary } = require('./static-analysis-report');

function normalizePath(filePath) {
  if (!filePath) return null;
  const trimmed = filePath.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\\/g, '/');
}

function parseChangedLinesFromPatch(patch) {
  const changedLines = new Set();
  if (!patch) return changedLines;

  const lines = patch.split('\n');
  let newLine = 0;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) { newLine = Number(hunkMatch[1]); continue; }
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) { changedLines.add(newLine); newLine += 1; continue; }
    if (line.startsWith('-')) continue;
    newLine += 1;
  }

  return changedLines;
}

function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = [f.tool, f.path, f.line, f.rule, f.message].join('::');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

test('buildSummary – no findings, install succeeded', () => {
  const result = buildSummary([], '');
  assert.ok(result.includes('<!-- zynqa-static-analysis-summary -->'));
  assert.ok(result.includes('No static-analysis issues were found.'));
  assert.ok(!result.includes(':warning:'));
});

test('buildSummary – no findings, install outcome is empty string (step was skipped)', () => {
  const result = buildSummary([], 'skipped');
  assert.ok(result.includes('No static-analysis issues were found.'));
  assert.ok(!result.includes(':warning:'));
});

test('buildSummary – install step failed emits warning instead of "no issues" only', () => {
  const result = buildSummary([], 'failure', {}, {
    composerInstallLog: 'Failed to clone https://github.com/example/private.git via https, ssh protocols.\nfatal: Authentication failed\n',
  });
  assert.ok(result.includes('<!-- zynqa-static-analysis-summary -->'));
  assert.ok(result.includes(':warning:'));
  assert.ok(result.includes('dependency install failed'));
  assert.ok(result.includes('Authentication failed'));
  assert.ok(!result.includes('allow-plugins'));
});

test('buildSummary – install failure still reports findings from tools that ran', () => {
  const findings = [{ tool: 'PHPCS', path: 'src/Foo.php', line: 1, rule: 'PSR2', message: 'bad', level: 'error' }];
  const result = buildSummary(findings, 'failure', {}, {
    composerInstallLog: 'Your requirements could not be resolved to an installable set of packages.\n',
  });
  assert.ok(result.includes(':warning:'));
  assert.ok(result.includes('Found **1** issue.'));
  assert.ok(result.includes('- **PHPCS**: 1'));
});

test('buildSummary – single finding produces singular wording', () => {
  const findings = [{ tool: 'PHPStan', path: 'src/Foo.php', line: 5, rule: 'Static Analysis', message: 'Err', level: 'error' }];
  const result = buildSummary(findings, 'success');
  assert.ok(result.includes('Found **1** issue.'));
  assert.ok(result.includes('- **PHPStan**: 1'));
});

test('buildSummary – multiple findings across tools', () => {
  const findings = [
    { tool: 'PHPCS', path: 'src/A.php', line: 1, rule: 'R', message: 'M', level: 'error' },
    { tool: 'PHPStan', path: 'src/B.php', line: 2, rule: 'R', message: 'M', level: 'error' },
    { tool: 'PHPCS', path: 'src/C.php', line: 3, rule: 'R', message: 'M', level: 'warning' },
  ];
  const result = buildSummary(findings, 'success');
  assert.ok(result.includes('Found **3** issues.'));
  assert.ok(result.includes('- **PHPCS**: 2'));
  assert.ok(result.includes('- **PHPStan**: 1'));
});

test('parseChangedLinesFromPatch – empty patch returns empty set', () => {
  const result = parseChangedLinesFromPatch('');
  assert.equal(result.size, 0);
});

test('parseChangedLinesFromPatch – correctly tracks added lines', () => {
  const patch = '@@ -1,3 +1,4 @@\n context\n+added line\n context\n+another added\n';
  const result = parseChangedLinesFromPatch(patch);
  assert.ok(result.has(2), 'line 2 should be changed');
  assert.ok(result.has(4), 'line 4 should be changed');
  assert.ok(!result.has(1), 'line 1 is context, not changed');
});

test('dedupeFindings – removes exact duplicates', () => {
  const f = { tool: 'PHPCS', path: 'src/Foo.php', line: 1, rule: 'R', message: 'M' };
  const result = dedupeFindings([f, f, { ...f, line: 2 }]);
  assert.equal(result.length, 2);
});

test('dedupeFindings – keeps findings that differ only in line number', () => {
  const a = { tool: 'PHPCS', path: 'src/Foo.php', line: 1, rule: 'R', message: 'M' };
  const b = { tool: 'PHPCS', path: 'src/Foo.php', line: 2, rule: 'R', message: 'M' };
  const result = dedupeFindings([a, b]);
  assert.equal(result.length, 2);
});

test('normalizePath – converts backslashes to forward slashes', () => {
  assert.equal(normalizePath('src\\Foo\\Bar.php'), 'src/Foo/Bar.php');
});

test('normalizePath – returns null for empty or falsy input', () => {
  assert.equal(normalizePath(''), null);
  assert.equal(normalizePath(null), null);
  assert.equal(normalizePath(undefined), null);
});
