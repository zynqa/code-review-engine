<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Controller\Adminhtml\Index;

use Magento\Framework\App\Action\Action;

class Frontend extends Action // expect: Zynqa.Controllers.AdminhtmlController.InvalidAdminhtmlControllerBaseClass
{
    public const ADMIN_RESOURCE = 'Vendor_Module::index';
}
