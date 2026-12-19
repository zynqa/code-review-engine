<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Files;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use Zynqa\Util\FilePath;

require_once __DIR__ . '/../../Util/FilePath.php';

class ObjectManagerUsageSniff implements Sniff
{
    private const FORBIDDEN_NAMES = [
        'Magento\Framework\App\ObjectManager',
        'Magento\Framework\ObjectManagerInterface',
        'ObjectManagerInterface',
    ];

    public function register()
    {
        $tokens = [T_STRING, T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED, T_VARIABLE];
        if (defined('T_NAME_RELATIVE')) {
            $tokens[] = T_NAME_RELATIVE;
        }

        return $tokens;
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        if (FilePath::isTestFile($phpcsFile->getFilename())) {
            return;
        }

        $tokens = $phpcsFile->getTokens();
        $content = ltrim($tokens[$stackPtr]['content'], '\\');

        if ($tokens[$stackPtr]['code'] === T_VARIABLE && $tokens[$stackPtr]['content'] === '$objectManager') {
            $phpcsFile->addError(
                'Do not use ObjectManager directly; inject concrete dependencies instead.',
                $stackPtr,
                'ObjectManagerVariable'
            );
            return;
        }

        $qualified = $this->qualifiedName($phpcsFile, $stackPtr);
        if (in_array($content, self::FORBIDDEN_NAMES, true)
            || in_array($qualified, self::FORBIDDEN_NAMES, true)
            || $this->isObjectManagerClassReference($phpcsFile, $stackPtr, $content)
        ) {
            $phpcsFile->addError(
                'Do not use ObjectManager directly; inject concrete dependencies instead.',
                $stackPtr,
                'ObjectManagerUsage'
            );
        }
    }

    /**
     * `use Magento\Framework\App\ObjectManager; ObjectManager::getInstance()` is only the short name
     * at the call site. Flag that call without flagging ObjectManagerFactory or a method of the same name.
     */
    private function isObjectManagerClassReference(File $phpcsFile, int $stackPtr, string $content): bool
    {
        if ($content !== 'ObjectManager') {
            return false;
        }

        $tokens = $phpcsFile->getTokens();
        $previous = $phpcsFile->findPrevious(T_WHITESPACE, $stackPtr - 1, null, true);
        $next = $phpcsFile->findNext(T_WHITESPACE, $stackPtr + 1, null, true);
        if ($previous === false || $next === false) {
            return false;
        }

        $previousCode = $tokens[$previous]['code'];
        if (in_array($previousCode, [T_OBJECT_OPERATOR, T_DOUBLE_COLON, T_FUNCTION, T_CONST, T_CLASS, T_NEW], true)) {
            return $previousCode === T_NEW;
        }

        if (defined('T_NULLSAFE_OBJECT_OPERATOR') && $previousCode === T_NULLSAFE_OBJECT_OPERATOR) {
            return false;
        }

        return $tokens[$next]['code'] === T_DOUBLE_COLON;
    }

    /**
     * Rebuild a name that PHPCS has split into T_STRING and T_NS_SEPARATOR tokens.
     */
    private function qualifiedName(File $phpcsFile, int $stackPtr): string
    {
        $tokens = $phpcsFile->getTokens();
        if (in_array($tokens[$stackPtr]['code'], [T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED], true)) {
            return ltrim($tokens[$stackPtr]['content'], '\\');
        }

        $parts = [$tokens[$stackPtr]['content']];
        $current = $stackPtr;
        while (true) {
            $previous = $phpcsFile->findPrevious(T_WHITESPACE, $current - 1, null, true);
            if ($previous === false || $tokens[$previous]['code'] !== T_NS_SEPARATOR) {
                break;
            }

            $name = $phpcsFile->findPrevious(T_WHITESPACE, $previous - 1, null, true);
            if ($name === false || $tokens[$name]['code'] !== T_STRING) {
                array_unshift($parts, '\\');
                break;
            }

            array_unshift($parts, $tokens[$name]['content'], '\\');
            $current = $name;
        }

        return ltrim(implode('', $parts), '\\');
    }
}
