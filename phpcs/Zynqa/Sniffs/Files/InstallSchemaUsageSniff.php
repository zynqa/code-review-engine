<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Files;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use Zynqa\Util\FilePath;

require_once __DIR__ . '/../../Util/FilePath.php';

class InstallSchemaUsageSniff implements Sniff
{
    private const OBSOLETE_SCRIPTS = [
        '/Setup/InstallSchema.php' => 'Use declarative schema (db_schema.xml) instead of InstallSchema scripts.',
        '/Setup/UpgradeSchema.php' => 'Use declarative schema (db_schema.xml) instead of UpgradeSchema scripts.',
        '/Setup/InstallData.php' => 'Use data patches (Setup/Patch/Data) instead of InstallData scripts.',
        '/Setup/UpgradeData.php' => 'Use data patches (Setup/Patch/Data) instead of UpgradeData scripts.',
    ];

    public function register()
    {
        return [T_OPEN_TAG];
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        if ($stackPtr !== 0 && $phpcsFile->findPrevious(T_OPEN_TAG, $stackPtr - 1) !== false) {
            return;
        }

        $fileName = FilePath::normalize($phpcsFile->getFilename());
        foreach (self::OBSOLETE_SCRIPTS as $suffix => $message) {
            if (!FilePath::endsWith($fileName, $suffix)) {
                continue;
            }

            $phpcsFile->addError($message, $stackPtr, 'DeprecatedInstallSchema');
            return;
        }
    }
}
