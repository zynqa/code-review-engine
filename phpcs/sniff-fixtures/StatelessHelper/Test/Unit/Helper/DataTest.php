<?php
declare(strict_types=1);

namespace Ogl\Order\Test\Unit\Helper;

use Magento\Sales\Model\Order\Item as OrderItem;
use Ogl\Order\Helper\Data;
use PHPUnit\Framework\TestCase;
use ReflectionClass;
use ReflectionMethod;

/**
 * Pack (eshop_sellunit) pricing of ERP order lines.
 */
class DataTest extends TestCase
{
    private const PRICE_DELTA = 0.000001;

    /**
     * DPT-1174: order 000045877 bought six Heller drill bits through config_319_hellerhssg. The
     * configurable parent row holds the row total and the child row holds 0.00.
     *
     * @dataProvider hellerConfigurableLines
     * @param float $parentRowTotal
     * @param float $qtyOrdered
     * @param int $sellUnit
     * @param float $expectedPackPrice
     */
    #[\PHPUnit\Framework\Attributes\DataProvider('hellerConfigurableLines')]
    public function testPricesAConfigurablePackChildFromItsParentRow(
        float $parentRowTotal,
        float $qtyOrdered,
        int $sellUnit,
        float $expectedPackPrice
    ): void {
        $parent = $this->givenConfigurableParent('eshop_configurable', $parentRowTotal, $qtyOrdered);
        $child = $this->givenChildOf($parent, $qtyOrdered);

        $line = $this->assignSellUnit($child, $sellUnit);

        $this->assertEqualsWithDelta($expectedPackPrice, $line['price'], self::PRICE_DELTA);
        $this->assertSame($sellUnit, $line['issunit']);
    }

    /**
     * Rows of order 000045877: parent row total, units ordered, pack size, price per pack.
     *
     * @return array<string, array{float, float, int, float}>
     */
    public static function hellerConfigurableLines(): array
    {
        return [
            'HEL211413, one pack of 10' => [5.16, 10.0, 10, 5.16],
            'HEL211611, one pack of 10' => [7.95, 10.0, 10, 7.95],
            'HEL211765, one pack of 10' => [14.11, 10.0, 10, 14.11],
            'HEL211963, one pack of 10' => [19.96, 10.0, 10, 19.96],
            'HEL212137, two packs of 5' => [31.62, 10.0, 5, 15.81],
            'HEL212199, two packs of 5' => [50.68, 10.0, 5, 25.34],
        ];
    }

    public function testPricesANativeConfigurablePackChildFromItsParentRow(): void
    {
        $parent = $this->givenConfigurableParent('configurable', 31.62, 10.0);
        $child = $this->givenChildOf($parent, 10.0);

        $line = $this->assignSellUnit($child, 5);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
    }

    /**
     * Discounts reach the ERP separately (line "disc" percentage or order "disctotal"), so the pack
     * price stays the pre-discount price, as it is for a standalone pack item.
     */
    public function testKeepsTheLineDiscountAndPricesTheConfigurablePackBeforeDiscount(): void
    {
        $parent = $this->givenConfigurableParent('eshop_configurable', 31.62, 10.0);
        $parent->setData('base_discount_amount', 3.16);
        $parent->setData('discount_percent', 10.0);
        $child = $this->givenChildOf($parent, 10.0);

        $line = $this->assignSellUnit($child, 5, ['disc' => -10.0]);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
        $this->assertSame(-10.0, $line['disc']);
    }

    public function testFallsBackToThePriceCopiedFromTheParentWhenTheParentRowIsMissing(): void
    {
        $child = $this->givenItem(['parent_item_id' => 99, 'base_row_total' => 0.0, 'qty_ordered' => 10.0]);
        $child->setData('price', 3.162);

        $line = $this->assignSellUnit($child, 5);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
    }

    public function testPricesAStandaloneSimplePackItemFromItsOwnRow(): void
    {
        $item = $this->givenStandaloneItem(31.62, 10.0, 3.162);

        $line = $this->assignSellUnit($item, 5);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
        $this->assertSame(5, $line['issunit']);
    }

    /**
     * The row total, not the rounded unit price, sets the pack price of a standalone item.
     */
    public function testPricesAStandalonePackItemFromItsRowTotalRatherThanItsUnitPrice(): void
    {
        $item = $this->givenStandaloneItem(31.62, 10.0, 3.16);

        $line = $this->assignSellUnit($item, 5);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
    }

