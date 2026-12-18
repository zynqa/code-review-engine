<?php
declare(strict_types=1); // sniff-fixture

use Magento\Framework\App\ObjectManager;

class DirectTest
{
    public function testIt(): void
    {
        $objectManager = ObjectManager::getInstance();
    }
}
