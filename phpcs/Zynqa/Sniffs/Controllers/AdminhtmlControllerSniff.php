<?php

declare(strict_types=1);

namespace Zynqa\Sniffs\Controllers;

use PHP_CodeSniffer\Files\File;
use PHP_CodeSniffer\Sniffs\Sniff;
use Zynqa\Util\FilePath;

require_once __DIR__ . '/../../Util/FilePath.php';

/**
 * Admin controllers must extend the backend action (directly or through a module base class)
 * and a controller that extends Magento\Backend\App\Action directly must declare ADMIN_RESOURCE.
 *
 * Child controllers inherit ADMIN_RESOURCE from an abstract admin parent. Requiring the
 * constant on every child flags the normal Magento pattern. Test/Unit/Controller/Adminhtml
 * is not a controller.
 */
class AdminhtmlControllerSniff implements Sniff
{
    private const BACKEND_ACTION = 'Magento\Backend\App\Action';
    private const FRONTEND_ACTION = 'Magento\Framework\App\Action\Action';

    public function register()
    {
        return [T_CLASS];
    }

    public function process(File $phpcsFile, $stackPtr)
    {
        $fileName = FilePath::normalize($phpcsFile->getFilename());
        if (strpos($fileName, '/Controller/Adminhtml/') === false || FilePath::isTestFile($fileName)) {
            return;
        }

        $tokens = $phpcsFile->getTokens();
        if (empty($tokens[$stackPtr]['scope_opener']) || empty($tokens[$stackPtr]['scope_closer'])) {
            return;
        }

        $namePtr = $phpcsFile->findNext(T_WHITESPACE, $stackPtr + 1, null, true);
        if ($namePtr === false || $tokens[$namePtr]['code'] !== T_STRING) {
            return;
        }

        $parent = $this->extendedClass($phpcsFile, $stackPtr);
        if ($parent === null) {
            $phpcsFile->addError(
                'Adminhtml controllers must extend Magento\\Backend\\App\\Action or a subclass of it.',
                $stackPtr,
                'InvalidAdminhtmlControllerBaseClass'
            );
            return;
        }

        if ($parent === self::FRONTEND_ACTION || $this->isUnresolvedAction($phpcsFile, $stackPtr)) {
            $phpcsFile->addError(
                'Adminhtml controllers must extend Magento\\Backend\\App\\Action or a subclass of it.',
                $stackPtr,
                'InvalidAdminhtmlControllerBaseClass'
            );
            return;
        }

        if ($parent === self::BACKEND_ACTION && !$this->hasAdminResourceConst($phpcsFile, $stackPtr)) {
            $phpcsFile->addError(
                'Adminhtml controllers that extend Magento\\Backend\\App\\Action must declare an ADMIN_RESOURCE constant.',
                $stackPtr,
                'MissingAdminResource'
            );
        }
    }

    private function extendedClass(File $phpcsFile, int $stackPtr): ?string
    {
        $tokens = $phpcsFile->getTokens();
        $opener = $tokens[$stackPtr]['scope_opener'];
        $extends = $phpcsFile->findNext(T_EXTENDS, $stackPtr + 1, $opener);
        if ($extends === false) {
            return null;
        }

        $end = $phpcsFile->findNext([T_IMPLEMENTS, T_OPEN_CURLY_BRACKET], $extends + 1, $opener + 1);
        if ($end === false) {
            $end = $opener;
        }

        $raw = $this->readName($phpcsFile, $extends + 1, $end);
        if ($raw === '') {
            return null;
        }

        return $this->resolveClassName($raw, $this->classImports($phpcsFile), $this->namespaceName($phpcsFile));
    }

    /**
     * `extends Action` with no import is not the backend action, even though the short name matches.
     */
    private function isUnresolvedAction(File $phpcsFile, int $stackPtr): bool
    {
        $tokens = $phpcsFile->getTokens();
        $opener = $tokens[$stackPtr]['scope_opener'];
        $extends = $phpcsFile->findNext(T_EXTENDS, $stackPtr + 1, $opener);
        if ($extends === false) {
            return false;
        }

        $end = $phpcsFile->findNext([T_IMPLEMENTS, T_OPEN_CURLY_BRACKET], $extends + 1, $opener + 1);
        $raw = ltrim($this->readName($phpcsFile, $extends + 1, $end === false ? $opener : $end), '\\');
        if ($raw !== 'Action') {
            return false;
        }

        return ($this->classImports($phpcsFile)['Action'] ?? '') === '';
    }

