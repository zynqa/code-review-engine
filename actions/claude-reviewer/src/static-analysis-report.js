const fs = require('fs');
const path = require('path');

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return null;
  return JSON.parse(raw);
}

function readText(filePath) {
  if (!fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath, 'utf8');
}

function normalizePath(filePath) {
  if (!filePath) return null;
  const trimmed = filePath.trim();
  if (!trimmed) return null;
  if (path.isAbsolute(trimmed)) {
    return path.relative(process.cwd(), trimmed).replace(/\\/g, '/');
  }
  return trimmed.replace(/\\/g, '/');
}

function decodeXml(text) {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeAnnotationValue(value) {
  return String(value)
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

function emitAnnotation(finding) {
  const level = finding.level === 'error' ? 'error' : 'warning';
  const props = [
    `file=${escapeAnnotationValue(finding.path)}`,
    `line=${finding.line}`,
    `title=${escapeAnnotationValue(`[${finding.tool}] ${finding.rule || 'Issue'}`)}`,
  ];

  console.log(`::${level} ${props.join(',')}::${escapeAnnotationValue(finding.message)}`);
}

function parsePhpcs(reportPath) {
  const report = readJson(reportPath);
  if (!report || !report.files) return [];

  const findings = [];
  for (const [filePath, fileReport] of Object.entries(report.files)) {
    const relativePath = normalizePath(filePath);
    for (const message of fileReport.messages || []) {
      findings.push({
        tool: 'PHPCS',
        path: relativePath,
        line: Number(message.line) || 1,
        message: message.message,
        rule: message.source || message.type || 'Coding Standard',
        level: message.type === 'ERROR' ? 'error' : 'warning',
      });
    }
  }

  return findings;
}

function phpstanConfigFinding(message) {
  return {
    tool: 'PHPStan',
    path: 'phpstan.neon',
    line: 1,
    message,
    rule: 'PHPStan configuration',
    level: 'error',
    configError: true,
  };
}

function parsePhpstan(reportPath) {
  if (!fs.existsSync(reportPath)) return [];

  const raw = fs.readFileSync(reportPath, 'utf8').trim();
  if (!raw) return [];

  let report;
  try {
    report = JSON.parse(raw);
  } catch (error) {
    return [phpstanConfigFinding(`PHPStan did not return JSON: ${raw.slice(0, 500)}`)];
  }

  if (!report || typeof report !== 'object') {
    return [phpstanConfigFinding('PHPStan returned an unexpected report.')];
  }

  const findings = [];
  const topLevelErrors = [];
  if (Array.isArray(report.errors)) {
    topLevelErrors.push(...report.errors);
  }
  if (Array.isArray(report.raw)) {
    topLevelErrors.push(...report.raw);
  }
  for (const error of topLevelErrors) {
    const message = typeof error === 'string' ? error : (error && error.message) || JSON.stringify(error);
    if (message) {
      findings.push(phpstanConfigFinding(message));
    }
  }

  if (!report.files || typeof report.files !== 'object' || Array.isArray(report.files)) {
    if (findings.length === 0) {
      findings.push(phpstanConfigFinding('PHPStan report did not contain file results.'));
    }
    return findings;
  }

  for (const [filePath, fileReport] of Object.entries(report.files)) {
    const relativePath = normalizePath(filePath);
    for (const message of fileReport.messages || []) {
      findings.push({
        tool: 'PHPStan',
        path: relativePath,
        line: Number(message.line) || 1,
        message: message.message,
        rule: 'Static Analysis',
        level: 'error',
      });
    }
  }

  return findings;
}

function parsePhpmd(reportPath) {
  const xml = readText(reportPath);
  if (!xml) return [];

  const findings = [];
  const fileRegex = /<file\s+name="([^"]+)">([\s\S]*?)<\/file>/g;
  let fileMatch;

  while ((fileMatch = fileRegex.exec(xml)) !== null) {
    const relativePath = normalizePath(decodeXml(fileMatch[1]));
    const fileBody = fileMatch[2];
    const violationRegex = /<violation\b([^>]*)>([\s\S]*?)<\/violation>/g;
    let violationMatch;

    while ((violationMatch = violationRegex.exec(fileBody)) !== null) {
      const attrs = violationMatch[1];
      const message = decodeXml(violationMatch[2]).replace(/\s+/g, ' ').trim();
      const beginLine = /beginline="(\d+)"/.exec(attrs);
      const rule = /rule="([^"]+)"/.exec(attrs);
      const priority = /priority="(\d+)"/.exec(attrs);
      const priorityValue = Number(priority ? priority[1] : 3);

      findings.push({
        tool: 'PHPMD',
        path: relativePath,
        line: Number(beginLine ? beginLine[1] : 1),
        message,
        rule: rule ? decodeXml(rule[1]) : 'Mess Detector',
        level: priorityValue <= 2 ? 'error' : 'warning',
      });
    }
  }

  return findings;
}

