/**
 * Validation shared by the WAV importer and Companion review pipeline.
 * Legacy reports without WAVE_FORMAT_EXTENSIBLE metadata remain supported.
 */
export function validateWavMetadata(source) {
  if (!source || typeof source !== "object" || Array.isArray(source) ||
      !Number.isSafeInteger(source.bits_per_sample) ||
      source.bits_per_sample < 1 || source.bits_per_sample > 32 ||
      !Number.isSafeInteger(source.channel_count) ||
      source.channel_count < 1 || source.channel_count > 8) {
    throw new TypeError("Ungültige WAV-Container-Bittiefe oder Kanalanzahl.");
  }

  const validBits = source.valid_bits_per_sample ?? source.bits_per_sample;
  const channelMask = source.channel_mask ?? 0;
  if (!Number.isSafeInteger(validBits) ||
      validBits < 1 || validBits > source.bits_per_sample) {
    throw new TypeError("Die gültige WAV-Bittiefe muss zwischen 1 und der Container-Bittiefe liegen.");
  }
  if (!Number.isSafeInteger(channelMask) ||
      channelMask < 0 || channelMask > 0xffffffff) {
    throw new TypeError("Die WAVE-Lautsprecher-Maske muss eine vorzeichenlose 32-Bit-Zahl sein.");
  }

  if (channelMask !== 0) {
    let remaining = channelMask >>> 0;
    let speakers = 0;
    while (remaining !== 0) {
      remaining &= remaining - 1;
      speakers += 1;
    }
    if (speakers !== source.channel_count) {
      throw new TypeError("Die WAVE-Lautsprecher-Maske passt nicht zur Kanalanzahl.");
    }
  }

  return { valid_bits_per_sample: validBits, channel_mask: channelMask };
}
