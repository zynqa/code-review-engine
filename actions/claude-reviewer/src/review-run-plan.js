'use strict';

// Decide whether a pull_request event needs a full review or can reuse the
// latest completed run on the same head SHA. Heavy analysis is skipped only
// when that latest completed run succeeded; a later failure, cancel, or
// unfinished SHA forces a full review. Auto-merge still runs for ready_for_review.

const WORKFLOW_RUNS_PAGE_SIZE = 100;
const MAX_WORKFLOW_RUN_PAGES = 10;

function parseBoolean(value) {
  return String(value ?? '').trim().toLowerCase() === 'true';
}

function parseChanges(raw) {
  if (raw == null || raw === '' || raw === 'null') {
    return {};
  }

  if (typeof raw === 'object') {
    return raw;
  }

  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function baseChanged(changes) {
  return Boolean(changes && changes.base);
}

function titleOrBodyChanged(changes) {
  return Boolean(changes && (changes.title || changes.body));
}

function planReviewRun({
  action,
  changes,
  isDraft = false,
  previousSuccess = false,
  enablePrValidation = false,
  runAttempt = 1,
} = {}) {
  const eventAction = String(action || '').trim();
  const parsedChanges = parseChanges(changes);
  const attempt = Number(runAttempt) || 1;
  const shaAlreadyPassed = previousSuccess === true && attempt <= 1;
  const conventionsEnabled = enablePrValidation === true;

  let runHeavy = true;
  let runPrValidation = conventionsEnabled;
  let heavyAlreadyPassed = false;
  let reason = 'full review';

  if (shaAlreadyPassed && eventAction === 'edited' && !baseChanged(parsedChanges)) {
    runHeavy = false;
    heavyAlreadyPassed = true;
    runPrValidation = conventionsEnabled && (
      titleOrBodyChanged(parsedChanges) || Object.keys(parsedChanges).length === 0
    );
    reason = runPrValidation
      ? 'edited without a base-branch change; re-running PR conventions on an already reviewed SHA'
      : 'edited without a base-branch change; head SHA already passed';
  } else if (
    shaAlreadyPassed &&
    (eventAction === 'ready_for_review' || eventAction === 'reopened')
  ) {
    runHeavy = false;
    heavyAlreadyPassed = true;
    runPrValidation = false;
    reason = `${eventAction} on a head SHA that already passed review`;
  } else if (eventAction === 'edited' && baseChanged(parsedChanges)) {
    reason = 'edited changed the base branch; re-running the full review';
  } else if (
    (eventAction === 'ready_for_review' || eventAction === 'reopened' || eventAction === 'edited') &&
    !shaAlreadyPassed
  ) {
    reason = `${eventAction} on a head SHA that has not passed yet`;
  } else if (attempt > 1) {
    reason = 're-run attempt; executing the full review';
  }

  return {
    runPrValidation,
    runContentPolicy: runHeavy,
    runHeavy,
    runAutoMerge: isDraft !== true,
    heavyAlreadyPassed,
    previousSuccess: shaAlreadyPassed,
    reason,
  };
}

function isCompletedPriorReviewRun(run, { currentRunId, workflowName }) {
  if (!run || typeof run !== 'object') {
    return false;
  }

  if (String(run.id) === String(currentRunId)) {
    return false;
  }

  if (run.event && run.event !== 'pull_request') {
    return false;
  }

  if (workflowName && run.name && run.name !== workflowName) {
    return false;
  }

  if (run.status && run.status !== 'completed') {
    return false;
  }

  return Boolean(run.conclusion);
}

function isSuccessfulPriorReviewRun(run, { currentRunId, workflowName }) {
  return isCompletedPriorReviewRun(run, { currentRunId, workflowName })
    && run.conclusion === 'success';
}

function compareReviewRunsNewestFirst(left, right) {
  const leftRunNumber = Number(left?.run_number);
  const rightRunNumber = Number(right?.run_number);
  if (Number.isFinite(leftRunNumber) && Number.isFinite(rightRunNumber) && leftRunNumber !== rightRunNumber) {
    return rightRunNumber - leftRunNumber;
  }

  const leftCreated = Date.parse(left?.created_at || '') || 0;
  const rightCreated = Date.parse(right?.created_at || '') || 0;
  if (leftCreated !== rightCreated) {
    return rightCreated - leftCreated;
  }

  return (Number(right?.id) || 0) - (Number(left?.id) || 0);
}

function latestCompletedPriorReviewRun(runs, match) {
  const completed = (Array.isArray(runs) ? runs : [])
    .filter((run) => isCompletedPriorReviewRun(run, match))
    .sort(compareReviewRunsNewestFirst);

  return completed[0] || null;
}

async function githubRequest(url, token) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub API ${response.status}: ${body}`);
  }

  return {
    data: await response.json(),
    link: response.headers.get('link') || '',
  };
}

function nextPageUrl(linkHeader) {
  const match = String(linkHeader || '').match(/<([^>]+)>;\s*rel="next"/);
  return match ? match[1] : '';
}

async function findPreviousSuccessfulReview({
  token,
  owner,
  repo,
  headSha,
  currentRunId,
  workflowName,
  request = githubRequest,
} = {}) {
  if (!token || !owner || !repo || !headSha) {
    return false;
  }

  let url = `https://api.github.com/repos/${owner}/${repo}/actions/runs?head_sha=${encodeURIComponent(headSha)}&event=pull_request&per_page=${WORKFLOW_RUNS_PAGE_SIZE}`;
  const matchingRuns = [];
  const match = { currentRunId, workflowName };

  for (let page = 0; page < MAX_WORKFLOW_RUN_PAGES && url; page += 1) {
    const { data, link } = await request(url, token);
    const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    matchingRuns.push(...runs);
    url = nextPageUrl(link);
    if (page === MAX_WORKFLOW_RUN_PAGES - 1 && url) {
      // An unseen later page could hold a newer failure or cancel. Fail closed.
      return false;
    }
  }

  const latest = latestCompletedPriorReviewRun(matchingRuns, match);
  return Boolean(latest && latest.conclusion === 'success');
}