function composerAdvisoryKey(packageName, advisory) {
  const pkg = String((advisory && advisory.packageName) || packageName || '').trim();
  const advisoryId = advisory && advisory.advisoryId ? String(advisory.advisoryId).trim() : '';
  if (advisoryId) {
    return `${pkg}::${advisoryId}`;
  }

  const cve = advisory && advisory.cve ? String(advisory.cve).trim() : '';
  if (cve) {
    return `${pkg}::cve::${cve}`;
  }

  const link = advisory && advisory.link ? String(advisory.link).trim() : '';
  if (link) {
    return `${pkg}::link::${link}`;
  }

  const title = advisory && advisory.title ? String(advisory.title).trim() : '';
  if (title) {
    return `${pkg}::title::${title}`;
  }

  return `${pkg}::unidentified`;
}

function composerAdvisoryFinding(packageName, advisory) {
  const title = (advisory && advisory.title) || 'Security advisory';
  const cve = advisory && advisory.cve ? ` ${advisory.cve}` : '';
  const severity = advisory && advisory.severity ? ` [${advisory.severity}]` : '';
  const link = advisory && advisory.link ? ` ${advisory.link}` : '';
  return {
    tool: 'Composer Audit',
    path: 'composer.lock',
    line: 1,
    message: `${packageName}: ${title}${cve}${severity}.${link}`.replace(/\.\s*$/, '.'),
    rule: (advisory && (advisory.advisoryId || advisory.cve)) || 'Security advisory',
    level: 'error',
    packageName,
    advisoryKey: composerAdvisoryKey(packageName, advisory || {}),
  };
}

function emptyComposerAudit(overrides = {}) {
  return {
    findings: [],
    advisories: [],
    abandoned: [],
    unavailable: false,
    reason: '',
    preexistingAdvisoryCount: 0,
    preexistingPackageCount: 0,
    baselineUnavailable: false,
    baselineReason: '',
    nonBlockingAdvisoryCount: 0,
    ...overrides,
  };
}

function parseComposerAudit(reportPath) {
  const empty = emptyComposerAudit();
  if (!fs.existsSync(reportPath)) {
    return empty;
  }

  const raw = fs.readFileSync(reportPath, 'utf8').trim();
  if (!raw) {
    return empty;
  }

  let report;
  try {
    report = JSON.parse(raw);
  } catch (error) {
    return emptyComposerAudit({
      unavailable: true,
      reason: 'Composer audit output was not valid JSON.',
    });
  }

  if (!report || report.unavailable) {
    return emptyComposerAudit({
      unavailable: true,
      reason: (report && report.reason) || 'Composer audit was unavailable.',
    });
  }

  const findings = [];
  const advisories = [];
  const advisoryMap = report.advisories && typeof report.advisories === 'object' ? report.advisories : {};
  for (const [packageName, entries] of Object.entries(advisoryMap)) {
    const list = Array.isArray(entries) ? entries : [];
    for (const advisory of list) {
      const finding = composerAdvisoryFinding(packageName, advisory || {});
      findings.push(finding);
      advisories.push({
        packageName,
        key: finding.advisoryKey,
        finding,
      });
    }
  }

  const abandoned = [];
  if (Array.isArray(report.abandoned)) {
    for (const entry of report.abandoned) {
      if (typeof entry === 'string') {
        abandoned.push(entry);
      } else if (entry && entry.package) {
        abandoned.push(entry.replacement ? `${entry.package} (use ${entry.replacement})` : entry.package);
      }
    }
  } else if (report.abandoned && typeof report.abandoned === 'object') {
    for (const [packageName, replacement] of Object.entries(report.abandoned)) {
      abandoned.push(replacement ? `${packageName} (use ${replacement})` : packageName);
    }
  }

  return emptyComposerAudit({ findings, advisories, abandoned });
}

function readComposerAuditBaselineMeta(baselinePath) {
  if (!baselinePath || !fs.existsSync(baselinePath)) {
    return null;
  }

  const raw = fs.readFileSync(baselinePath, 'utf8').trim();
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    return { unavailable: true, reason: 'Composer audit baseline metadata was not valid JSON.' };
  }
}

function uniquePackageCount(advisories) {
  return new Set((advisories || []).map((entry) => entry.packageName).filter(Boolean)).size;
}

