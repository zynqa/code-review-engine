<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Helpers;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use Zynqa\Util\FilePath;

require_once __DIR__ . '/../../Util/FilePath.php';

/**
 * Magento helpers must not keep instance state.
 *
 * Method and constructor parameters live in the class scope but outside the
 * function body, so a plain "variable at class scope" check flags every
 * parameter. Constructor property promotion and real properties are still state.
 */
class StatelessHelperSniff implements Sniff
{
    public function register()
    {
        return [T_CLASS, T_TRAIT];
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        $fileName = FilePath::normalize($phpcsFile->getFilename());
        if (strpos($fileName, '/Helper/') === false || FilePath::isTestFile($fileName)) {
            return;
        }

        $tokens = $phpcsFile->getTokens();
        $scope = $tokens[$stackPtr];
        if (empty($scope['scope_opener']) || empty($scope['scope_closer'])) {
            return;
        }

        $previous = $phpcsFile->findPrevious(T_WHITESPACE, $stackPtr - 1, null, true);
        if ($previous !== false && $tokens[$previous]['code'] === T_NEW) {
            return;
        }

        for ($ptr = $scope['scope_opener'] + 1; $ptr < $scope['scope_closer']; $ptr++) {
            if ($tokens[$ptr]['code'] !== T_VARIABLE) {
                continue;
            }

            $conditions = $tokens[$ptr]['conditions'] ?? [];
            if (!isset($conditions[$stackPtr]) || $this->isInsideFunctionScope($conditions)) {
                continue;
            }

            // Property-hook bodies and their parameters are braced inside the class
            // but are not instance properties. PHP 8.4 does not mark `set`/`get` as functions.
            if ($this->isInsideNonClassCurly($phpcsFile, $ptr, $scope['scope_opener'])) {
                continue;
            }

            if (!empty($tokens[$ptr]['nested_parenthesis']) && !$this->isPromotedParameter($phpcsFile, $ptr)) {
                continue;
            }

            $phpcsFile->addError(
                'Helper classes must be stateless; move instance state out of helper classes.',
                $ptr,
                'StatefulHelperProperty'
            );
        }
    }

    private function isInsideFunctionScope(array $conditions): bool
    {
        foreach ($conditions as $code) {
            if (in_array($code, [T_FUNCTION, T_CLOSURE, T_FN], true)) {
                return true;
            }
        }

        return false;
    }

    /**
     * True when $ptr sits inside a brace that belongs to the class body but is not the class body itself.
     */
    private function isInsideNonClassCurly(File $phpcsFile, int $ptr, int $classScopeOpener): bool
    {
        $tokens = $phpcsFile->getTokens();
        $search = $ptr;

        while (($opener = $phpcsFile->findPrevious(T_OPEN_CURLY_BRACKET, $search - 1)) !== false) {
            $closer = $tokens[$opener]['bracket_closer'] ?? ($tokens[$opener]['scope_closer'] ?? null);
            if ($closer !== null && $closer >= $ptr) {
                return $opener !== $classScopeOpener;
            }

            $search = $opener;
        }

        return false;
    }

    /**
     * Constructor promotion (`private Foo $foo`, `readonly int $id`, `private(set) string $name`)
     * declares a property, so it counts as instance state.
     */
    private function isPromotedParameter(File $phpcsFile, int $ptr): bool
    {
        $tokens = $phpcsFile->getTokens();
        $parens = $tokens[$ptr]['nested_parenthesis'];
        $opener = array_key_last($parens);
        $modifiers = $this->promotionModifiers();

        for ($i = $ptr - 1; $i > $opener; $i--) {
            $code = $tokens[$i]['code'];
            if ($code === T_COMMA && ($tokens[$i]['nested_parenthesis'] ?? []) === $parens) {
                break;
            }

            if (in_array($code, $modifiers, true)) {
                return true;
            }
        }

        return false;
    }

    /**
     * @return array<int, int|string>
     */
    private function promotionModifiers(): array
    {
        $modifiers = [T_PUBLIC, T_PROTECTED, T_PRIVATE, T_READONLY];
        foreach (['T_PUBLIC_SET', 'T_PROTECTED_SET', 'T_PRIVATE_SET'] as $name) {
            if (defined($name)) {
                $modifiers[] = constant($name);
            }
        }

        return $modifiers;
    }
}
