<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Controller\Adminhtml\Index;

use Magento\Backend\App\Action as BackendAction;

class Aliased extends BackendAction // expect: Zynqa.Controllers.AdminhtmlController.MissingAdminResource
{
}
