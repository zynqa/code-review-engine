<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Files;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;

class ForbiddenRuntimeFunctionsSniff implements Sniff
{
    /**
     * Public so a ruleset can override the list per stack. The defaults below are the
     * Magento wording; phpcs/Laravel/ruleset.xml replaces them with Laravel equivalents.
     *
     * @var array<string, string>
     */
    public $forbiddenFunctions = [
        'error_log' => 'Use PSR-3 or Magento logging services instead of error_log().',
        'eval' => 'Do not execute dynamic PHP code with eval().',
        'file_put_contents' => 'Use Magento filesystem abstractions instead of file_put_contents().',
        'ini_set' => 'Do not mutate PHP runtime configuration from module code.',
        'mail' => 'Use Magento mail transport instead of mail().',
        'print_r' => 'Do not leave print_r() debugging calls in committed code.',
        'session_start' => 'Use Magento session services instead of calling session_start().',
        'set_time_limit' => 'Do not change script execution limits from module code.',
        'sleep' => 'Do not block execution with sleep() in production code.',
        'utf8_encode' => 'Avoid utf8_encode(); use framework-safe encoding handling instead.',
        'var_dump' => 'Do not leave var_dump() debugging calls in committed code.',
    ];

    public function register()
    {
        $tokens = [T_STRING, T_EXIT, T_EVAL, T_VARIABLE, T_NAME_FULLY_QUALIFIED, T_NAME_QUALIFIED];
        if (defined('T_NAME_RELATIVE')) {
            $tokens[] = T_NAME_RELATIVE;
        }

        return $tokens;
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        $tokens = $phpcsFile->getTokens();
        $token = $tokens[$stackPtr];
        $previous = $phpcsFile->findPrevious(T_WHITESPACE, $stackPtr - 1, null, true);
        if ($previous !== false && $tokens[$previous]['content'] === '@') {
            $phpcsFile->addError(
                'Do not suppress errors with @; handle the failure explicitly.',
                $previous,
                'SilencedError'
            );
        }

        if ($token['code'] === T_EXIT) {
            $phpcsFile->addError(
                'Do not terminate execution with exit/die in module code.',
                $stackPtr,
                'ExitOrDie'
            );
            return;
        }

        if ($token['code'] === T_EVAL) {
            if (isset($this->forbiddenFunctions['eval'])) {
                $phpcsFile->addError(
                    $this->forbiddenFunctions['eval'],
                    $stackPtr,
                    'ForbiddenFunction'
                );
            }
            return;
        }

        if ($token['code'] === T_VARIABLE) {
            return;
        }

        $functionName = strtolower(ltrim($token['content'], '\\'));
        $separator = strrpos($functionName, '\\');
        if ($separator !== false) {
            $functionName = substr($functionName, $separator + 1);
        }

        if (!isset($this->forbiddenFunctions[$functionName])) {
            return;
        }

        if ($previous !== false && $this->isCallQualifier($tokens[$previous]['code'])) {
            return;
        }

        $next = $phpcsFile->findNext(T_WHITESPACE, $stackPtr + 1, null, true);
        if ($next === false || $tokens[$next]['code'] !== T_OPEN_PARENTHESIS) {
            return;
        }

        $phpcsFile->addError(
            $this->forbiddenFunctions[$functionName],
            $stackPtr,
            'ForbiddenFunction'
        );
    }

    /**
     * @param int|string $code
     */
    private function isCallQualifier($code): bool
    {
        $qualifiers = [T_OBJECT_OPERATOR, T_DOUBLE_COLON, T_FUNCTION];
        if (defined('T_NULLSAFE_OBJECT_OPERATOR')) {
            $qualifiers[] = T_NULLSAFE_OBJECT_OPERATOR;
        }

        return in_array($code, $qualifiers, true);
    }
}