function writeOutputs(plan, outputPath = process.env.GITHUB_OUTPUT) {
  const lines = [
    `run_pr_validation=${plan.runPrValidation ? 'true' : 'false'}`,
    `run_content_policy=${plan.runContentPolicy ? 'true' : 'false'}`,
    `run_heavy=${plan.runHeavy ? 'true' : 'false'}`,
    `run_auto_merge=${plan.runAutoMerge ? 'true' : 'false'}`,
    `heavy_already_passed=${plan.heavyAlreadyPassed ? 'true' : 'false'}`,
    `previous_success=${plan.previousSuccess ? 'true' : 'false'}`,
    `reason=${plan.reason}`,
  ];

  if (outputPath) {
    require('node:fs').appendFileSync(outputPath, `${lines.join('\n')}\n`);
  }

  return lines;
}

async function main() {
  const action = process.env.EVENT_ACTION || '';
  const changes = parseChanges(process.env.EVENT_CHANGES);
  const isDraft = parseBoolean(process.env.PR_DRAFT);
  const enablePrValidation = parseBoolean(process.env.ENABLE_PR_VALIDATION);
  const runAttempt = Number(process.env.RUN_ATTEMPT || '1') || 1;
  const headSha = process.env.HEAD_SHA || '';

  let previousSuccess = false;
  if (runAttempt <= 1 && headSha) {
    try {
      previousSuccess = await findPreviousSuccessfulReview({
        token: process.env.GITHUB_TOKEN,
        owner: process.env.REPO_OWNER,
        repo: process.env.REPO_NAME,
        headSha,
        currentRunId: process.env.CURRENT_RUN_ID,
        workflowName: process.env.WORKFLOW_NAME,
      });
    } catch (error) {
      console.log(`Could not verify a previous successful review for ${headSha}: ${error.message}`);
      previousSuccess = false;
    }
  }

  const plan = planReviewRun({
    action,
    changes,
    isDraft,
    previousSuccess,
    enablePrValidation,
    runAttempt,
  });

  writeOutputs(plan);
  console.log(`Review plan: ${plan.reason}`);
  console.log(`run_pr_validation=${plan.runPrValidation}`);
  console.log(`run_content_policy=${plan.runContentPolicy}`);
  console.log(`run_heavy=${plan.runHeavy}`);
  console.log(`run_auto_merge=${plan.runAutoMerge}`);
  console.log(`heavy_already_passed=${plan.heavyAlreadyPassed}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  parseBoolean,
  parseChanges,
  baseChanged,
  titleOrBodyChanged,
  planReviewRun,
  isCompletedPriorReviewRun,
  isSuccessfulPriorReviewRun,
  compareReviewRunsNewestFirst,
  latestCompletedPriorReviewRun,
  findPreviousSuccessfulReview,
  writeOutputs,
};
