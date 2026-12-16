/**
 * Zero-dependency RIFF/WAVE Decoder & Encoder (PCM8, PCM16, PCM24, PCM32, IEEE Float32/64)
 * Runs identically in Node.js (scripts/tests) and Browser (Reference Lab).
 */

export interface DecodedWav {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  audioFormat: number; // 1 = PCM, 3 = IEEE Float
  formatLabel: string;
  frameCount: number;
  durationSec: number;
  /** Per-channel normalized float64 samples in [-1, 1] (or raw float values for IEEE float) */
  channels: Float64Array[];
  /** Mono mixdown (channel 0 for mono, average for multi-channel) */
  mono: Float64Array;
}

export function decodeWavBuffer(input: ArrayBuffer | Uint8Array): DecodedWav {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.byteLength < 44) {
    throw new Error(`Invalid WAV buffer: too short (${bytes.byteLength} bytes)`);
  }

  const readFourCC = (offset: number) =>
    String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );

  if (readFourCC(0) !== 'RIFF' || readFourCC(8) !== 'WAVE') {
    throw new Error(`Invalid WAV header: expected RIFF/WAVE, got ${readFourCC(0)}/${readFourCC(8)}`);
  }

  let offset = 12;
  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readFourCC(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        throw new Error(`Invalid WAV fmt chunk size: ${chunkSize}`);
      }
      audioFormat = view.getUint16(payloadStart, true);
      numChannels = view.getUint16(payloadStart + 2, true);
      sampleRate = view.getUint32(payloadStart + 4, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);

      // Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE)
      if (audioFormat === 0xfffe && chunkSize >= 40) {
        audioFormat = view.getUint16(payloadStart + 24, true);
      }
    } else if (chunkId === 'data') {
      dataOffset = payloadStart;
      dataSize = Math.min(chunkSize, bytes.byteLength - payloadStart);
      break;
    }

    // Chunks are word-aligned (even byte boundary)
    offset = payloadStart + chunkSize + (chunkSize & 1);
  }

  if (dataOffset < 0 || numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    throw new Error('Malformed WAV file: missing fmt or data chunk');
  }

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const frameCount = Math.floor(dataSize / blockAlign);

  const channels: Float64Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(new Float64Array(frameCount));
  }

  for (let i = 0; i < frameCount; i++) {
    const framePos = dataOffset + i * blockAlign;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = framePos + ch * bytesPerSample;
      let val = 0;

      if (audioFormat === 1) {
        if (bitsPerSample === 8) {
          val = (bytes[pos] - 128) / 128.0;
        } else if (bitsPerSample === 16) {
          val = view.getInt16(pos, true) / 32768.0;
        } else if (bitsPerSample === 24) {
          let s24 = bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16);
          if (s24 & 0x800000) s24 |= ~0xffffff;
          val = s24 / 8388608.0;
        } else if (bitsPerSample === 32) {
          val = view.getInt32(pos, true) / 2147483648.0;
        } else {
          throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}`);
        }
      } else if (audioFormat === 3) {
        if (bitsPerSample === 32) {
          val = view.getFloat32(pos, true);
        } else if (bitsPerSample === 64) {
          val = view.getFloat64(pos, true);
        } else {
          throw new Error(`Unsupported IEEE Float bit depth: ${bitsPerSample}`);
        }
      } else {
        throw new Error(`Unsupported WAV audioFormat tag: ${audioFormat}`);
      }

      channels[ch][i] = val;
    }
  }

  const mono = new Float64Array(frameCount);
  if (numChannels === 1) {
    mono.set(channels[0]);
  } else {
    const invCh = 1.0 / numChannels;
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch++) sum += channels[ch][i];
      mono[i] = sum * invCh;
    }
  }

  const formatLabel =
    audioFormat === 3 ? `IEEE_FLOAT_${bitsPerSample}` : `PCM_${bitsPerSample}`;

  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    audioFormat,
    formatLabel,
    frameCount,
    durationSec: frameCount / sampleRate,
    channels,
    mono,
  };
}

export function encodeWavPcm16(samples: Float64Array | Float32Array, sampleRate: number): Uint8Array {
  const numFrames = samples.length;
  const dataSize = numFrames * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numFrames; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, int16)), true);
  }

  return bytes;
}

export function encodeWavFloat32(samples: Float64Array | Float32Array, sampleRate: number): Uint8Array {
  const numFrames = samples.length;
  const dataSize = numFrames * 4;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true); // IEEE float
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numFrames; i++) {
    view.setFloat32(44 + i * 4, samples[i], true);
  }

  return bytes;
}
