<?php
declare(strict_types=1); // sniff-fixture

trait StatefulTrait
{
    private int $calls = 0; // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty

    public function note(string $message): void
    {
        $this->calls++;
    }
}
