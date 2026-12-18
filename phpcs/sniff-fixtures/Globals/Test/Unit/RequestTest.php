<?php
declare(strict_types=1); // sniff-fixture

class RequestTest
{
    public function testHost(): void
    {
        $_SERVER['HTTP_HOST'] = 'example.test';
        global $foo;
    }
}
