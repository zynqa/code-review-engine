<?php
declare(strict_types=1); // sniff-fixture requires-php: 8.4

class PropertyHook
{
    public string $name { // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty
        set(string $value) {
            $this->name = $value;
        }
        get {
            return $this->name;
        }
    }

    public function __construct(
        private(set) string $visible, // expect: Zynqa.Helpers.StatelessHelper.StatefulHelperProperty
        #[SensitiveParameter] string $plain
    ) {
    }
}
