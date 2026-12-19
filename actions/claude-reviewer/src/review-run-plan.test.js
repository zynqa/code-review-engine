const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  parseChanges,
  planReviewRun,
  isSuccessfulPriorReviewRun,
  findPreviousSuccessfulReview,
  writeOutputs,
} = require('./review-run-plan');

function reviewWorkflow() {
  return fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/review.yml'),
    'utf8'
  );
}

test('opened and synchronize always run the full review', () => {
  for (const action of ['opened', 'synchronize']) {
    const plan = planReviewRun({
      action,
      previousSuccess: true,
      enablePrValidation: true,
    });
    assert.equal(plan.runHeavy, true);
    assert.equal(plan.runPrValidation, true);
    assert.equal(plan.heavyAlreadyPassed, false);
    assert.equal(plan.runAutoMerge, true);
  }
});

test('ready_for_review skips heavy checks only when the head SHA already passed', () => {
  const skipped = planReviewRun({
    action: 'ready_for_review',
    previousSuccess: true,
    enablePrValidation: true,
    isDraft: false,
  });
  assert.equal(skipped.runHeavy, false);
  assert.equal(skipped.runPrValidation, false);
  assert.equal(skipped.runContentPolicy, false);
  assert.equal(skipped.heavyAlreadyPassed, true);
  assert.equal(skipped.runAutoMerge, true);

  const full = planReviewRun({
    action: 'ready_for_review',
    previousSuccess: false,
    enablePrValidation: true,
  });
  assert.equal(full.runHeavy, true);
  assert.equal(full.runPrValidation, true);
  assert.equal(full.heavyAlreadyPassed, false);
  assert.equal(full.runAutoMerge, true);
});

test('ready_for_review still plans auto-merge when the pull request is no longer a draft', () => {
  const plan = planReviewRun({
    action: 'ready_for_review',
    previousSuccess: true,
    isDraft: false,
  });
  assert.equal(plan.runAutoMerge, true);
  assert.equal(plan.runHeavy, false);
});

test('draft pull requests do not plan auto-merge', () => {
  const plan = planReviewRun({
    action: 'opened',
    isDraft: true,
    enablePrValidation: true,
  });
  assert.equal(plan.runHeavy, true);
  assert.equal(plan.runAutoMerge, false);
});

test('edited without a base change skips heavy checks after a successful SHA review', () => {
  const titleOnly = planReviewRun({
    action: 'edited',
    changes: { title: { from: 'Old title' } },
    previousSuccess: true,
    enablePrValidation: true,
  });
  assert.equal(titleOnly.runHeavy, false);
  assert.equal(titleOnly.runPrValidation, true);
  assert.equal(titleOnly.heavyAlreadyPassed, true);
  assert.equal(titleOnly.runAutoMerge, true);

  const bodyOnly = planReviewRun({
    action: 'edited',
    changes: { body: { from: 'Old body' } },
    previousSuccess: true,
    enablePrValidation: true,
  });
  assert.equal(bodyOnly.runPrValidation, true);
  assert.equal(bodyOnly.runHeavy, false);

  const neither = planReviewRun({
    action: 'edited',
    changes: {},
    previousSuccess: true,
    enablePrValidation: true,
  });
  assert.equal(neither.runHeavy, false);
  assert.equal(neither.runPrValidation, true);
});

test('edited skips PR conventions when they are disabled', () => {
  const plan = planReviewRun({
    action: 'edited',
    changes: { title: { from: 'Old title' } },
    previousSuccess: true,
    enablePrValidation: false,
  });
  assert.equal(plan.runPrValidation, false);
  assert.equal(plan.runHeavy, false);
});

test('edited re-runs the full review when the base branch changed or the SHA has not passed', () => {
  const baseChanged = planReviewRun({
    action: 'edited',
    changes: { base: { ref: { from: 'main' }, sha: { from: 'abc' } } },
    previousSuccess: true,
    enablePrValidation: true,
  });
  assert.equal(baseChanged.runHeavy, true);
  assert.equal(baseChanged.runPrValidation, true);
  assert.equal(baseChanged.heavyAlreadyPassed, false);

  const notPassed = planReviewRun({
    action: 'edited',
    changes: { title: { from: 'Old title' } },
    previousSuccess: false,
    enablePrValidation: true,
  });
  assert.equal(notPassed.runHeavy, true);
  assert.equal(notPassed.heavyAlreadyPassed, false);
});

test('reopened skips heavy checks only after the head SHA already passed', () => {
  const skipped = planReviewRun({
    action: 'reopened',
    previousSuccess: true,
    enablePrValidation: true,
  });
  assert.equal(skipped.runHeavy, false);
  assert.equal(skipped.runAutoMerge, true);

  const full = planReviewRun({
    action: 'reopened',
    previousSuccess: false,
    enablePrValidation: true,
  });
  assert.equal(full.runHeavy, true);
});

