<?php

declare(strict_types=1);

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
}