    public function testPricesAStandardItemPerUnit(): void
    {
        $item = $this->givenStandaloneItem(11.80, 2.0, 5.90);

        $line = $this->assignSellUnit($item, 1);

        $this->assertEqualsWithDelta(5.90, $line['price'], self::PRICE_DELTA);
        $this->assertSame(1, $line['issunit']);
    }

    /**
     * A bundle child keeps its own row, so only configurable parents lend their row total.
     */
    public function testPricesAPackItemUnderANonConfigurableParentFromItsOwnRow(): void
    {
        $parent = $this->givenItem(['item_id' => 1, 'product_type' => 'eshop_bundle', 'base_row_total' => 99.0]);
        $parent->setData('qty_ordered', 1.0);
        $child = $this->givenChildOf($parent, 10.0);
        $child->setData('base_row_total', 31.62);

        $line = $this->assignSellUnit($child, 5);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
    }

    public function testFallsBackToTheUnitPriceInsteadOfDividingByZeroWhenNothingWasOrdered(): void
    {
        $item = $this->givenStandaloneItem(0.0, 0.0, 3.162);

        $line = $this->assignSellUnit($item, 5);

        $this->assertEqualsWithDelta(15.81, $line['price'], self::PRICE_DELTA);
    }

    /**
     * Calls the protected assignSellUnit() as mapOrder() does, on a line it has already built.
     *
     * @param OrderItem $item
     * @param int $sellUnit
     * @param array<string, mixed> $extraLineData
     * @return array<string, mixed>
     */
    private function assignSellUnit(OrderItem $item, int $sellUnit, array $extraLineData = []): array
    {
        $helper = (new ReflectionClass(Data::class))->newInstanceWithoutConstructor();
        $line = array_merge(
            ['stcode' => 'SKU', 'quan' => (int)$item->getQtyOrdered(), 'price' => round((float)$item->getPrice(), 2)],
            $extraLineData
        );

        /** @var array<string, mixed> $mappedLine */
        $mappedLine = (new ReflectionMethod(Data::class, 'assignSellUnit'))->invoke($helper, $item, $line, $sellUnit);

        return $mappedLine;
    }

    /**
     * @param string $productType
     * @param float $baseRowTotal
     * @param float $qtyOrdered
     * @return OrderItem
     */
    private function givenConfigurableParent(string $productType, float $baseRowTotal, float $qtyOrdered): OrderItem
    {
        return $this->givenItem([
            'item_id' => 1,
            'product_type' => $productType,
            'base_row_total' => $baseRowTotal,
            'qty_ordered' => $qtyOrdered,
            'price' => $baseRowTotal / $qtyOrdered,
        ]);
    }

    /**
     * A child row as Magento stores it (no price, no row total), with the parent price copied on
     * as mapOrder() does before it builds the line.
     *
     * @param OrderItem $parent
     * @param float $qtyOrdered
     * @return OrderItem
     */
    private function givenChildOf(OrderItem $parent, float $qtyOrdered): OrderItem
    {
        $child = $this->givenItem([
            'item_id' => 2,
            'parent_item_id' => $parent->getItemId(),
            'product_type' => 'eshop_imported',
            'base_row_total' => 0.0,
            'qty_ordered' => $qtyOrdered,
        ]);
        $child->setParentItem($parent);
        $child->setPrice((float)$parent->getPrice());

        return $child;
    }

    /**
     * @param float $baseRowTotal
     * @param float $qtyOrdered
     * @param float $price
     * @return OrderItem
     */
    private function givenStandaloneItem(float $baseRowTotal, float $qtyOrdered, float $price): OrderItem
    {
        return $this->givenItem([
            'item_id' => 3,
            'product_type' => 'eshop_imported',
            'base_row_total' => $baseRowTotal,
            'qty_ordered' => $qtyOrdered,
            'price' => $price,
        ]);
    }

    /**
     * @param array<string, mixed> $data
     * @return OrderItem
     */
    private function givenItem(array $data): OrderItem
    {
        /** @var OrderItem $item */
        $item = (new ReflectionClass(OrderItem::class))->newInstanceWithoutConstructor();
        $item->setData($data);

        return $item;
    }
}
