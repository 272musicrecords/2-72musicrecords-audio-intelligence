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
            wav_file.writeframes(struct.pack("<hhhh", 32767, 16384, -32768, -16384))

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
        assert report["source"]["frame_count"] == 2
        assert len(report["channels"]) == 2

        left, right = report["channels"]
        assert left["channel"] == 1
        assert right["channel"] == 2
        assert left["sample_count"] == right["sample_count"] == 2
        assert math.isclose(left["sample_peak_dbfs"], 0.0, abs_tol=1e-6)
        assert math.isclose(right["sample_peak_dbfs"], 20.0 * math.log10(0.5), abs_tol=1e-5)
        assert left["rms_dbfs"] > right["rms_dbfs"]
        stereo = report["stereo_metrics"]
        assert stereo is not None
        assert stereo["finite_pair_count"] == 2
        assert stereo["correlation_valid"] is True
        assert math.isclose(stereo["correlation"], 1.0, abs_tol=1e-6)
        assert stereo["side_to_mid_valid"] is True
        limitations = " ".join(report["limitations"]).lower()
        assert "true-peak" in limitations
        assert "lufs" in limitations
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
