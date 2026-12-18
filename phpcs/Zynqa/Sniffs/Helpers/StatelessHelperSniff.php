<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Helpers;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use PHP_CodeSniffer\Util\Tokens;

class StatelessHelperSniff implements Sniff
{
    /**
     * Path segments that mark test code, which may legitimately live under a Helper directory
     * (for example Test/Unit/Helper/DataTest.php) and is not subject to this rule.
     */
    private const TEST_PATH_SEGMENTS = [
        'test',
        'tests',
    ];

    /**
     * Modifiers that turn a constructor parameter into a promoted property.
     */
    private const PROMOTION_MODIFIERS = [
        T_PUBLIC,
        T_PROTECTED,
        T_PRIVATE,
        T_READONLY,
    ];

    public function register()
    {
        return [T_CLASS];
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        $fileName = str_replace('\\', '/', $phpcsFile->getFilename());
        if (strpos($fileName, '/Helper/') === false) {
            return;
        }

        if ($this->isTestFile($fileName)) {
            return;
        }

        $tokens = $phpcsFile->getTokens();
        $class = $tokens[$stackPtr];
        if (empty($class['scope_opener']) || empty($class['scope_closer'])) {
            return;
        }

        for ($ptr = $class['scope_opener'] + 1; $ptr < $class['scope_closer']; $ptr++) {
            if ($tokens[$ptr]['code'] !== T_VARIABLE) {
                continue;
            }

            $conditions = $tokens[$ptr]['conditions'] ?? [];
            if (!isset($conditions[$stackPtr])) {
                continue;
            }

            if ($this->isInsideFunctionScope($conditions)) {
                continue;
            }

            // Method and constructor parameters sit in the class scope but are not instance
            // state. Only constructor-promoted parameters declare a property.
            if ($this->isParameter($phpcsFile, $ptr) && !$this->isPromotedParameter($phpcsFile, $ptr)) {
                continue;
            }

            $phpcsFile->addError(
                'Helper classes must be stateless; move instance state out of helper classes.',
                $ptr,
                'StatefulHelperProperty'
            );
        }
    }

    private function isInsideFunctionScope(array $conditions)
    {
        foreach ($conditions as $code) {
            if (in_array($code, [T_FUNCTION, T_CLOSURE, T_FN], true)) {
                return true;
            }
        }

        return false;
    }

    private function isTestFile($fileName)
    {
        $segments = explode('/', strtolower($fileName));
        array_pop($segments);

        foreach ($segments as $segment) {
            if (in_array($segment, self::TEST_PATH_SEGMENTS, true)) {
                return true;
            }
        }

        return false;
    }

    /**
     * A variable is a parameter when its innermost parenthesis belongs to a function declaration.
     */
    private function isParameter(File $phpcsFile, $ptr)
    {
        return $this->getFunctionForParameter($phpcsFile, $ptr) !== false;
    }

    private function getFunctionForParameter(File $phpcsFile, $ptr)
    {
        $tokens = $phpcsFile->getTokens();
        $parens = $tokens[$ptr]['nested_parenthesis'] ?? [];
        if ($parens === []) {
            return false;
        }

        $opener = array_key_last($parens);
        if (($tokens[$opener]['parenthesis_owner'] ?? null) !== null
            && in_array($tokens[$tokens[$opener]['parenthesis_owner']]['code'], [T_FUNCTION, T_CLOSURE, T_FN], true)
        ) {
            return $tokens[$opener]['parenthesis_owner'];
        }

        $before = $phpcsFile->findPrevious(Tokens::$emptyTokens, $opener - 1, null, true);
        if ($before === false) {
            return false;
        }

        if ($tokens[$before]['code'] === T_STRING) {
            $function = $phpcsFile->findPrevious(Tokens::$emptyTokens, $before - 1, null, true);
            if ($function !== false && $tokens[$function]['code'] === T_FUNCTION) {
                return $function;
            }

            return false;
        }

        if (in_array($tokens[$before]['code'], [T_FUNCTION, T_CLOSURE, T_FN, T_BITWISE_AND], true)) {
            return $before;
        }

        return false;
    }

    /**
     * Constructor promotion (for example `public function __construct(private Foo $foo)`)
     * declares a property, so it counts as instance state.
     */
    private function isPromotedParameter(File $phpcsFile, $ptr)
    {
        $tokens = $phpcsFile->getTokens();
        $parens = $tokens[$ptr]['nested_parenthesis'];
        $opener = array_key_last($parens);

        for ($i = $ptr - 1; $i > $opener; $i--) {
            $code = $tokens[$i]['code'];
            if ($code === T_COMMA && ($tokens[$i]['nested_parenthesis'] ?? []) === $parens) {
                break;
            }

            if (in_array($code, self::PROMOTION_MODIFIERS, true)) {
                return true;
            }
        }

        return false;
    }
}
