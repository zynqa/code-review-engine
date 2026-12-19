<?php
declare(strict_types=1); // sniff-fixture

namespace Example\Helper;

class StatelessData
{
    private const LIMIT = 10;

    public function __construct(
        ScopeConfigInterface $scopeConfig,
        LoggerInterface $logger
    ) {
    }

    public function map(Order $order, array $lines = []): array
    {
        $mapped = [];
        foreach ($lines as $line) {
            $mapped[] = $line;
        }

        return $mapped;
    }

    public function sum(int ...$values): int
    {
        return array_sum($values);
    }

    public function refs(array &$out, &$plain): void
    {
    }

    public function closure(): void
    {
        $f = function ($x, $y) { return $x; };
        $g = fn ($z) => $z;
        $nested = new class {
            private int $count = 0;
        };
    }
}