test('a re-run attempt ignores previous success and executes the full review', () => {
  const plan = planReviewRun({
    action: 'ready_for_review',
    previousSuccess: true,
    enablePrValidation: true,
    runAttempt: 2,
  });
  assert.equal(plan.runHeavy, true);
  assert.equal(plan.previousSuccess, false);
  assert.equal(plan.heavyAlreadyPassed, false);
});

test('parseChanges accepts GitHub toJSON payloads and invalid values', () => {
  assert.deepEqual(parseChanges('{"title":{"from":"A"}}'), { title: { from: 'A' } });
  assert.deepEqual(parseChanges('null'), {});
  assert.deepEqual(parseChanges(''), {});
  assert.deepEqual(parseChanges('not-json'), {});
});

test('previous success ignores the current run, other workflows, and failed conclusions', () => {
  const current = { currentRunId: 22, workflowName: 'Code Review' };
  assert.equal(isSuccessfulPriorReviewRun({
    id: 11,
    name: 'Code Review',
    event: 'pull_request',
    conclusion: 'success',
  }, current), true);
  assert.equal(isSuccessfulPriorReviewRun({
    id: 22,
    name: 'Code Review',
    event: 'pull_request',
    conclusion: 'success',
  }, current), false);
  assert.equal(isSuccessfulPriorReviewRun({
    id: 11,
    name: 'Unit Tests',
    event: 'pull_request',
    conclusion: 'success',
  }, current), false);
  assert.equal(isSuccessfulPriorReviewRun({
    id: 11,
    name: 'Code Review',
    event: 'pull_request',
    conclusion: 'failure',
  }, current), false);
  assert.equal(isSuccessfulPriorReviewRun({
    id: 11,
    name: 'Code Review',
    event: 'pull_request',
    conclusion: 'cancelled',
  }, current), false);
});

function reviewRun(overrides = {}) {
  return {
    id: 1,
    run_number: 1,
    created_at: '2026-12-19T10:00:00Z',
    name: 'Code Review',
    event: 'pull_request',
    status: 'completed',
    conclusion: 'success',
    ...overrides,
  };
}

async function previousSuccessFromRuns(pages) {
  let pageIndex = 0;
  return findPreviousSuccessfulReview({
    token: 'token',
    owner: 'zynqa',
    repo: 'datapowertools',
    headSha: 'abc123',
    currentRunId: 99,
    workflowName: 'Code Review',
    request: async () => {
      const page = pages[pageIndex] || { workflow_runs: [], link: '' };
      pageIndex += 1;
      return {
        data: { workflow_runs: page.workflow_runs },
        link: page.link || '',
      };
    },
  });
}

test('findPreviousSuccessfulReview paginates workflow runs for the head SHA', async () => {
  const requests = [];
  const found = await findPreviousSuccessfulReview({
    token: 'token',
    owner: 'zynqa',
    repo: 'datapowertools',
    headSha: 'abc123',
    currentRunId: 99,
    workflowName: 'Code Review',
    request: async (url) => {
      requests.push(url);
      if (requests.length === 1) {
        return {
          data: {
            workflow_runs: [
              reviewRun({ id: 99, run_number: 3, conclusion: 'success' }),
              reviewRun({ id: 50, run_number: 2, conclusion: 'failure' }),
            ],
          },
          link: '<https://api.github.com/repos/zynqa/datapowertools/actions/runs?page=2>; rel="next"',
        };
      }

      return {
        data: {
          workflow_runs: [
            reviewRun({ id: 40, run_number: 1, conclusion: 'success' }),
          ],
        },
        link: '',
      };
    },
  });

  assert.equal(found, false);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /head_sha=abc123/);
});

test('findPreviousSuccessfulReview returns false when no prior successful review exists', async () => {
  const found = await findPreviousSuccessfulReview({
    token: 'token',
    owner: 'zynqa',
    repo: 'datapowertools',
    headSha: 'abc123',
    currentRunId: 99,
    workflowName: 'Code Review',
    request: async () => ({
      data: { workflow_runs: [] },
      link: '',
    }),
  });
  assert.equal(found, false);
});

test('older success and newer failure on the same SHA force a full ready_for_review', async () => {
  const previousSuccess = await previousSuccessFromRuns([{
    workflow_runs: [
      reviewRun({ id: 10, run_number: 1, created_at: '2026-12-19T10:00:00Z', conclusion: 'success' }),
      reviewRun({ id: 20, run_number: 2, created_at: '2026-12-19T11:00:00Z', conclusion: 'failure' }),
    ],
  }]);
  const plan = planReviewRun({
    action: 'ready_for_review',
    previousSuccess,
    enablePrValidation: true,
  });

  assert.equal(previousSuccess, false);
  assert.equal(plan.runHeavy, true);
  assert.equal(plan.runPrValidation, true);
  assert.equal(plan.heavyAlreadyPassed, false);
});

