<?php

declare(strict_types=1);

namespace Zynqa\Util;

/**
 * Path checks shared by the Zynqa sniffs.
 *
 * PHPCS loads sniff files directly, so each sniff requires this file itself.
 */
final class FilePath
{
    public static function normalize(string $fileName): string
    {
        return str_replace('\\', '/', $fileName);
    }

    /**
     * True when a directory in the path is exactly Test or Tests.
     *
     * Magento modules use Test/Unit and dev/tests. A production class whose name
     * merely contains "test" (TestHelper.php) is not excluded.
     */
    public static function isTestFile(string $fileName): bool
    {
        $segments = explode('/', strtolower(self::normalize($fileName)));
        array_pop($segments);

        foreach ($segments as $segment) {
            if ($segment === 'test' || $segment === 'tests') {
                return true;
            }
        }

        return false;
    }

    public static function isBladeTemplate(string $fileName): bool
    {
        return (bool) preg_match('/\.blade\.php$/i', self::normalize($fileName));
    }

    public static function endsWith(string $fileName, string $suffix): bool
    {
        return str_ends_with(self::normalize($fileName), $suffix);
    }
}
