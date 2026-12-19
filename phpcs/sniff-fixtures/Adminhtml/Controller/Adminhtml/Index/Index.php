<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Controller\Adminhtml\Index;

use Magento\Backend\App\Action;
use Magento\Framework\App\Action\HttpGetActionInterface;

class Index extends Action implements HttpGetActionInterface
{
    public const ADMIN_RESOURCE = 'Vendor_Module::index';

    public function execute()
    {
        return null;
    }
}
