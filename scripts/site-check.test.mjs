import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pages = ['index.html', 'lore.html', 'media.html', 'vault.html', 'admin/index.html'];

test('local page links and assets resolve to repository files', () => {
  const missing = [];

  for (const page of pages) {
    const html = readFileSync(path.join(root, page), 'utf8');
    const attributes = html.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi);
    for (const [, reference] of attributes) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference)) continue;
      const pathname = new URL(reference, 'https://redfeatherdynasty.test/' + page).pathname;
      const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const target = path.resolve(root, relativePath);
      if (!target.startsWith(root + path.sep) || !existsSync(target)) {
        missing.push(`${page}: ${reference}`);
      }
    }
  }

  assert.deepEqual(missing, [], 'Broken local links or assets:\n' + missing.join('\n'));
});

test('pledge and vault controls do not claim unavailable backend actions succeeded', () => {
  const home = readFileSync(path.join(root, 'index.html'), 'utf8');
  const media = readFileSync(path.join(root, 'media.html'), 'utf8');
  const vault = readFileSync(path.join(root, 'vault.html'), 'utf8');
  const usdcButtons = [...home.matchAll(/<button\b(?=[^>]*(?:data-usdc-sku=|id="(?:previewGenesisUsdcBtn|featureGenesisUsdcBtn)"))[^>]*>/g)];
  const vaultAssetButtons = [...vault.matchAll(/<button\b[^>]*data-vault-asset="[^"]+"[^>]*>/g)];

  assert.match(home, /formspree\.io\/f\/maqrrenn/);
  assert.match(home, /id="zone3PledgeForm" action="https:\/\/formspree\.io\/f\/maqrrenn"[^>]*method="POST"/);
  assert.ok(usdcButtons.length > 0, 'Expected storefront USDC controls');
  assert.ok(usdcButtons.every((button) => /\sdisabled(?:\s|>)/.test(button[0])));
  assert.doesNotMatch(home, /live Polygon|Dual-Rail Delivery|Instant Web3 Vault Unlock/i);
  assert.doesNotMatch(home, /eth_sendTransaction|api\/payments\/verify-usdc|\/api\/vault\//);
  assert.doesNotMatch(home, /Check-in recorded for|staged \(/i);
  assert.match(home, /id="oracleVaultCheckBtn"[^>]*disabled/);
  assert.doesNotMatch(home, /href=["']#["']/);
  assert.doesNotMatch(media, /href=["']#["']/);
  assert.match(media, /data-youtube-embed="genesis_video"/);
  assert.match(media, /data-youtube-embed="podcast_video"/);
  assert.doesNotMatch(vault, /\/api\/vault\//);
  assert.match(vault, /id="connectVaultWalletBtn"[^>]*disabled/);
  assert.ok(vaultAssetButtons.length > 0, 'Expected holder download controls');
  assert.ok(vaultAssetButtons.every((button) => /\sdisabled(?:\s|>)/.test(button[0])));
});
