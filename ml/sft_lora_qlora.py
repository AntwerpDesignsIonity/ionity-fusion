#!/usr/bin/env python3
"""Ionity Fusion — offline Knowledge Distillation SFT with LoRA/QLoRA (owner-run, never in request path).

Reads ONLY opted-in, de-identified examples from the AI Nest telemetry dataset
(`AEDi/<dev>/<workspace>/telemetry/deidentified.jsonl`). Raw AI logs and identifiers are never read here.
Requires optional open-source training deps: pip install datasets transformers peft trl bitsandbytes accelerate

Usage:
  python ml/sft_lora_qlora.py --dataset /path/to/deidentified.jsonl --base-model Qwen/Qwen2.5-0.5B-Instruct --output ./distill-lora
"""
import argparse
import json
import os
import re


def load_examples(path: str):
    rows = []
    seen = set()
    email = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
    token = re.compile(r"(?:sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{12,})")
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not item.get("deidentified"):
                continue
            text = token.sub("[TOKEN_REDACTED]", email.sub("[EMAIL_REDACTED]", str(item.get("content", ""))))
            prompt = str(item.get("title") or item.get("kind") or "Task")
            key = (prompt, text)
            if not text.strip() or key in seen:
                continue
            seen.add(key)
            rows.append({"prompt": prompt, "completion": text, "meta": {"kind": item.get("kind", "example"), "shards": item.get("shards", [])}})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", required=True, help="AI Nest deidentified.jsonl")
    ap.add_argument("--base-model", default="Qwen/Qwen2.5-0.5B-Instruct")
    ap.add_argument("--output", default="./distill-lora")
    ap.add_argument("--epochs", type=float, default=1.0)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--max-seq-len", type=int, default=1024)
    ap.add_argument("--qlora", action="store_true", help="Load base in 4-bit QLoRA mode (bitsandbytes)")
    ap.add_argument("--dry-run", action="store_true", help="Validate + count examples without training")
    args = ap.parse_args()

    rows = load_examples(args.dataset)
    if len(rows) < 8:
        raise SystemExit(f"Not enough opted-in de-identified examples ({len(rows)}). Need at least 8.")
    if args.dry_run:
        print(json.dumps({"ok": True, "examples": len(rows), "base_model": args.base_model, "qlora": args.qlora, "output": args.output}, indent=2))
        return

    # Lazy imports so dataset validation works without GPU/training deps installed.
    from datasets import Dataset
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, TrainingArguments
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from trl import SFTTrainer

    def format_row(row):
        return f"### Instruction\n{row['prompt']}\n\n### Response\n{row['completion']}"

    ds = Dataset.from_list([{**r, "text": format_row(r)} for r in rows]).train_test_split(test_size=0.1, seed=42)
    tok = AutoTokenizer.from_pretrained(args.base_model, trust_remote_code=False)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token

    model_kwargs = {"trust_remote_code": False}
    if args.qlora:
        model_kwargs["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype="bfloat16")
        model_kwargs["device_map"] = "auto"
    model = AutoModelForCausalLM.from_pretrained(args.base_model, **model_kwargs)
    if args.qlora:
        model = prepare_model_for_kbit_training(model)
    lora = LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM", target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"])
    model = get_peft_model(model, lora)
    os.makedirs(args.output, exist_ok=True)
    trainer = SFTTrainer(
        model=model,
        tokenizer=tok,
        train_dataset=ds["train"],
        eval_dataset=ds["test"],
        args=TrainingArguments(output_dir=args.output, num_train_epochs=args.epochs, learning_rate=args.lr, per_device_train_batch_size=1, gradient_accumulation_steps=8, logging_steps=5, save_strategy="epoch", bf16=True, report_to=[]),
        dataset_text_field="text",
        max_seq_length=args.max_seq_len,
    )
    trainer.train()
    trainer.save_model(args.output)
    tok.save_pretrained(args.output)
    with open(os.path.join(args.output, "dataset_manifest.json"), "w", encoding="utf-8") as fh:
        json.dump({"examples": len(rows), "base_model": args.base_model, "qlora": args.qlora, "policy": "POL 986 AED · de-identified opt-in only"}, fh, indent=2)
    print(f"Saved LoRA/QLoRA adapter to {args.output}")


if __name__ == "__main__":
    main()
