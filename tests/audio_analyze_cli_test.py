#!/usr/bin/env python3
"""End-to-end test for the WAV analyzer CLI JSON contract."""
import json
import math
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("usage: audio_analyze_cli_test.py <analyzer-executable>")

    executable = Path(sys.argv[1])
    if not executable.is_file():
        raise AssertionError(f"analyzer executable not found: {executable}")

    with tempfile.TemporaryDirectory(prefix="aia-cli-test-") as directory:
        source = Path(directory) / 'stereo "fixture".wav'
        with wave.open(str(source), "wb") as wav_file:
            wav_file.setnchannels(2)
            wav_file.setsampwidth(2)
            wav_file.setframerate(48000)
            frames = bytearray()
            for sample_index in range(48000):
                phase = 2.0 * math.pi * 1000.0 * sample_index / 48000.0
                left = int(round(0.9 * 32767.0 * math.sin(phase)))
                right = int(round(0.45 * 32767.0 * math.sin(phase)))
                frames.extend(struct.pack("<hh", left, right))
            wav_file.writeframes(frames)

        completed = subprocess.run(
            [str(executable), str(source)],
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
        )
        if completed.returncode != 0:
            raise AssertionError(
                f"analyzer exited {completed.returncode}: {completed.stderr}"
            )

        report = json.loads(completed.stdout)
        assert report["schema_version"] == "1.0"
        assert report["status"] == "ok"
        assert report["analysis_type"] == "sample_peak_rms"
        assert report["source"]["file_name"] == source.name
        assert report["source"]["sample_rate_hz"] == 48000
        assert report["source"]["valid_bits_per_sample"] == 16
        assert report["source"]["channel_mask"] == 0
        assert report["source"]["channel_count"] == 2
        assert report["source"]["frame_count"] == 48000
        assert len(report["channels"]) == 2

        left, right = report["channels"]
        assert left["channel"] == 1
        assert right["channel"] == 2
        assert left["sample_count"] == right["sample_count"] == 48000
        assert math.isclose(left["sample_peak_dbfs"], 20.0 * math.log10(0.9), abs_tol=0.02)
        assert math.isclose(right["sample_peak_dbfs"], 20.0 * math.log10(0.45), abs_tol=0.02)
        for channel in (left, right):
            assert channel["true_peak_status"] == "available"
            assert channel["true_peak_reason"] is None
            assert channel["true_peak_oversampling_factor"] == 4
            assert channel["true_peak_oversampled_sample_rate_hz"] == 192000
            assert channel["true_peak_linear"] >= channel["sample_peak_linear"]
            assert math.isclose(
                channel["true_peak_dbtp"], 20.0 * math.log10(channel["true_peak_linear"]),
                abs_tol=0.01,
            )
        assert abs(left["true_peak_dbtp"] - 20.0 * math.log10(0.9)) < 0.03
        assert left["rms_dbfs"] > right["rms_dbfs"]
        stereo = report["stereo_metrics"]
        assert stereo is not None
        assert stereo["finite_pair_count"] == 48000
        assert stereo["correlation_valid"] is True
        assert math.isclose(stereo["correlation"], 1.0, abs_tol=1e-6)
        assert stereo["side_to_mid_valid"] is True
        limitations = " ".join(report["limitations"]).lower()
        assert "true peak is estimated" in limitations
        assert "momentary/short-term" in limitations
        loudness = report["loudness"]
        assert loudness["method"] == "ITU-R BS.1770-6 Annex 1"
        assert loudness["status"] == "available"
        assert loudness["reason"] is None
        assert isinstance(loudness["integrated_lufs"], float)
        assert abs(loudness["integrated_lufs"] - (-2.96)) < 0.12
        assert loudness["total_gating_blocks"] == 7
        assert loudness["relative_gated_blocks"] > 0

        waveform = report["waveform"]
        assert waveform["method"] == "min_max_envelope"
        assert waveform["source"] == "full_file"
        assert waveform["continuous_time"] is True
        assert waveform["points_per_channel"] == 512
        assert len(waveform["channels"]) == 2
        left_envelope, right_envelope = waveform["channels"]
        assert len(left_envelope["points"]) == len(right_envelope["points"]) == 512
        assert left_envelope["points"][0]["valid"] is True
        assert left_envelope["points"][0]["min"] < 0 < left_envelope["points"][0]["max"]
        assert right_envelope["points"][0]["max"] < left_envelope["points"][0]["max"]

        spectrum = report["spectrum"]
        assert spectrum["status"] == "available"
        assert spectrum["method"] == "third_octave_mean_power"
        assert spectrum["frame_size"] == 16384
        assert spectrum["windows_analyzed_per_channel"] == 2
        assert len(spectrum["bands"]) == 30
        one_kilohertz = next(band for band in spectrum["bands"] if band["center_hz"] == 1000)
        five_kilohertz = next(band for band in spectrum["bands"] if band["center_hz"] == 5000)
        assert one_kilohertz["valid"] is True
        assert one_kilohertz["rms_dbfs"] > -6.0
        assert one_kilohertz["valid_channel_count"] == 2
        assert five_kilohertz["valid"] is True
        assert five_kilohertz["rms_dbfs"] < -60.0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
