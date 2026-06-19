# Diagnostic AI API

Base URL:

```text
http://localhost:3001
```

Performance defaults:

```text
OLLAMA_NUM_CTX=4096
OLLAMA_KEEP_ALIVE=10m
```

`4096` keeps the model fully on GPU on this machine and is much faster for normal diagnostic chats. Increase it only when a very long conversation must be preserved.

API key:

```text
sk-gar-c12a714be19cfc5189994e68aaff0f88fb25950108b833599b9a8d2350cdca95
```

Use either header:

```text
Authorization: Bearer YOUR_API_KEY
```

or:

```text
x-api-key: YOUR_API_KEY
```

## List Models

```bash
curl http://localhost:3001/api/v1/models \
  -H "Authorization: Bearer sk-gar-c12a714be19cfc5189994e68aaff0f88fb25950108b833599b9a8d2350cdca95"
```

## Analyze Text Or Images

`media[].data` must be base64 image data without the `data:image/...;base64,` prefix.

```bash
curl http://localhost:3001/api/v1/analyze \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sk-gar-c12a714be19cfc5189994e68aaff0f88fb25950108b833599b9a8d2350cdca95" \
  -d '{
    "model": "qwen3.6:latest",
    "prompt": "Определи прибор и проблему. Дай план ремонта.",
    "media": [
      {
        "name": "photo.jpg",
        "mime": "image/jpeg",
        "data": "BASE64_IMAGE_HERE"
      }
    ]
  }'
```

Response:

```json
{
  "answer": "text from model",
  "model": "qwen3.6:latest"
}
```
