<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Model;

use Magento\Framework\App\ObjectManager; // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerUsage
use Magento\Framework\ObjectManagerInterface; // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerUsage

class Direct
{
    public function bad(ObjectManagerInterface $type): void // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerUsage
    {
        \Magento\Framework\App\ObjectManager::getInstance(); // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerUsage
        ObjectManager::getInstance(); // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerUsage
        new ObjectManager(); // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerUsage
        $objectManager = null; // expect: Zynqa.Files.ObjectManagerUsage.ObjectManagerVariable
        $label = 'ObjectManager';
        $factory = new ObjectManagerFactory();
        $this->ObjectManager();
    }

    public function ObjectManager(): void
    {
    }
}

class ObjectManagerFactory
{
}
