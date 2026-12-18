import { aspectRatios, nanoBananaModel, readOpenRouterKey } from './nano-banana.mjs';
import { openRouterFetch } from './openrouter-proxy.mjs';

export const openRouterModel = 'google/' + nanoBananaModel;
const endpoint = 'https://openrouter.ai/api/v1/images';

function errorMessage(status, error) {
  const prefix = 'OpenRouter 图片 API 返回 HTTP ' + status + '。';
  switch (status) {
    case 401: return prefix + '密钥无效、已撤销或已过期。';
    case 402: return prefix + '账户余额不足，或本次请求超出可用预算。';
    case 403:
      if (/model is not available in your region/i.test(error?.message ?? '')) {
        return prefix + 'OpenRouter 表示当前请求地区无法使用 Nano Banana 3。';
      }
      if (error?.metadata?.limit_source === 'openrouter_key_limit') return prefix + '已达到这把密钥的支出上限。';
      return prefix + '服务拒绝了本次生成请求。';
    case 429: return prefix + '当前请求被限流。';
    default: return prefix;
  }
}

export async function openRouterNanoBanana({ input, aspect = '1:1', size = '2K', request = openRouterFetch, timeoutMs = 300_000 }) {
  if (!aspectRatios.includes(aspect) || !['1K', '2K', '4K'].includes(size)) {
    throw new Error('请使用受支持的画幅和 1K、2K、4K 分辨率。');
  }
  const key = readOpenRouterKey();
  const references = input.filter(item => item.type === 'image').map(({ mime_type, data }) => ({
    type: 'image_url', image_url: { url: 'data:' + mime_type + ';base64,' + data },
  }));
  const prompt = input.filter(item => item.type === 'text').map(item => item.text).join('\n');
  if (references.length > 14) throw new Error('Nano Banana 3 最多接受 14 张参考图。');
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException('OpenRouter 图片请求超时。', 'TimeoutError');
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  let response;
  let value;
  try {
    const readResponse = async () => {
      response = await request(endpoint, {
        method: 'POST', redirect: 'error',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: openRouterModel, prompt, aspect_ratio: aspect, resolution: size,
          output_format: 'png', background: 'transparent', response_format: 'b64_json',
          provider: { only: ['google-vertex'], allow_fallbacks: false },
          ...(references.length ? { input_references: references } : {}),
        }),
        signal: controller.signal,
      });
      return response.json().catch(error => {
        if (response.ok) throw error;
        return {};
      });
    };
    value = await Promise.race([readResponse(), deadline]);
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('OpenRouter 图片请求超时。');
    throw new Error(response ? 'OpenRouter 图片响应无法读取。' : '无法连接 OpenRouter 图片 API。');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(errorMessage(response.status, value?.error));
  const images = (Array.isArray(value?.data) ? value.data : [])
    .filter(item => typeof item?.b64_json === 'string' && item.b64_json)
    .map(item => Buffer.from(item.b64_json, 'base64'));
  if (!images.length) throw new Error('OpenRouter 未返回 PNG 图像。');
  return images;
}
