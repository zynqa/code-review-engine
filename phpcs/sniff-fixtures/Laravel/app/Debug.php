<?php
declare(strict_types=1); // sniff-fixture

namespace App\Http;

class Debug
{
    public function show($user): void
    {
        dd($user); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        dump($user); // expect: Zynqa.Files.ForbiddenRuntimeFunctions.ForbiddenFunction
        $cookie = $_COOKIE['session']; // expect: Zynqa.Files.ForbiddenGlobalAccess.ForbiddenVariableAccess
        $key = env('APP_KEY');
    }
}
