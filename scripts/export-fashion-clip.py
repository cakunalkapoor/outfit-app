#!/usr/bin/env python3
"""Export a Fashion-CLIP checkpoint to ONNX for the app's Local CLIP detector.

patrickjohncyh/fashion-clip ships only PyTorch weights, so transformers.js can't
load it directly. This script converts it to the ONNX layout the app's
`zero-shot-image-classification` pipeline expects — a **combined** CLIP model
(single graph taking both image + text, emitting `logits_per_image`):

    <output>/
      config.json  preprocessor_config.json  tokenizer.json  tokenizer_config.json
      vocab.json   merges.txt                special_tokens_map.json
      onnx/
        model.onnx            # fp32 combined CLIP
        model_quantized.onnx  # int8 — what dtype:'q8' loads (≈150MB)

NOTE on layout: the app uses transformers.js's pipeline, which needs the COMBINED
`onnx/model.onnx`. A split vision_model/text_model export will NOT work with the
pipeline (it looks for a single model file). `optimum` produces the combined form.

Usage
-----
    # Python 3.10–3.12 recommended (torch wheels). In a fresh venv:
    pip install "optimum[exporters]>=1.20" onnx "onnxruntime>=1.17"
    python scripts/export-fashion-clip.py                  # -> models/fashion-clip
    python scripts/export-fashion-clip.py --model patrickjohncyh/fashion-clip \
        --output models/fashion-clip --opset 14

Then point the app at it (Settings → "Local CLIP Model"):
    • Local folder:  /absolute/path/to/outfit-app/models/fashion-clip
    • Or upload to the Hub and use the repo id:
          huggingface-cli upload <you>/fashion-clip-onnx models/fashion-clip
      then set the model to "<you>/fashion-clip-onnx".

No-export alternative (recommended): set the model to "ff13/fashion-clip", a
pre-converted Fashion-CLIP that already ships the combined transformers.js ONNX.
"""

import argparse
import shutil
from pathlib import Path


def export_combined(model_id: str, out_dir: Path, opset: int) -> None:
    """Export the combined CLIP model with optimum, then arrange the tfjs layout."""
    from optimum.exporters.onnx import main_export

    tmp = out_dir.with_name(out_dir.name + "_raw")
    if tmp.exists():
        shutil.rmtree(tmp)

    print(f"Exporting {model_id} → ONNX (task=zero-shot-image-classification, opset={opset}) …")
    main_export(
        model_name_or_path=model_id,
        output=tmp,
        task="zero-shot-image-classification",
        opset=opset,
        do_validation=False,
    )

    onnx_dir = out_dir / "onnx"
    onnx_dir.mkdir(parents=True, exist_ok=True)

    # Move the model graph (+ any external-weights file) under onnx/.
    for f in tmp.iterdir():
        if f.suffix == ".onnx" or f.name.endswith(".onnx_data"):
            shutil.move(f.as_posix(), (onnx_dir / f.name).as_posix())
        else:
            # config.json, preprocessor_config.json, tokenizer files → repo root.
            shutil.move(f.as_posix(), (out_dir / f.name).as_posix())
    shutil.rmtree(tmp)

    # transformers.js loads onnx/model.onnx by default; make sure that's the name.
    produced = list(onnx_dir.glob("*.onnx"))
    if not (onnx_dir / "model.onnx").exists() and produced:
        shutil.move(produced[0].as_posix(), (onnx_dir / "model.onnx").as_posix())


def quantize(out_dir: Path) -> None:
    from onnxruntime.quantization import quantize_dynamic, QuantType

    src = out_dir / "onnx" / "model.onnx"
    dst = out_dir / "onnx" / "model_quantized.onnx"
    print(f"Quantizing (int8) → {dst}")
    quantize_dynamic(src.as_posix(), dst.as_posix(), weight_type=QuantType.QUInt8)


def main() -> None:
    ap = argparse.ArgumentParser(description="Export Fashion-CLIP to combined ONNX for transformers.js")
    ap.add_argument("--model", default="patrickjohncyh/fashion-clip", help="HF model id to export")
    ap.add_argument("--output", default="models/fashion-clip", help="output directory")
    ap.add_argument("--opset", type=int, default=14, help="ONNX opset version")
    ap.add_argument("--no-quantize", action="store_true", help="skip the int8 quantized variant")
    args = ap.parse_args()

    out_dir = Path(args.output)
    if out_dir.exists():
        print(f"Output {out_dir} exists — removing.")
        shutil.rmtree(out_dir)

    export_combined(args.model, out_dir, args.opset)
    if not args.no_quantize:
        quantize(out_dir)

    print("\nDone. Exported to", out_dir.resolve())
    print("Set Settings → Local CLIP Model to this absolute path, or upload it to the Hub.")
    print("(Or skip exporting entirely and use the pre-converted 'ff13/fashion-clip'.)")


if __name__ == "__main__":
    main()
