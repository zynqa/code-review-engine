<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Model;

class Request
{
    public function read(): void
    {
        $id = $_GET['id']; // expect: Zynqa.Files.ForbiddenGlobalAccess.ForbiddenVariableAccess
        $cookie = $_COOKIE['form_key']; // expect: Zynqa.Files.ForbiddenGlobalAccess.ForbiddenVariableAccess
        $file = $_FILES['import']; // expect: Zynqa.Files.ForbiddenGlobalAccess.ForbiddenVariableAccess
        global $foo; // expect: Zynqa.Files.ForbiddenGlobalAccess.GlobalKeyword
        $local = 1;
    }
}
