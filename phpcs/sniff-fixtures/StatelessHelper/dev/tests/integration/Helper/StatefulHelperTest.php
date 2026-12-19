<?php
declare(strict_types=1); // sniff-fixture

class StatefulHelperTest
{
    private $counter = 0;
    public function __construct(private Logger $logger, readonly int $id, $plain) {}
    public function inc(int $by): void { $this->counter += $by; }
}