test('older success and newer failure on the same SHA force a full reopened review', async () => {
  const previousSuccess = await previousSuccessFromRuns([{
    workflow_runs: [
      reviewRun({ id: 10, run_number: 1, conclusion: 'success' }),
      reviewRun({ id: 20, run_number: 2, conclusion: 'failure' }),
    ],
  }]);
  const plan = planReviewRun({
    action: 'reopened',
    previousSuccess,
    enablePrValidation: true,
  });

  assert.equal(previousSuccess, false);
  assert.equal(plan.runHeavy, true);
  assert.equal(plan.runPrValidation, true);
  assert.equal(plan.heavyAlreadyPassed, false);
});

test('older success and newer cancelled run on the same SHA force a full ready_for_review', async () => {
  const previousSuccess = await previousSuccessFromRuns([{
    workflow_runs: [
      reviewRun({ id: 10, run_number: 1, conclusion: 'success' }),
      reviewRun({ id: 20, run_number: 2, conclusion: 'cancelled' }),
    ],
  }]);
  const plan = planReviewRun({
    action: 'ready_for_review',
    previousSuccess,
    enablePrValidation: true,
  });

  assert.equal(previousSuccess, false);
  assert.equal(plan.runHeavy, true);
  assert.equal(plan.runPrValidation, true);
  assert.equal(plan.heavyAlreadyPassed, false);
});

test('older failure and newer success on the same SHA skip heavy checks on ready_for_review', async () => {
  const previousSuccess = await previousSuccessFromRuns([{
    workflow_runs: [
      reviewRun({ id: 10, run_number: 1, conclusion: 'failure' }),
      reviewRun({ id: 20, run_number: 2, conclusion: 'success' }),
    ],
  }]);
  const plan = planReviewRun({
    action: 'ready_for_review',
    previousSuccess,
    enablePrValidation: true,
  });

  assert.equal(previousSuccess, true);
  assert.equal(plan.runHeavy, false);
  assert.equal(plan.heavyAlreadyPassed, true);
  assert.equal(plan.runAutoMerge, true);
});

test('out-of-order and paginated runs still select the latest completed run', async () => {
  const previousSuccess = await previousSuccessFromRuns([
    {
      workflow_runs: [
        reviewRun({ id: 40, run_number: 1, created_at: '2026-12-19T10:00:00Z', conclusion: 'success' }),
        reviewRun({ id: 99, run_number: 4, created_at: '2026-12-19T13:00:00Z', status: 'in_progress', conclusion: null }),
      ],
      link: '<https://api.github.com/repos/zynqa/datapowertools/actions/runs?page=2>; rel="next"',
    },
    {
      workflow_runs: [
        reviewRun({ id: 70, run_number: 3, created_at: '2026-12-19T12:00:00Z', conclusion: 'failure' }),
        reviewRun({ id: 55, run_number: 2, created_at: '2026-12-19T11:00:00Z', conclusion: 'success' }),
      ],
    },
  ]);
  const plan = planReviewRun({
    action: 'ready_for_review',
    previousSuccess,
    enablePrValidation: true,
  });

  assert.equal(previousSuccess, false);
  assert.equal(plan.runHeavy, true);
  assert.equal(plan.heavyAlreadyPassed, false);
});

test('writeOutputs records the plan for later workflow steps', () => {
  const outputPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'review-plan-')), 'outputs');
  writeOutputs({
    runPrValidation: true,
    runContentPolicy: false,
    runHeavy: false,
    runAutoMerge: true,
    heavyAlreadyPassed: true,
    previousSuccess: true,
    reason: 'ready_for_review on a head SHA that already passed review',
  }, outputPath);

  const written = fs.readFileSync(outputPath, 'utf8');
  assert.match(written, /^run_pr_validation=true$/m);
  assert.match(written, /^run_heavy=false$/m);
  assert.match(written, /^run_auto_merge=true$/m);
  assert.match(written, /^heavy_already_passed=true$/m);
});

test('review workflow consolidates jobs, cancels superseded runs, and plans same-SHA skips', () => {
  const workflow = reviewWorkflow();
  assert.match(workflow, /concurrency:\n\s+group: review-engine-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}\n\s+cancel-in-progress: true/);
  assert.equal([...workflow.matchAll(/\n  [a-z0-9-]+:\n    name:/g)].length, 1);
  assert.match(workflow, /\n  review:\n    name: Code Review\n/);
  assert.doesNotMatch(workflow, /\n  pr-validation:\n/);
  assert.doesNotMatch(workflow, /\n  static-analysis:\n/);
  assert.doesNotMatch(workflow, /\n  auto-merge-gate:\n/);
  assert.match(workflow, /review-run-plan\.js/);
  assert.match(workflow, /steps\.plan\.outputs\.run_heavy == 'true'/);
  assert.match(workflow, /steps\.plan\.outputs\.heavy_already_passed == 'true'/);
  assert.match(workflow, /github\.event\.pull_request\.draft != true/);
  assert.match(workflow, /actions: read/);
  assert.doesNotMatch(workflow, /checks: read/);
});
