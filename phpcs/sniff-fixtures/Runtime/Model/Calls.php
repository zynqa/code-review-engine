<?php
declare(strict_types=1); // sniff-fixture

namespace Vendor\Module\Model;

class Calls
{
    public function bad($value): void
    {
        var_dump($value); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        eval('return 1;'); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        @eval('return 1;'); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.SilencedError expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        \error_log('x'); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        @var_dump($value); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.SilencedError expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        exit(1); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ExitOrDie
        die('no'); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ExitOrDie
        sleep(1); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        $object = new \stdClass();
        $object->var_dump();
        $object?->error_log();
        dd($value);
    }

    public function var_dump(): void
    {
    }
}
