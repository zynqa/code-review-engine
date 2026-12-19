<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Controller\Adminhtml\Order;

class View extends AbstractOrder
{
    public function execute()
    {
        $child = new class {
            public function ping(): void {}
        };
        return $child;
    }
}
