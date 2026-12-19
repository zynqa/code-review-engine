<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Files;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use Zynqa\Util\FilePath;

require_once __DIR__ . '/../../Util/FilePath.php';

class StrictTypesDeclarationSniff implements Sniff
{
    public function register()
    {
        return [T_OPEN_TAG];
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        $fileName = FilePath::normalize($phpcsFile->getFilename());
        if (!str_ends_with($fileName, '.php') || $this->shouldSkipFile($fileName)) {
            return;
        }

        $tokens = $phpcsFile->getTokens();
        $nextPtr = $phpcsFile->findNext(
            [T_WHITESPACE, T_COMMENT, T_DOC_COMMENT_OPEN_TAG, T_DOC_COMMENT_CLOSE_TAG, T_DOC_COMMENT_STAR, T_DOC_COMMENT_STRING, T_DOC_COMMENT_TAG],
            $stackPtr + 1,
            null,
            true
        );

        if ($nextPtr === false || $tokens[$nextPtr]['code'] !== T_DECLARE) {
            $phpcsFile->addError(
                'PHP files must declare strict types with declare(strict_types=1); immediately after the opening tag.',
                $stackPtr,
                'MissingStrictTypesDeclaration'
            );
            return;
        }

        $declareStatement = $this->collectDeclareStatement($tokens, $nextPtr);
        if (!preg_match('/declare\s*\(\s*strict_types\s*=\s*1\s*\)\s*;/i', $declareStatement)) {
            $phpcsFile->addError(
                'PHP files must declare strict types with declare(strict_types=1); immediately after the opening tag.',
                $nextPtr,
                'InvalidStrictTypesDeclaration'
            );
        }
    }

    private function collectDeclareStatement(array $tokens, $declarePtr)
    {
        $parts = [];
        $count = count($tokens);

        for ($ptr = $declarePtr; $ptr < $count; $ptr++) {
            $parts[] = $tokens[$ptr]['content'];
            if ($tokens[$ptr]['code'] === T_SEMICOLON) {
                break;
            }
        }

        return implode('', $parts);
    }

    private function shouldSkipFile(string $fileName): bool
    {
        if (FilePath::isBladeTemplate($fileName)) {
            return true;
        }

        foreach (['/app/etc/config.php', '/app/etc/env.php', '/registration.php'] as $suffix) {
            if (FilePath::endsWith($fileName, $suffix)) {
                return true;
            }
        }

        return false;
    }
}
