<?php

declare(strict_types=1);

namespace Zynqa\Smoke;

final class Bad
{
    private string $unused = 'x';

    public function run(): int
    {
        $local = 1;
        try {
            eval('return 1;');
        } catch (\Throwable $e) {
        }

        return $this->missing();
    }
}
