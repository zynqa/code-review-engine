<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Controller\Adminhtml\Order;

use Magento\Backend\App\Action;

abstract class AbstractOrder extends Action
{
    public const ADMIN_RESOURCE = 'Vendor_Module::order';
}
