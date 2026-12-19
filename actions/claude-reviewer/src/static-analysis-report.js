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

function parseComposerAudit(reportPath) {
  const empty = { findings: [], abandoned: [], unavailable: false, reason: '' };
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
    return {
      findings: [],
      abandoned: [],
      unavailable: true,
      reason: 'Composer audit output was not valid JSON.',
    };
  }

  if (!report || report.unavailable) {
    return {
      findings: [],
      abandoned: [],
      unavailable: true,
      reason: (report && report.reason) || 'Composer audit was unavailable.',
    };
  }

  const findings = [];
  const advisories = report.advisories && typeof report.advisories === 'object' ? report.advisories : {};
  for (const [packageName, entries] of Object.entries(advisories)) {
    const list = Array.isArray(entries) ? entries : [];
    for (const advisory of list) {
      const title = advisory.title || 'Security advisory';
      const cve = advisory.cve ? ` ${advisory.cve}` : '';
      const severity = advisory.severity ? ` [${advisory.severity}]` : '';
      const link = advisory.link ? ` ${advisory.link}` : '';
      findings.push({
        tool: 'Composer Audit',
        path: 'composer.lock',
        line: 1,
        message: `${packageName}: ${title}${cve}${severity}.${link}`.replace(/\.\s*$/, '.'),
        rule: advisory.advisoryId || advisory.cve || 'Security advisory',
        level: 'error',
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

  return { findings, abandoned, unavailable: false, reason: '' };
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

function buildSummary(findings, depsInstallOutcome, audit = {}) {
  const toolCounts = countByTool(findings);
  const total = findings.length;
  const marker = '<!-- zynqa-static-analysis-summary -->';

  let body = `${marker}\n## Static Analysis Summary\n\n`;

  if (depsInstallOutcome === 'failure') {
    body += ':warning: Static analysis could not complete because the dependency install step failed. ' +
      'Check the workflow logs for details. This commonly happens when a `require-dev` package ' +
      'includes a Composer plugin that is not in `config.allow-plugins`.\n';
    return body;
  }

  if (audit.unavailable) {
    body += `:warning: Composer audit did not run: ${audit.reason || 'the advisory service was unavailable'}. ` +
      'This does not fail the check.\n\n';
  }

  if (Array.isArray(audit.abandoned) && audit.abandoned.length > 0) {
    body += 'Abandoned Composer packages (reported, not blocking):\n';
    body += audit.abandoned.map((entry) => `- ${entry}`).join('\n');
    body += '\n\n';
  }

  if (total === 0) {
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
  if (!fs.existsSync(filePath)) return false;
  return fs.readFileSync(filePath, 'utf8').trim().length > 0;
}

function assembleStaticAnalysisReport(reportsDir, changedLinesByPath) {
  const audit = parseComposerAudit(path.join(reportsDir, 'composer-audit.json'));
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

  const summary = buildSummary(findings, depsInstallOutcome, audit);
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
  buildSummary,
  assembleStaticAnalysisReport,
  toolExitFailsBackstop,
  reportHasContent,
  filterFindingsToChangedLines,
};
