import {ensure} from './policy.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function measuredUsage(usage = {}) {
  if (!usage || typeof usage !== 'object') return null;
  const input = count(usage.prompt_tokens ?? usage.input_tokens);
  const output = count(usage.completion_tokens ?? usage.output_tokens);
  const total = count(usage.total_tokens) ?? (input !== null && output !== null ? count(input + output) : null);
  if (total === null) return null;
  return {input, output, total, cached:count(usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens),
    reasoning:count(usage.completion_tokens_details?.reasoning_tokens)};
}

export function reserveForChat(body) {
  ensure(Array.isArray(body.messages) && body.messages.length > 0 && body.messages.length <= 256 &&
    body.stream === false && Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0 && body.max_tokens <= 32768,
    'model_request','消息或输出上限无效。');
  ensure(body.messages.every(m=>m&&['system','user','assistant','tool','developer'].includes(m.role)&&
    (typeof m.content==='string'||m.content==null&&Array.isArray(m.tool_calls))), 'model_request','此网关只接受文本对话和工具调用。');
  // A reservation is an estimate. The provider's receipt settles the request.
  const bytes = Buffer.byteLength(JSON.stringify([body.messages, body.tools || [], body.response_format || null]));
  return bytes + 16 * body.messages.length + 32 + body.max_tokens;
}
