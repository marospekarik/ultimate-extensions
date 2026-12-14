# openai-images

Registers an `openai-images` model provider, so codemode's `models.generateImages` can call OpenAI's Images API with the `OPENAI_API_KEY` secret (⌘K → Secrets). It is for image generation only: it adds no chat models and never touches the built-in `openai` provider.

Models: `gpt-image-2.6-flare` (fast), `gpt-image-2.6-sunburst` (detail), `gpt-image-2`.

```js
const r = await models.generateImages({provider:'openai-images', id:'gpt-image-2.6-flare'}, {input:[{type:'text', text:'a red fox'}]}, {size:'1024x1024', metadata:{quality:'low'}})
```

Text only calls `images/generations`; adding image blocks to `input` calls `images/edits`. `size` and `metadata.quality` pass through. Cost per call is in `usage.cost.total`, computed from the response's token usage at $5/M text input, $8/M image input and $30/M image output.
