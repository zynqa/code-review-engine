<?php

declare(strict_types=1);

/**
 * Positive and negative tests for every Zynqa PHPCS sniff.
 *
 * A fixture line that contains `expect: Zynqa...` must be reported with that source.
 * A fixture with no expect comments must produce no Zynqa findings.
 * `requires-php: 8.4` fixtures are skipped on older interpreters because PHP cannot
 * tokenize property hooks or asymmetric visibility there.
 */

$root = dirname(__DIR__, 2);
$phpcs = getenv('PHPCS_BIN') ?: 'phpcs';
$fixtures = $root . '/phpcs/sniff-fixtures';
$defaultStandard = $root . '/phpcs/tests/ruleset.xml';
$laravelStandard = $root . '/phpcs/Laravel/ruleset.xml';

$files = [];
$iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($fixtures, FilesystemIterator::SKIP_DOTS));
foreach ($iterator as $file) {
    $path = $file->getPathname();
    if (!preg_match('/\.(php|phtml)$/', $path)) {
        continue;
    }

    $contents = file_get_contents($path);
    if ($contents === false || !str_contains($contents, 'sniff-fixture')) {
        fwrite(STDERR, "Fixture is missing the sniff-fixture marker: {$path}\n");
        exit(1);
    }

    if (preg_match('/requires-php:\s*8\.4/', $contents) && PHP_VERSION_ID < 80400) {
        fwrite(STDOUT, "skip - " . relative($fixtures, $path) . " (requires PHP 8.4)\n");
        continue;
    }

    $files[] = $path;
}

$groups = [
    'Zynqa' => ['standard' => $defaultStandard, 'files' => []],
    'Laravel' => ['standard' => $laravelStandard, 'files' => []],
];

foreach ($files as $path) {
    $group = str_contains(relative($fixtures, $path), 'Laravel/') ? 'Laravel' : 'Zynqa';
    $groups[$group]['files'][] = $path;
}

$failures = 0;
foreach ($groups as $name => $group) {
    if ($group['files'] === []) {
        continue;
    }

    $expected = [];
    foreach ($group['files'] as $path) {
        $lines = file($path, FILE_IGNORE_NEW_LINES);
        $relative = relative($fixtures, $path);
        foreach ($lines as $index => $line) {
            if (!preg_match_all('/expect:\s*([A-Za-z0-9_.]+)/', $line, $matches)) {
                continue;
            }
            foreach ($matches[1] as $source) {
                $expected[] = $relative . ':' . ($index + 1) . ':' . $source;
            }
        }
    }
    sort($expected);

    $actual = runPhpcs($phpcs, $root . '/phpcs', $group['standard'], $group['files'], $fixtures);
    sort($actual);

    if ($expected === $actual) {
        echo "ok - {$name} fixtures (" . count($group['files']) . " files, " . count($expected) . " findings)\n";
        continue;
    }

    $failures++;
    echo "not ok - {$name} fixtures\n";
    echo "  missing:\n";
    foreach (array_diff($expected, $actual) as $row) {
        echo "    {$row}\n";
    }
    echo "  unexpected:\n";
    foreach (array_diff($actual, $expected) as $row) {
        echo "    {$row}\n";
    }
}

$covered = [];
foreach ($files as $path) {
    $contents = file_get_contents($path);
    if (preg_match_all('/Zynqa\.[A-Za-z0-9]+\.[A-Za-z0-9]+/', $contents, $matches)) {
        foreach ($matches[0] as $sniff) {
            $covered[$sniff] = true;
        }
    }
}

$required = [
    'Zynqa.Helpers.StatelessHelper',
    'Zynqa.Controllers.AdminhtmlController',
    'Zynqa.Files.ForbiddenGlobalAccess',
    'Zynqa.Files.ForbiddenRuntimeFunctions',
    'Zynqa.Files.InstallSchemaUsage',
    'Zynqa.Files.ObjectManagerUsage',
    'Zynqa.Files.StrictTypesDeclaration',
    'Zynqa.Templates.NoInlinePresentation',
];

foreach ($required as $sniff) {
    if (!isset($covered[$sniff])) {
        $failures++;
        echo "not ok - {$sniff} has no positive fixture\n";
    }
}

if ($failures > 0) {
    fwrite(STDERR, "{$failures} sniff test group(s) failed\n");
    exit(1);
}

echo "All sniff tests passed\n";

function relative(string $root, string $path): string
{
    $root = rtrim(str_replace('\\', '/', $root), '/') . '/';
    $path = str_replace('\\', '/', $path);
    return str_starts_with($path, $root) ? substr($path, strlen($root)) : $path;
}

/**
 * @param array<int, string> $files
 * @return array<int, string>
 */
function runPhpcs(string $phpcs, string $installedPaths, string $standard, array $files, string $fixtureRoot): array
{
    $command = [
        $phpcs,
        '--runtime-set', 'installed_paths', $installedPaths,
        '--standard=' . $standard,
        '--extensions=php,phtml',
        '--report=json',
        '-q',
        ...$files,
    ];

    $descriptor = [1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
    $process = proc_open($command, $descriptor, $pipes, $fixtureRoot);
    if (!is_resource($process)) {
        fwrite(STDERR, "Unable to start phpcs\n");
        exit(1);
    }

    $stdout = stream_get_contents($pipes[1]);
    $stderr = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    $exitCode = proc_close($process);

    if ($stdout === false || $stdout === '') {
        fwrite(STDERR, "phpcs produced no report (exit {$exitCode}): {$stderr}\n");
        exit(1);
    }

    $report = json_decode($stdout, true);
    if (!is_array($report) || !isset($report['files'])) {
        fwrite(STDERR, "phpcs JSON was not a report (exit {$exitCode}): {$stdout}\n{$stderr}\n");
        exit(1);
    }

    $findings = [];
    foreach ($report['files'] as $path => $fileReport) {
        $relative = relative($fixtureRoot, $path);
        foreach ($fileReport['messages'] ?? [] as $message) {
            $findings[] = $relative . ':' . $message['line'] . ':' . $message['source'];
        }
    }

    return $findings;
}
