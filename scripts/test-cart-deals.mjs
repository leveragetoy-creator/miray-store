import assert from 'node:assert/strict';
import { calculateServerOrderPricing } from '../server/commerce.js';

function makeStore(dealOverrides = {}, promos = []) {
  return {
    settings: {
      dealConfig: {
        type: 'BUY2GET1',
        active: true,
        repeatable: true,
        stackWithPromo: false,
        startDate: null,
        endDate: null,
        minSubtotal: 0,
        allowedLicenses: ['mp3', 'wav', 'stems', 'unlimited'],
        ...dealOverrides,
      },
    },
    licenses: [
      { key: 'mp3', name: 'MP3 Lease', price: 29.99 },
      { key: 'wav', name: 'WAV Lease', price: 49.99 },
      { key: 'stems', name: 'Trackout Stems', price: 99.99 },
      { key: 'unlimited', name: 'Unlimited License', price: 199.99 },
    ],
    beats: Array.from({ length: 6 }, (_, i) => ({
      id: `b${i + 1}`,
      title: `BEAT ${i + 1}`,
      status: 'active',
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    })),
    promoCodes: promos,
    orders: [],
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('Running MIRAY STORE Automated Cart & Deals Unit Tests...\n');

test('1 beat in cart: no free beat yet ($29.99)', () => {
  const res = calculateServerOrderPricing(makeStore(), [{ beatId: 'b1', licenseKey: 'mp3' }]);
  assert.equal(res.ok, true);
  assert.equal(res.subtotal, 29.99);
  assert.equal(res.discount, 0);
  assert.equal(res.total, 29.99);
});

test('2 beats in cart ($29.99 + $49.99): no free beat yet ($79.98)', () => {
  const res = calculateServerOrderPricing(makeStore(), [
    { beatId: 'b1', licenseKey: 'mp3' },
    { beatId: 'b2', licenseKey: 'wav' },
  ]);
  assert.equal(res.subtotal, 79.98);
  assert.equal(res.discount, 0);
  assert.equal(res.total, 79.98);
});

test('3 beats of mixed prices ($29.99, $49.99, $99.99): cheapest ($29.99) is FREE', () => {
  const res = calculateServerOrderPricing(makeStore(), [
    { beatId: 'b1', licenseKey: 'mp3' },
    { beatId: 'b2', licenseKey: 'wav' },
    { beatId: 'b3', licenseKey: 'stems' },
  ]);
  assert.equal(res.subtotal, 179.97);
  assert.equal(res.discount, 29.99);
  assert.equal(res.total, 149.98);
  assert.equal(res.items.filter((i) => i.isFreeBogo).length, 1);
  assert.equal(res.items.find((i) => i.isFreeBogo).beatId, 'b1');
});

test('4 beats of mixed prices: still 1 cheapest beat ($29.99) FREE', () => {
  const res = calculateServerOrderPricing(makeStore(), [
    { beatId: 'b1', licenseKey: 'mp3' },
    { beatId: 'b2', licenseKey: 'wav' },
    { beatId: 'b3', licenseKey: 'stems' },
    { beatId: 'b4', licenseKey: 'unlimited' },
  ]);
  assert.equal(res.subtotal, 379.96);
  assert.equal(res.discount, 29.99);
  assert.equal(res.total, 349.97);
});

test('5 beats with BUY2GET1: 1 cheapest free; with BUY3GET2: 2 cheapest free ($29.99 + $49.99 = $79.98)', () => {
  const fiveItems = [
    { beatId: 'b1', licenseKey: 'mp3' },
    { beatId: 'b2', licenseKey: 'wav' },
    { beatId: 'b3', licenseKey: 'stems' },
    { beatId: 'b4', licenseKey: 'stems' },
    { beatId: 'b5', licenseKey: 'unlimited' },
  ];
  const r21 = calculateServerOrderPricing(makeStore({ type: 'BUY2GET1' }), fiveItems);
  assert.equal(r21.discount, 29.99);

  const r32 = calculateServerOrderPricing(makeStore({ type: 'BUY3GET2' }), fiveItems);
  assert.equal(r32.discount, 79.98);
  assert.equal(r32.items.filter((i) => i.isFreeBogo).length, 2);
});

test('6 beats with BUY2GET1 repeatable=true gives 2 cheapest free; repeatable=false gives 1 free', () => {
  const sixItems = [
    { beatId: 'b1', licenseKey: 'mp3' },
    { beatId: 'b2', licenseKey: 'mp3' },
    { beatId: 'b3', licenseKey: 'wav' },
    { beatId: 'b4', licenseKey: 'wav' },
    { beatId: 'b5', licenseKey: 'stems' },
    { beatId: 'b6', licenseKey: 'unlimited' },
  ];
  const rep = calculateServerOrderPricing(makeStore({ type: 'BUY2GET1', repeatable: true }), sixItems);
  assert.equal(rep.discount, 59.98);
  assert.equal(rep.items.filter((i) => i.isFreeBogo).length, 2);

  const nonRep = calculateServerOrderPricing(makeStore({ type: 'BUY2GET1', repeatable: false }), sixItems);
  assert.equal(nonRep.discount, 29.99);
  assert.equal(nonRep.items.filter((i) => i.isFreeBogo).length, 1);
});

test('Removing 1 beat from 3-beat cart immediately removes bundle discount', () => {
  const afterRemove = calculateServerOrderPricing(makeStore(), [
    { beatId: 'b2', licenseKey: 'wav' },
    { beatId: 'b3', licenseKey: 'stems' },
  ]);
  assert.equal(afterRemove.discount, 0);
  assert.equal(afterRemove.total, 149.98);
});

test('Changing license of cheapest beat from MP3 ($29.99) to WAV ($49.99) updates FREE discount to $49.99', () => {
  const upgraded = calculateServerOrderPricing(makeStore(), [
    { beatId: 'b1', licenseKey: 'wav' },
    { beatId: 'b2', licenseKey: 'wav' },
    { beatId: 'b3', licenseKey: 'stems' },
  ]);
  assert.equal(upgraded.discount, 49.99);
  assert.equal(upgraded.total, 149.98);
});

test('Anti-stacking picks single best discount by default; stackWithPromo=true combines both', () => {
  const promo = {
    id: 'p1',
    code: 'SAVE10',
    discountType: 'percent',
    value: 10,
    minSubtotal: 0,
    maxUses: 10,
    usedCount: 0,
    active: true,
    expiresAt: null,
  };
  const threeMp3 = [
    { beatId: 'b1', licenseKey: 'mp3' },
    { beatId: 'b2', licenseKey: 'mp3' },
    { beatId: 'b3', licenseKey: 'mp3' },
  ];
  const noStack = calculateServerOrderPricing(makeStore({ stackWithPromo: false }, [promo]), threeMp3, 'SAVE10');
  assert.equal(noStack.discount, 29.99);
  assert.equal(noStack.appliedPromoCode, '');

  const stacked = calculateServerOrderPricing(makeStore({ stackWithPromo: true }, [promo]), threeMp3, 'SAVE10');
  assert.equal(stacked.discount, 35.99); // $29.99 bundle + 10% of remaining $59.98 ($6.00)
  assert.equal(stacked.appliedPromoCode, 'SAVE10');
});

console.log(`\nCART DEALS UNIT TESTS: ${passed} passed, 0 failed.`);
