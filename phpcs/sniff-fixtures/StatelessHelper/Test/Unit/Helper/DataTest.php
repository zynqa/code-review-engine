<?php
declare(strict_types=1); // sniff-fixture

namespace Ogl\Order\Test\Unit\Helper;

class DataTest
{
    private const PRICE_DELTA = 0.000001;
    private string $state = 'fixture';

    public function testPricesAConfigurablePack(
        float $parentRowTotal,
        float $qtyOrdered,
        int $sellUnit,
        float $expectedPackPrice
    ): void {
        $local = [$parentRowTotal, $qtyOrdered, $sellUnit, $expectedPackPrice];
    }
}