function applyComposerAuditBaseline(prAudit, reportsDir, options = {}) {
  if (!prAudit || prAudit.unavailable) {
    return prAudit || emptyComposerAudit({ unavailable: true, reason: 'Composer audit was unavailable.' });
  }

  const directory = reportsDir || process.cwd();
  const baselinePath = options.baselinePath
    || process.env.COMPOSER_AUDIT_BASELINE_PATH
    || path.join(directory, 'composer-audit-baseline.json');
  const baseAuditPath = options.baseAuditPath
    || process.env.COMPOSER_AUDIT_BASE_PATH
    || path.join(directory, 'composer-audit-base.json');
  const baseline = readComposerAuditBaselineMeta(baselinePath);

  // No baseline metadata means composer.lock was newly added, or an older
  // report run with no base lockfile. Every PR advisory stays blocking.
  if (!baseline) {
    return emptyComposerAudit({
      findings: prAudit.findings,
      advisories: prAudit.advisories,
      abandoned: prAudit.abandoned,
    });
  }

  if (baseline.unavailable) {
    return emptyComposerAudit({
      findings: [],
      advisories: prAudit.advisories,
      abandoned: prAudit.abandoned,
      baselineUnavailable: true,
      baselineReason: baseline.reason || 'the base-branch audit baseline could not be computed',
      nonBlockingAdvisoryCount: (prAudit.findings || []).length,
    });
  }

  if (baseline.baseLockfile !== true) {
    return emptyComposerAudit({
      findings: prAudit.findings,
      advisories: prAudit.advisories,
      abandoned: prAudit.abandoned,
    });
  }

  const baseAudit = parseComposerAudit(baseAuditPath);
  if (!fs.existsSync(baseAuditPath) || baseAudit.unavailable) {
    return emptyComposerAudit({
      findings: [],
      advisories: prAudit.advisories,
      abandoned: prAudit.abandoned,
      baselineUnavailable: true,
      baselineReason: baseAudit.reason || 'the base-branch Composer audit was missing or invalid',
      nonBlockingAdvisoryCount: (prAudit.findings || []).length,
    });
  }

  const baseKeys = new Set((baseAudit.advisories || []).map((entry) => entry.key));
  const newAdvisories = [];
  const preexistingAdvisories = [];
  for (const entry of prAudit.advisories || []) {
    if (baseKeys.has(entry.key)) {
      preexistingAdvisories.push(entry);
    } else {
      newAdvisories.push(entry);
    }
  }

  return emptyComposerAudit({
    findings: newAdvisories.map((entry) => entry.finding),
    advisories: prAudit.advisories,
    abandoned: prAudit.abandoned,
    preexistingAdvisoryCount: preexistingAdvisories.length,
    preexistingPackageCount: uniquePackageCount(preexistingAdvisories),
  });
}