    private function readName(File $phpcsFile, int $start, int $end): string
    {
        $tokens = $phpcsFile->getTokens();
        $nameTokens = [T_STRING, T_NS_SEPARATOR, T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED];
        if (defined('T_NAME_RELATIVE')) {
            $nameTokens[] = T_NAME_RELATIVE;
        }

        $parts = [];
        for ($i = $start; $i < $end; $i++) {
            if (in_array($tokens[$i]['code'], $nameTokens, true)) {
                $parts[] = $tokens[$i]['content'];
                continue;
            }

            if ($tokens[$i]['code'] === T_WHITESPACE) {
                continue;
            }

            break;
        }

        return implode('', $parts);
    }

    /**
     * @return array<string, string>
     */
    private function classImports(File $phpcsFile): array
    {
        $tokens = $phpcsFile->getTokens();
        $imports = [];
        $count = count($tokens);

        for ($i = 0; $i < $count; $i++) {
            if ($tokens[$i]['code'] !== T_USE || !empty($tokens[$i]['conditions'])) {
                continue;
            }

            $next = $phpcsFile->findNext(T_WHITESPACE, $i + 1, null, true);
            if ($next === false || in_array($tokens[$next]['code'], [T_FUNCTION, T_CONST], true)) {
                continue;
            }

            $semi = $phpcsFile->findNext(T_SEMICOLON, $next);
            if ($semi === false) {
                continue;
            }

            $content = trim($phpcsFile->getTokensAsString($next, $semi - $next));
            if (strpos($content, '{') !== false) {
                continue;
            }

            if (!preg_match('/^\\\\?([A-Za-z_][A-Za-z0-9_\\\\]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/', $content, $matches)) {
                continue;
            }

            $fqcn = ltrim(str_replace('\\\\', '\\', $matches[1]), '\\');
            $alias = $matches[2] ?? '';
            if ($alias === '') {
                $alias = substr(strrchr('\\' . $fqcn, '\\'), 1);
            }

            $imports[$alias] = $fqcn;
        }

        return $imports;
    }

    private function namespaceName(File $phpcsFile): string
    {
        $ptr = $phpcsFile->findNext(T_NAMESPACE, 0);
        if ($ptr === false) {
            return '';
        }

        $tokens = $phpcsFile->getTokens();
        if (!empty($tokens[$ptr]['conditions'])) {
            return '';
        }

        $end = $phpcsFile->findNext([T_SEMICOLON, T_OPEN_CURLY_BRACKET], $ptr + 1);
        if ($end === false) {
            return '';
        }

        return ltrim(trim($phpcsFile->getTokensAsString($ptr + 1, $end - $ptr - 1)), '\\');
    }

    /**
     * @param array<string, string> $imports
     */
    private function resolveClassName(string $raw, array $imports, string $namespace): string
    {
        $raw = trim(str_replace('\\\\', '\\', $raw));
        if ($raw === '') {
            return '';
        }

        if (isset($raw[0]) && $raw[0] === '\\') {
            return ltrim($raw, '\\');
        }

        if (strpos($raw, '\\') === false) {
            if (isset($imports[$raw])) {
                return $imports[$raw];
            }

            return $namespace === '' ? $raw : $namespace . '\\' . $raw;
        }

        $first = strstr($raw, '\\', true);
        if ($first !== false && isset($imports[$first])) {
            return $imports[$first] . substr($raw, strlen($first));
        }

        return $namespace === '' ? $raw : $namespace . '\\' . $raw;
    }

    private function hasAdminResourceConst(File $phpcsFile, int $classPtr): bool
    {
        $tokens = $phpcsFile->getTokens();
        $start = $tokens[$classPtr]['scope_opener'];
        $end = $tokens[$classPtr]['scope_closer'];

        for ($ptr = $start + 1; $ptr < $end; $ptr++) {
            if ($tokens[$ptr]['code'] !== T_CONST) {
                continue;
            }

            $conditions = $tokens[$ptr]['conditions'] ?? [];
            if (($conditions[$classPtr] ?? null) !== T_CLASS) {
                continue;
            }

            $nested = false;
            foreach ($conditions as $owner => $code) {
                if ($code === T_CLASS && $owner !== $classPtr) {
                    $nested = true;
                    break;
                }
            }
            if ($nested) {
                continue;
            }

            $namePtr = $phpcsFile->findNext(T_WHITESPACE, $ptr + 1, $end, true);
            if ($namePtr !== false && $tokens[$namePtr]['content'] === 'ADMIN_RESOURCE') {
                return true;
            }
        }

        return false;
    }
}
