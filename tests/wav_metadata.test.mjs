import assert from "node:assert/strict";
import { test } from "node:test";
import { validateWavMetadata } from "../companion/wav-metadata.mjs";

test("preserves 24 valid signal bits in a 32-bit WAVE sample container", () => {
  assert.deepEqual(validateWavMetadata({
    bits_per_sample: 32, valid_bits_per_sample: 24,
    channel_mask: 3, channel_count: 2,
  }), { valid_bits_per_sample: 24, channel_mask: 3 });
});

test("supports legacy WAV reports without extensible metadata", () => {
  assert.deepEqual(validateWavMetadata({
    bits_per_sample: 24, channel_count: 2,
  }), { valid_bits_per_sample: 24, channel_mask: 0 });
});

test("rejects valid bit depths that exceed the sample container", () => {
  assert.throws(() => validateWavMetadata({
    bits_per_sample: 24, valid_bits_per_sample: 25, channel_count: 2,
  }), /gültige WAV-Bittiefe/);
});

test("rejects malformed or channel-inconsistent speaker masks", () => {
  assert.throws(() => validateWavMetadata({
    bits_per_sample: 16, channel_count: 2, channel_mask: 1,
  }), /passt nicht zur Kanalanzahl/);
  assert.throws(() => validateWavMetadata({
    bits_per_sample: 16, channel_count: 2, channel_mask: -1,
  }), /vorzeichenlose 32-Bit-Zahl/);
});
