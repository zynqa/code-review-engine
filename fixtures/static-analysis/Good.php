<?php

declare(strict_types=1);

namespace Zynqa\Smoke;

class Good
{
    public function add(int $left, int $right): int
    {
        return $left + $right;
    }
}
