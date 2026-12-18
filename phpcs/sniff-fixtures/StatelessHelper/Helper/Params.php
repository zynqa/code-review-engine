<?php
declare(strict_types=1);
class Params
{
    public function __construct(
        private readonly Foo $foo,
        ScopeConfigInterface $scopeConfig,
    ) {
    }

    public function one(int $a): void
    {
    }

    public function many(
        string $a,
        array $b = [],
        ?Foo $c = null,
    ): void {
        $local = $a;
    }

    public function variadic(string ...$names): void {}
    public function refs(array &$out, &$plain): void {}
    public function closure(): void { $f = function ($x, $y) { return $x; }; $g = fn ($z) => $z; }
}
