# THX-01 decision model (ONNX, weight-only 8-bit)

THX-01 by HAL-X AI (Apache 2.0, see `LICENSE` and `NOTICE`), source checkpoint
[doofz/THX-01](https://huggingface.co/doofz/THX-01). A 322M-parameter mmBERT encoder plus a small
decision head: it reads a state and a question with its options, and scores every option in one
forward pass. No text is generated.

## Files

| file | what |
|---|---|
| `thx01.onnx` | the model, 271 MB, sha256 `e0d68bc10e94a87a533e2abace8f41b39de1ed2becc57a8ca8e76322ca331b17` |
| `tokenizer/` | Hugging Face fast tokenizer (Gemma-style, 256k vocabulary) |
| `rl_agent_config.json` | calibration temperatures and limits (`max_len`, `head_max_len`) |
| `config.json` | original model config |

## Model contract (batch 1)

Inputs:

| name | type | shape | value |
|---|---|---|---|
| `input_ids` | int64 | [1, S], S ≤ 1024 | token ids, see "Sequence" |
| `attention_mask` | int64 | [1, S] | all 1 |
| `marker_pos` | int64 | [1, K], K ≤ 64 | position of each option's `<mask>` token |
| `marker_mask` | bool | [1, K] | all true |
| `qtype` | int64 | [1] | 0 = choice, 1 = score, 2 = noul (yes/no) |

Outputs: `logits` float32 [1, K] (one per option), `act_logits` float32 [1, 2] (unused).

### Sequence

```
[CLS] "<type> question: <instructions>" [SEP] [MASK] " opt0" [MASK] " opt1" ... [SEP] <state> [SEP]
```

- `<type>` is `choice`, `score` or `noul`. `[CLS]` is `<bos>`, `[SEP]` is `<eos>`, `[MASK]` is `<mask>`; all
  pieces are tokenized without special tokens.
- Each option is cut to 48 tokens after its `[MASK]`. The question and options share a budget of
  `max(head_max_len, 24 + Σ min(49, option tokens + 1))` tokens, at most 512 (`head_max_len` is 256). When the
  options overflow it, each is cut to `max(4, (budget - 16) / K)` tokens; the question gets what is left, at
  least 8 tokens.
- Option text: for `choice` it is `key: description` (or `key` alone). For `noul` it is always two options,
  `false: <false criterion>` then `true: <true criterion>`; the defaults are
  `no, the statement does not hold` and `yes, the statement holds`. For `score` it is `level i: <text>`.
- The state fills what is left of the 1,024 tokens and is cut from the **end**. For a chat, send only the
  last few turns (about 300 tokens keeps it under 200 ms on a flagship phone).

The reference implementation is `build_sequence` in the upstream `thx01/common.py`.

### Calibration

`p = softmax(logits / T)`, with `T` from `rl_agent_config.json`: `temperature_by_options["<type>:<bucket>"]`,
bucket `2`, `3-5`, `6-10` or `11+` by option count, falling back to `temperature[qtype]`; clamp T to
[0.5, 5.0]. For `noul`, P(yes) is `p[1]`.

## Conversion

Exported from PyTorch with the torch dynamo ONNX exporter (IR 10, opset 21, `com.microsoft` ops). Then
weight-only quantized with onnxruntime's `MatMulNBitsQuantizer`: MatMul weights 8-bit, the embedding table
4-bit, symmetric blocks of 32, `accuracy_level` 4. On 40 test decisions, probabilities stayed within 0.06 of the
PyTorch model and no decision changed. Dynamic int8 quantization changed 10 of 40 decisions, and 4-bit matmuls
changed 6, so neither is used.

Checked on onnxruntime 1.27.0 (the app's pinned native version) and 1.32.0, on Windows x64 and on a Galaxy
S25+ (Snapdragon 8 Elite, CPU, 6 threads): 47 ms for 95 tokens, 161 ms for 272 tokens, about 1.6 s for
1,019 tokens, about 420 MB peak memory.
