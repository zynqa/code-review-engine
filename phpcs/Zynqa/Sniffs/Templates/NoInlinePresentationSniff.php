<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Templates;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use Zynqa\Util\FilePath;

require_once __DIR__ . '/../../Util/FilePath.php';

class NoInlinePresentationSniff implements Sniff
{
    public function register()
    {
        return [T_INLINE_HTML];
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        $fileName = FilePath::normalize($phpcsFile->getFilename());
        if (!str_ends_with($fileName, '.phtml')) {
            return;
        }

        $content = $phpcsFile->getTokens()[$stackPtr]['content'];
        $isEmail = stripos($fileName, '/email/') !== false;
        $checks = [
            // text/x-magento-init and text/x-magento-template are the supported Magento template APIs.
            '/<script\b(?![^>]*\btype\s*=\s*([\'"]?)text\/x-magento-(?:init|template)\1)/i' => 'Do not embed inline <script> blocks in .phtml templates; use RequireJS or text/x-magento-init.',
            '/\son(?:click|dblclick|load|error|submit|change|focus|blur|input|scroll|resize|wheel|toggle|reset|search|abort|contextmenu|mouse\w+|key\w+|drag\w*|drop|paste|copy|cut|animation\w*|transition\w*|pointer\w+|touch\w+)\s*=/i' => 'Do not use inline DOM event handlers in .phtml templates.',
        ];

        if (!$isEmail) {
            $checks['/<style\b/i'] = 'Do not embed inline <style> blocks in .phtml templates; use LESS/CSS assets.';
            $checks['/\sstyle\s*=/i'] = 'Do not use inline style attributes in .phtml templates.';
        }

        foreach ($checks as $pattern => $message) {
            if (!preg_match($pattern, $content)) {
                continue;
            }

            $phpcsFile->addError($message, $stackPtr, 'InlinePresentation');
        }
    }
}