function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((finding) => {
    const key = [
      finding.tool,
      finding.path,
      finding.line,
      finding.rule,
      finding.message,
    ].join('::');

    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function countByTool(findings) {
  return findings.reduce((acc, finding) => {
    acc[finding.tool] = (acc[finding.tool] || 0) + 1;
    return acc;
  }, {});
}

const COMPOSER_ERROR_EXCERPT_LIMIT = 1800;

function stripAnsiEscapeCodes(text) {
  return String(text || '')
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, '')
    .replace(/\u001B[@-Z\\-_]/g, '');
}

function redactComposerSecrets(text) {
  let sanitized = stripAnsiEscapeCodes(text);

  sanitized = sanitized.replace(
    /\b((?:https?|ssh|git):\/\/)([^/\s"'<>@]+)@/gi,
    '$1[REDACTED]@'
  );
  sanitized = sanitized.replace(
    /\bAuthorization:\s*(Bearer|Basic|token)\s+\S+/gi,
    'Authorization: $1 [REDACTED]'
  );
  sanitized = sanitized.replace(/\bBearer\s+[A-Za-z0-9._\-+=\/]+/gi, 'Bearer [REDACTED]');
  sanitized = sanitized.replace(/\bBasic\s+[A-Za-z0-9+\/=]+/gi, 'Basic [REDACTED]');
  sanitized = sanitized.replace(/\bgithub_pat_[A-Za-z0-9_]+\b/g, '[REDACTED]');
  sanitized = sanitized.replace(/\bgh[pousr]_[A-Za-z0-9_]+\b/g, '[REDACTED]');
  sanitized = sanitized.replace(
    /("?(?:github-oauth|gitlab-oauth|gitlab-token|bitbucket-oauth|http-basic|bearer|username|password|token|COMPOSER_AUTH)"?\s*:\s*)("[^"]*"|'[^']*'|\{[^{}]*\}|\S+)/gi,
    '$1"[REDACTED]"'
  );
  sanitized = sanitized.replace(
    /\bCOMPOSER_AUTH\s*=\s*("[^"]*"|'[^']*'|\S+)/gi,
    'COMPOSER_AUTH=[REDACTED]'
  );

  return sanitized;
}

function readComposerInstallLog(logPath) {
  if (!logPath || !fs.existsSync(logPath)) {
    return '';
  }
  return fs.readFileSync(logPath, 'utf8');
}

function extractComposerError(logText) {
  const sanitized = redactComposerSecrets(logText).replace(/\r\n/g, '\n').trim();
  if (!sanitized) {
    return '';
  }

  const lines = sanitized.split('\n').map((line) => line.replace(/\s+$/g, ''));
  const startPattern = /your requirements could not be resolved|failed to (?:clone|download|execute|install)|\[(?:RuntimeException|Exception|Error)\]|authentication failed|access denied|http basic|could not authenticate|invalid credentials|the following exception|problem \d+|package .+ not found|does not match the constraint|allow-plugins|plugin .+ (?:is|was) (?:blocked|not allowed)/i;

  let start = lines.findIndex((line) => startPattern.test(line));
  if (start === -1) {
    start = Math.max(0, lines.length - 20);
  }

  const excerpt = lines
    .slice(start, start + 28)
    .filter((line) => line.trim() !== '')
    .join('\n')
    .trim();

  if (excerpt.length <= COMPOSER_ERROR_EXCERPT_LIMIT) {
    return excerpt;
  }
  return `${excerpt.slice(0, COMPOSER_ERROR_EXCERPT_LIMIT).trim()}\n…`;
}

function composerErrorMentionsAllowPlugins(logText) {
  return /allow-plugins|plugin(?:s)? (?:is|are|was|were) (?:blocked|not allowed)|contains a Composer plugin which is blocked|not in(?: the)? (?:config\.)?allow-plugins/i.test(
    String(logText || '')
  );
}

function composerErrorLooksLikeAuthFailure(logText) {
  return /(?:^|[^0-9])(?:401|403)(?:[^0-9]|$)|http basic:\s*access denied|access denied|authentication|permission denied|invalid credentials|unauthorized|forbidden|auth\.json|could not authenticate/i.test(
    String(logText || '')
  );
}

function composerErrorLooksLikeVersionConflict(logText) {
  return /your requirements could not be resolved|does not match the constraint|conflict(?:s|ing)? with|nothing (?:installable|to install)|could not be resolved to an installable set/i.test(
    String(logText || '')
  );
}

function formatComposerErrorBlock(logText) {
  const excerpt = extractComposerError(logText);
  if (!excerpt) {
    return 'The Composer install log was missing or empty. Check the workflow logs for the install step.\n';
  }
  return `Composer error:\n\n\`\`\`\n${excerpt}\n\`\`\`\n`;
}

function buildInstallFailureNotice(logText, { standalone = false } = {}) {
  let body = standalone
    ? ':warning: Standalone Magento module dependency bootstrap failed. PHPStan was skipped. PHPCS and PHPMD still ran.\n\n'
    : ':warning: Project dependency install failed. PHPStan was skipped because the project autoloader is unavailable. PHPCS and PHPMD still ran.\n\n';

  body += formatComposerErrorBlock(logText);

  if (composerErrorMentionsAllowPlugins(logText)) {
    body += '\nThis error mentions Composer plugin blocking. Allow the plugin in `config.allow-plugins`, or keep using `--no-plugins` for this bootstrap.\n';
  }

  if (composerErrorLooksLikeAuthFailure(logText)) {
    body += '\nThis looks like a private-package authentication failure. Configure `COMPOSER_AUTH` once as a GitHub Organization Actions secret on `zynqa` and keep `secrets: inherit` on the caller workflow, or set the same secret on the repository.\n';
  } else if (composerErrorLooksLikeVersionConflict(logText) && !composerErrorMentionsAllowPlugins(logText)) {
    body += '\nThis looks like a Composer version or constraint conflict. Check `composer.json` and `composer.lock` for the packages named above.\n';
  }

  body += '\n';
  return body;
}

function standalonePhpstanOptedOut(value) {
  return value === false || value === 'false';
}

function buildStandalonePhpstanSkipNotice({
  composerAuthConfigured,
  depsInstallOutcome,
  composerInstallLog,
  standalonePhpstanOptIn,
}) {
  if (depsInstallOutcome === 'failure') {
    return buildInstallFailureNotice(composerInstallLog, { standalone: true });
  }

  // Default-off opt-in: a skipped install is expected, not a bootstrap failure.
  if (standalonePhpstanOptedOut(standalonePhpstanOptIn)) {
    return ':information_source: PHPStan was skipped for this standalone Magento module repository because it has no `phpstan.neon`, `phpstan.neon.dist`, or `phpstan.dist.neon` config and `enable-standalone-phpstan` is false. PHPCS and PHPMD still ran. Add `phpstan.neon` with the full Magento dependency graph in `composer.json`, or set `enable-standalone-phpstan: true`, to bootstrap dependencies and run PHPStan.\n\n';
  }

  if (!composerAuthConfigured) {
    return ':information_source: PHPStan was skipped for this standalone Magento module repository because `COMPOSER_AUTH` is not configured, so the workflow did not install a Magento dependency graph. PHPCS and PHPMD still ran. Set `COMPOSER_AUTH` as a GitHub Organization Actions secret on `zynqa` (callers keep `secrets: inherit`) to let standalone modules bootstrap dependencies and run PHPStan.\n\n';
  }

  if (depsInstallOutcome === 'skipped' || depsInstallOutcome === '') {
    return ':information_source: PHPStan was skipped for this standalone Magento module repository because project dependency bootstrap did not run. PHPCS and PHPMD still ran.\n\n';
  }

  return ':information_source: PHPStan was skipped for this standalone Magento module repository because dependency bootstrap finished without `vendor/autoload.php`. PHPCS and PHPMD still ran.\n\n';
}

const TOOL_ERROR_EXCERPT_LIMIT = 800;

const STATIC_ANALYSIS_TOOLS = [
  { key: 'phpcs', label: 'PHPCS', report: 'phpcs-report.json' },
  { key: 'phpstan', label: 'PHPStan', report: 'phpstan-report.json' },
  { key: 'phpmd', label: 'PHPMD', report: 'phpmd-report.xml' },
];

function isNonZeroExit(exitCode) {
  return exitCode !== undefined && exitCode !== null && String(exitCode) !== '' && String(exitCode) !== '0';
}

function readToolErrorLog(logPath) {
  if (!logPath || !fs.existsSync(logPath)) {
    return '';
  }
  return fs.readFileSync(logPath, 'utf8');
}

function extractToolErrorSnippet(logText) {
  const sanitized = redactComposerSecrets(logText).replace(/\r\n/g, '\n').trim();
  if (!sanitized) {
    return '';
  }

  const lines = sanitized
    .split('\n')
    .map((line) => line.replace(/\s+$/g, ''))
    .filter((line) => line.trim() !== '');
  const excerpt = lines.slice(-16).join('\n').trim();
  if (excerpt.length <= TOOL_ERROR_EXCERPT_LIMIT) {
    return excerpt;
  }
  return `${excerpt.slice(0, TOOL_ERROR_EXCERPT_LIMIT).trim()}\n…`;
}

function phpstanReportIsValid(reportPath) {
  if (!reportHasContent(reportPath)) {
    return false;
  }
  try {
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    return Boolean(report) && typeof report === 'object';
  } catch (error) {
    return false;
  }
}

function phpcsReportIsValid(reportPath) {
  if (!reportHasContent(reportPath)) {
    return false;
  }
  try {
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    return Boolean(report) && typeof report === 'object' && report.files && typeof report.files === 'object';
  } catch (error) {
    return false;
  }
}

function phpmdReportIsValid(reportPath) {
  if (!reportHasContent(reportPath)) {
    return false;
  }
  return /<pmd[\s>]/.test(fs.readFileSync(reportPath, 'utf8'));
}

function reportIsValid(toolKey, reportPath) {
  if (toolKey === 'phpstan') return phpstanReportIsValid(reportPath);
  if (toolKey === 'phpcs') return phpcsReportIsValid(reportPath);
  if (toolKey === 'phpmd') return phpmdReportIsValid(reportPath);
  return reportHasContent(reportPath);
}

function collectToolCrashes({
  reportsDir,
  exitCodes = {},
  parsedFindings = {},
  logs = {},
} = {}) {
  const crashes = [];
  const directory = reportsDir || process.cwd();

  for (const tool of STATIC_ANALYSIS_TOOLS) {
    const exitCode = exitCodes[tool.key];
    if (!isNonZeroExit(exitCode)) {
      continue;
    }

    const reportPath = path.join(directory, tool.report);
    const parsedCount = Number(parsedFindings[tool.key] || 0);
    const validReport = reportIsValid(tool.key, reportPath);
    if (validReport && parsedCount > 0) {
      continue;
    }

    crashes.push({
      tool: tool.label,
      exitCode: String(exitCode),
      stderr: extractToolErrorSnippet(readToolErrorLog(logs[tool.key])),
    });
  }

  return crashes;
}

function buildToolCrashNotice(crashes) {
  if (!Array.isArray(crashes) || crashes.length === 0) {
    return '';
  }

  let body = '';
  for (const crash of crashes) {
    const tool = crash.tool || 'A static-analysis tool';
    const exitCode = crash.exitCode === undefined || crash.exitCode === null || crash.exitCode === ''
      ? 'unknown'
      : String(crash.exitCode);
    body += `:warning: Static analysis tool **${tool}** crashed (exit code ${exitCode}) and did not produce a valid report.\n\n`;
    if (crash.stderr) {
      body += `\`\`\`\n${crash.stderr}\n\`\`\`\n\n`;
    }
  }
  return body;
}

function buildSummary(findings, depsInstallOutcome, audit = {}, context = {}) {
  const toolCounts = countByTool(findings);
  const total = findings.length;
  const marker = '<!-- zynqa-static-analysis-summary -->';
  const composerInstallLog = context.composerInstallLog || '';
  const isStandalone = context.isStandaloneModuleRepo === true || context.isStandaloneModuleRepo === 'true';
  const composerAuthConfigured = context.composerAuthConfigured === true || context.composerAuthConfigured === 'true';
  const phpstanOutcome = context.phpstanOutcome || '';
  const standalonePhpstanOptIn = context.standalonePhpstanOptIn;
  const toolCrashes = Array.isArray(context.toolCrashes) ? context.toolCrashes : [];

  let body = `${marker}\n## Static Analysis Summary\n\n`;

  if (depsInstallOutcome === 'failure') {
    body += buildInstallFailureNotice(composerInstallLog, { standalone: isStandalone });
  } else if (isStandalone && phpstanOutcome !== 'success' && phpstanOutcome !== 'failure') {
    body += buildStandalonePhpstanSkipNotice({
      composerAuthConfigured,
      depsInstallOutcome,
      composerInstallLog,
      standalonePhpstanOptIn,
    });
  }

  if (toolCrashes.length > 0) {
    body += buildToolCrashNotice(toolCrashes);
  }

  if (audit.unavailable) {
    body += `:warning: Composer audit did not run: ${audit.reason || 'the advisory service was unavailable'}. ` +
      'This does not fail the check.\n\n';
  }

  if (audit.baselineUnavailable) {
    body += ':warning: Composer audit baseline against the base branch could not be computed' +
      `${audit.baselineReason ? `: ${audit.baselineReason}` : ''}. ` +
      'This does not fail the check.\n\n';
    const pending = Number(audit.nonBlockingAdvisoryCount || 0);
    if (pending > 0) {
      body += `Composer security advisories on this PR (not blocking because the base-branch baseline was unavailable): ${pending} advisor${pending === 1 ? 'y' : 'ies'}.\n\n`;
    }
  }

  const preexistingCount = Number(audit.preexistingAdvisoryCount || 0);
  if (preexistingCount > 0) {
    const packageCount = Number(audit.preexistingPackageCount || 0);
    body += 'Pre-existing Composer security advisories on base branch (not blocking, not introduced by this PR): ' +
      `${preexistingCount} advisor${preexistingCount === 1 ? 'y' : 'ies'} across ` +
      `${packageCount} package${packageCount === 1 ? '' : 's'}\n\n`;
  }

  if (Array.isArray(audit.abandoned) && audit.abandoned.length > 0) {
    body += 'Abandoned Composer packages (reported, not blocking):\n';
    body += audit.abandoned.map((entry) => `- ${entry}`).join('\n');
    body += '\n\n';
  }

  if (total === 0) {
    if (toolCrashes.length > 0) {
      body += 'Static analysis did not complete, so this run cannot report a clean result.\n';
      return body;
    }
    body += 'No static-analysis issues were found.\n';
    return body;
  }

  body += `Found **${total}** issue${total === 1 ? '' : 's'}.\n\n`;
  body += Object.entries(toolCounts)
    .map(([tool, count]) => `- **${tool}**: ${count}`)
    .join('\n');
  body += '\n\nSee the inline review comments and GitHub annotations for line-level details.\n';

  return body;
}

function formatReviewComment(finding) {
  const marker = '<!-- zynqa-static-analysis-inline -->';
  return `${marker}\n**${finding.tool}** (${finding.rule || 'Issue'})\n\n${finding.message}`;
}

async function githubRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub API ${response.status}: ${body}`);
  }

  if (response.status === 204) return null;
  return response.json();
}

async function paginate(url) {
  const items = [];
  let nextUrl = url;

  while (nextUrl) {
    const response = await fetch(nextUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`GitHub API ${response.status}: ${body}`);
    }

    items.push(...(await response.json()));
    const link = response.headers.get('link') || '';
    const match = link.match(/<([^>]+)>;\s*rel="next"/);
    nextUrl = match ? match[1] : null;
  }

  return items;
}

function parseChangedLinesFromPatch(patch) {
  const changedLines = new Set();
  if (!patch) {
    return changedLines;
  }

  const lines = patch.split('\n');
  let newLine = 0;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      newLine = Number(hunkMatch[1]);
      continue;
    }

    if (line.startsWith('+++') || line.startsWith('---')) {
      continue;
    }

    if (line.startsWith('+')) {
      changedLines.add(newLine);
      newLine += 1;
      continue;
    }

    if (line.startsWith('-')) {
      continue;
    }

    newLine += 1;
  }

  return changedLines;
}

async function fetchChangedLinesByPath() {
  const owner = process.env.REPO_OWNER;
  const repo = process.env.REPO_NAME;
  const pullNumber = process.env.PR_NUMBER;
  const files = await paginate(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/files?per_page=100`
  );

  const changedLinesByPath = new Map();
  for (const file of files) {
    const normalizedPath = normalizePath(file.filename);
    if (!normalizedPath) {
      continue;
    }

    changedLinesByPath.set(normalizedPath, parseChangedLinesFromPatch(file.patch || ''));
  }

  return changedLinesByPath;
}

function filterFindingsToChangedLines(findings, changedLinesByPath) {
  return findings.filter((finding) => {
    const changedLines = changedLinesByPath.get(finding.path);
    if (!changedLines) {
      return false;
    }

    if (changedLines.size === 0) {
      return false;
    }

    return changedLines.has(finding.line);
  });
}

async function upsertSummaryComment(body) {
  const owner = process.env.REPO_OWNER;
  const repo = process.env.REPO_NAME;
  const issueNumber = process.env.PR_NUMBER;
  const marker = '<!-- zynqa-static-analysis-summary -->';
  const comments = await githubRequest(
    `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/comments?per_page=100`
  );

  const existing = comments.find(
    (comment) =>
      comment.user?.type === 'Bot' &&
      typeof comment.body === 'string' &&
      comment.body.includes(marker)
  );

  if (existing) {
    await githubRequest(
      `https://api.github.com/repos/${owner}/${repo}/issues/comments/${existing.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      }
    );
    return;
  }

  await githubRequest(
    `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    }
  );
}

async function listReviewComments() {
  const owner = process.env.REPO_OWNER;
  const repo = process.env.REPO_NAME;
  const pullNumber = process.env.PR_NUMBER;
  return githubRequest(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/comments?per_page=100`
  );
}

async function deleteReviewComment(commentId) {
  const owner = process.env.REPO_OWNER;
  const repo = process.env.REPO_NAME;
  await githubRequest(
    `https://api.github.com/repos/${owner}/${repo}/pulls/comments/${commentId}`,
    { method: 'DELETE' }
  );
}

async function clearPreviousInlineComments() {
  const marker = '<!-- zynqa-static-analysis-inline -->';
  const comments = await listReviewComments();
  const previous = comments.filter(
    (comment) =>
      comment.user?.type === 'Bot' &&
      typeof comment.body === 'string' &&
      comment.body.includes(marker)
  );

  for (const comment of previous) {
    await deleteReviewComment(comment.id);
  }
}

async function postInlineComments(findings) {
  const owner = process.env.REPO_OWNER;
  const repo = process.env.REPO_NAME;
  const pullNumber = process.env.PR_NUMBER;
  const commitId = process.env.HEAD_SHA;
  const maxInlineComments = Number(process.env.MAX_INLINE_COMMENTS || 30);

  const reviewable = findings
    .filter((finding) => finding.path && finding.line)
    .slice(0, maxInlineComments);

  await clearPreviousInlineComments();

  let posted = 0;
  for (const finding of reviewable) {
    try {
      await githubRequest(
        `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/comments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: formatReviewComment(finding),
            commit_id: commitId,
            path: finding.path,
            line: finding.line,
            side: 'RIGHT',
          }),
        }
      );
      posted += 1;
    } catch (error) {
      console.warn(`Could not post inline comment for ${finding.path}:${finding.line}: ${error.message}`);
    }
  }

  return posted;
}

function setOutput(name, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  fs.appendFileSync(outputPath, `${name}=${value}\n`);
}

function reportHasContent(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  return fs.readFileSync(filePath, 'utf8').trim().length > 0;
}

function assembleStaticAnalysisReport(reportsDir, changedLinesByPath) {
  const audit = applyComposerAuditBaseline(
    parseComposerAudit(path.join(reportsDir, 'composer-audit.json')),
    reportsDir
  );
  const phpstanFindings = parsePhpstan(path.join(reportsDir, 'phpstan-report.json'));
  const phpcsFindings = parsePhpcs(path.join(reportsDir, 'phpcs-report.json'));
  const phpmdFindings = parsePhpmd(path.join(reportsDir, 'phpmd-report.xml'));
  const phpstanConfigErrors = phpstanFindings.filter((finding) => finding.configError);
  const findings = [
    ...filterFindingsToChangedLines(dedupeFindings([
      ...phpcsFindings,
      ...phpstanFindings.filter((finding) => !finding.configError),
      ...phpmdFindings,
    ]).filter((finding) => finding.path && finding.line), changedLinesByPath),
    // Config errors and lockfile advisories are not tied to a changed PHP line.
    ...phpstanConfigErrors,
    ...audit.findings,
  ];

  return {
    audit,
    findings,
    phpcsFindings,
    phpstanFindings,
    phpmdFindings,
    outputs: {
      total_findings: String(findings.length),
      has_findings: findings.length > 0 ? 'true' : 'false',
      phpcs_findings: String(findings.filter((finding) => finding.tool === 'PHPCS').length),
      phpstan_findings: String(findings.filter((finding) => finding.tool === 'PHPStan').length),
      phpmd_findings: String(findings.filter((finding) => finding.tool === 'PHPMD').length),
      phpcs_parsed_findings: String(phpcsFindings.length),
      phpstan_parsed_findings: String(phpstanFindings.length),
      phpmd_parsed_findings: String(phpmdFindings.length),
    },
  };
}

function toolExitFailsBackstop({ exitCode, parsedFindings, reportPresent }) {
  if (exitCode === undefined || exitCode === null || exitCode === '') {
    return false;
  }
  if (String(exitCode) === '0') {
    return false;
  }
  if (!reportPresent) {
    return true;
  }
  return Number(parsedFindings || 0) === 0;
}

async function main() {
  const reportsDir = process.env.STATIC_REPORTS_DIR || process.cwd();
  const depsInstallOutcome = process.env.DEPS_INSTALL_OUTCOME || '';
  const changedLinesByPath = await fetchChangedLinesByPath();
  const assembled = assembleStaticAnalysisReport(reportsDir, changedLinesByPath);
  const { findings, audit, outputs } = assembled;

  findings.forEach(emitAnnotation);
  const inlineCommentsPosted = await postInlineComments(findings);

  const toolCrashes = collectToolCrashes({
    reportsDir,
    exitCodes: {
      phpcs: process.env.PHPCS_EXIT_CODE,
      phpstan: process.env.PHPSTAN_EXIT_CODE,
      phpmd: process.env.PHPMD_EXIT_CODE,
    },
    parsedFindings: {
      phpcs: outputs.phpcs_parsed_findings,
      phpstan: outputs.phpstan_parsed_findings,
      phpmd: outputs.phpmd_parsed_findings,
    },
    logs: {
      phpcs: process.env.PHPCS_ERROR_LOG,
      phpstan: process.env.PHPSTAN_ERROR_LOG,
      phpmd: process.env.PHPMD_ERROR_LOG,
    },
  });
  const summary = buildSummary(findings, depsInstallOutcome, audit, {
    composerInstallLog: readComposerInstallLog(process.env.COMPOSER_INSTALL_LOG || ''),
    isStandaloneModuleRepo: process.env.IS_STANDALONE_MODULE_REPO || '',
    standalonePhpstanOptIn: process.env.STANDALONE_PHPSTAN_OPT_IN || '',
    composerAuthConfigured: process.env.COMPOSER_AUTH_CONFIGURED || '',
    phpstanOutcome: process.env.PHPSTAN_STEP_OUTCOME || '',
    toolCrashes,
  });
  await upsertSummaryComment(summary);

  for (const [name, value] of Object.entries(outputs)) {
    setOutput(name, value);
  }
  setOutput('inline_comments_posted', inlineCommentsPosted);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  decodeXml,
  parsePhpcs,
  parsePhpstan,
  parsePhpmd,
  parseComposerAudit,
  composerAdvisoryKey,
  applyComposerAuditBaseline,
  stripAnsiEscapeCodes,
  redactComposerSecrets,
  extractComposerError,
  composerErrorMentionsAllowPlugins,
  composerErrorLooksLikeAuthFailure,
  composerErrorLooksLikeVersionConflict,
  readComposerInstallLog,
  buildSummary,
  collectToolCrashes,
  extractToolErrorSnippet,
  assembleStaticAnalysisReport,
  toolExitFailsBackstop,
  reportHasContent,
  filterFindingsToChangedLines,
};
