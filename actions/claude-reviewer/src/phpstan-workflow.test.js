const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function reviewWorkflow() {
  return fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/review.yml'),
    'utf8'
  );
}

function stepBlock(workflow, stepName) {
  const start = workflow.indexOf(`- name: ${stepName}`);
  assert.notEqual(start, -1, `missing step ${stepName}`);
  const next = workflow.indexOf('\n      - name: ', start + 1);
  return next === -1 ? workflow.slice(start) : workflow.slice(start, next);
}

test('Magento analysis with global phpstan-magento uses the global PHPStan binary', () => {
  const phpstan = stepBlock(reviewWorkflow(), 'PHPStan');

  assert.match(phpstan, /GLOBAL_PHPSTAN="\$\{GLOBAL_COMPOSER_HOME\}\/vendor\/bin\/phpstan"/);
  assert.match(phpstan, /bitexpert\/phpstan-magento\/extension\.neon/);
  assert.match(phpstan, /PHPSTAN_BIN="\$GLOBAL_PHPSTAN"/);
  assert.match(phpstan, /using_global_phpstan=1/);
  assert.match(phpstan, /Using global PHPStan \(\$PHPSTAN_BIN\) with the Magento extension/);

  const magentoBranch = phpstan.slice(phpstan.indexOf('elif [ -f vendor/magento/framework/composer.json ]'));
  assert.match(magentoBranch, /PHPSTAN_BIN="\$GLOBAL_PHPSTAN"/);
  assert.doesNotMatch(
    magentoBranch.slice(0, magentoBranch.indexOf('autoload_args=()')),
    /PHPSTAN_BIN="vendor\/bin\/phpstan"/
  );
});

test('Magento global PHPStan still loads the project Composer autoloader', () => {
  const phpstan = stepBlock(reviewWorkflow(), 'PHPStan');

  assert.match(phpstan, /bootstrapFiles:/);
  assert.match(phpstan, /\$\{GITHUB_WORKSPACE\}\/vendor\/autoload\.php/);
  assert.match(phpstan, /autoload_args=\(-a "\$\{GITHUB_WORKSPACE\}\/vendor\/autoload\.php"\)/);
  assert.match(phpstan, /"\$\{autoload_args\[@\]\}"/);
  assert.match(phpstan, /using_global_phpstan" = "1" \] && \[ -f vendor\/autoload\.php \]/);
});

test('Laravel with a project phpstan.neon still prefers vendor/bin/phpstan', () => {
  const phpstan = stepBlock(reviewWorkflow(), 'PHPStan');
  const laravelBranch = phpstan.slice(
    phpstan.indexOf('if [ "${{ inputs.stack }}" = "laravel" ]'),
    phpstan.indexOf('elif [ -f vendor/magento/framework/composer.json ]')
  );

  assert.match(phpstan, /if \[ -x vendor\/bin\/phpstan \]; then/);
  assert.match(phpstan, /PHPSTAN_BIN="vendor\/bin\/phpstan"/);
  assert.match(laravelBranch, /--configuration="\$config"/);
  assert.match(laravelBranch, /prepare-laravel-phpstan\.sh/);
  assert.match(laravelBranch, /larastan_action" = "inject"/);
  assert.match(laravelBranch, /PHPSTAN_BIN="\$GLOBAL_PHPSTAN"/);
  assert.doesNotMatch(laravelBranch, /bitexpert\/phpstan-magento/);
});

test('static-analysis report step receives tool exit codes and stderr logs', () => {
  const workflow = reviewWorkflow();
  const phpcs = stepBlock(workflow, 'PHP_CodeSniffer');
  const phpstan = stepBlock(workflow, 'PHPStan');
  const phpmd = stepBlock(workflow, 'PHP Mess Detector');
  const report = stepBlock(workflow, 'Publish static-analysis findings');

  assert.match(phpcs, /2> phpcs\.err/);
  assert.match(phpstan, /2> phpstan\.err/);
  assert.match(phpmd, /phpmd\.err/);
  assert.match(report, /PHPCS_EXIT_CODE: \$\{\{ steps\.phpcs\.outputs\.exit_code \}\}/);
  assert.match(report, /PHPSTAN_EXIT_CODE: \$\{\{ steps\.phpstan\.outputs\.exit_code \}\}/);
  assert.match(report, /PHPMD_EXIT_CODE: \$\{\{ steps\.phpmd\.outputs\.exit_code \}\}/);
  assert.match(report, /PHPCS_ERROR_LOG: \$\{\{ github\.workspace \}\}\/phpcs\.err/);
  assert.match(report, /PHPSTAN_ERROR_LOG: \$\{\{ github\.workspace \}\}\/phpstan\.err/);
  assert.match(report, /PHPMD_ERROR_LOG: \$\{\{ github\.workspace \}\}\/phpmd\.err/);
});
