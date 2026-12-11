import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contraste, couleurHc, ecart } from '../src/web/couleurs.ts';

// [fond des cartes, accent, couleur des graphiques (accent ou noir/blanc lisible)] des 16 thèmes
const THEMES: [string, string, string][] = [
  ['#1F1F1F', '#FF9800', '#FF9800'], ['#102A3D', '#00A1DE', '#00A1DE'], ['#2A1C14', '#C28E5C', '#C28E5C'],
  ['#001F00', '#00FF00', '#00FF00'], ['#2B0057', '#00FFD5', '#00FFD5'], ['#2E004F', '#FF2CF7', '#FF2CF7'],
  ['#D6EEF9', '#00A1DE', '#000000'], ['#D4D7DB', '#6B7C93', '#000000'], ['#EFE6DC', '#D8B892', '#000000'],
  ['#F5E6CC', '#F2B705', '#000000'], ['#0083A1', '#FF4FD8', '#000000'], ['#E63B10', '#00E5FF', '#000000'],
  ['#5B00C9', '#39FF14', '#39FF14'], ['#E6D800', '#0066FF', '#000000'], ['#004D40', '#FFEB3B', '#FFEB3B'],
  ['#F2C94C', '#8B3A1A', '#8B3A1A'],
];

test('HC : lisible sur le fond et distincte de HP pour chaque thème', () => {
  for (const [fond, accent, hp] of THEMES) {
    const hc = couleurHc(hp, accent, fond);
    assert.ok(hc, `aucune couleur pour ${accent}`);
    assert.match(hc, /^#[0-9A-F]{6}$/);
    assert.ok(contraste(hc, fond) >= 3, `${hc} peu lisible sur ${fond}`);
    assert.ok(ecart(hc, hp) >= 20, `${hc} trop proche de ${hp}`);
  }
});

test('HC : teinte opposée à HP quand HP est coloré', () => {
  const hc = couleurHc('#FF9800', '#FF9800', '#1F1F1F')!;   // orange → bleu
  const [r, , b] = [1, 3, 5].map(i => parseInt(hc.slice(i, i + 2), 16));
  assert.ok(b > r, `${hc} devrait tirer vers le bleu`);
});
