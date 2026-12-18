<?php
declare(strict_types=1); // sniff-fixture

class Stateful
{
    private $counter = 0; // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty
    protected ?string $name; // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty
    public static array $cache = []; // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty
    private Foo $a, $b; // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty

    public function __construct(private Logger $logger, readonly int $id, $plain) {} // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty

    public function inc(int $by): void { $this->counter += $by; }
}
