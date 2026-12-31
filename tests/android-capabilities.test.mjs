import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateAndroidBrowserStep, webViewNotice } from '../src/platforms/android/capabilities.ts';

test('Android startup notice and script preflight reflect the active WebView', () => {
  const older = { browser: true, profiles: true, plugins: false, isolated: false, webViewVersion: '91.0.4472.114' };
  assert.match(webViewNotice(older), /WebView 91\.0\.4472\.114/);
  assert.doesNotMatch(webViewNotice(older), /HTTP/i);
  assert.doesNotMatch(webViewNotice({ ...older, webViewVersion: undefined }), /undefined/);
  for (const type of ['navigate-url', 'reload-page', 'go-back', 'go-forward', 'delay']) {
    assert.doesNotThrow(() => validateAndroidBrowserStep({ type }, older));
  }
  assert.throws(() => validateAndroidBrowserStep({ type: 'click-text' }, older), /点击文字.*隔离执行/);
  assert.throws(() => validateAndroidBrowserStep({ type: 'submit-form' }, older), /表单提交.*隔离执行/);
  const modern = { ...older, isolated: true };
  assert.equal(webViewNotice(modern), null);
  assert.doesNotThrow(() => validateAndroidBrowserStep({ type: 'click-text' }, modern));
});
