import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultAiSettings,
  validateAiSettingsPatch,
  validateExternalAiBaseUrl,
} from './aiSettingsLogic.ts';

test('validateAiSettingsPatch accepts valid provider switch and model names', () => {
  const base = createDefaultAiSettings();
  const res = validateAiSettingsPatch(
    {
      provider: 'openai_compatible',
      geminiThinkingLevel: 'HIGH',
      openaiPreset: 'qwen',
      openaiChatModel: 'qwen-plus',
      openaiVisionModel: 'qwen-vl-max',
      openaiSttModel: 'whisper-1',
      sttStrategy: 'provider',
      defaultPaymentMethod: '支付宝',
      customInstruction: '公司聚餐备注可报销',
    },
    base,
  );
  assert.equal(res.ok, true);
  assert.ok(res.settings);
  assert.equal(res.settings.provider, 'openai_compatible');
  assert.equal(res.settings.openaiVisionModel, 'qwen-vl-max');
  assert.equal(res.settings.defaultPaymentMethod, '支付宝');
});

test('validateAiSettingsPatch rejects malformed model names', () => {
  const base = createDefaultAiSettings();
  const res = validateAiSettingsPatch(
    { openaiChatModel: 'bad model name with spaces; rm -rf /' },
    base,
  );
  assert.equal(res.ok, false);
  assert.ok(res.errors.length > 0);
});

test('validateExternalAiBaseUrl allows HTTPS public hosts and blocks SSRF/metadata targets', () => {
  const ok = validateExternalAiBaseUrl('https://api.deepseek.com/v1/', false);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.normalizedUrl, 'https://api.deepseek.com/v1');
    assert.equal(ok.host, 'api.deepseek.com');
  }

  assert.equal(validateExternalAiBaseUrl('http://169.254.169.254/latest/meta-data', true).ok, false);
  assert.equal(validateExternalAiBaseUrl('https://169.254.169.254/v1', true).ok, false);
  assert.equal(validateExternalAiBaseUrl('https://10.0.0.5/v1', true).ok, false);
  assert.equal(validateExternalAiBaseUrl('https://192.168.1.10/v1', true).ok, false);
  assert.equal(validateExternalAiBaseUrl('http://api.openai.com/v1', false).ok, false);

  // Local Ollama requires explicit ALLOW_LOCAL_AI_ENDPOINT=true (for both http and https)
  assert.equal(validateExternalAiBaseUrl('http://localhost:11434/v1', false).ok, false);
  assert.equal(validateExternalAiBaseUrl('https://localhost:11434/v1', false).ok, false);
  assert.equal(validateExternalAiBaseUrl('https://127.0.0.2/v1', true).ok, false);
  const localOk = validateExternalAiBaseUrl('http://localhost:11434/v1', true);
  assert.equal(localOk.ok, true);
});
