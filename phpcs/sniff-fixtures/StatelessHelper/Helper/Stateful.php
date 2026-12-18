<?php
declare(strict_types=1);
class Stateful
{
    private $counter = 0;
    protected ?string $name;
    public static array $cache = [];
    private Foo $a, $b;

    public function __construct(private Logger $logger, readonly int $id, $plain) {}

    public function inc(int $by): void { $this->counter += $by; }
}
