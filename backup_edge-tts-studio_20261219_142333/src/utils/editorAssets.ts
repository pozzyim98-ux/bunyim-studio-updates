export function renderStickerPngDataUrl(emojiOrText: string, badgeBg?: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, 256, 256);

  if (badgeBg) {
    ctx.fillStyle = badgeBg;
    ctx.beginPath();
    ctx.roundRect(18, 56, 220, 144, 34);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const isShortEmoji = emojiOrText.length <= 4;
  ctx.font = isShortEmoji
    ? '144px "Segoe UI Emoji", "Apple Color Emoji", sans-serif'
    : 'bold 42px "Khmer OS Siemreap", "Segoe UI", sans-serif';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(emojiOrText, 128, 128, 210);

  return canvas.toDataURL('image/png');
}

export function renderAiAvatarPngDataUrl(
  presetName: string,
  subtitle: string,
  accentHex: string
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 420;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, 360, 420);

  // Outer card / studio frame
  const grad = ctx.createLinearGradient(0, 0, 360, 420);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(1, '#1e293b');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(16, 16, 328, 388, 36);
  ctx.fill();

  ctx.lineWidth = 5;
  ctx.strokeStyle = accentHex;
  ctx.stroke();

  // Avatar circular backdrop
  ctx.save();
  ctx.beginPath();
  ctx.arc(180, 158, 92, 0, Math.PI * 2);
  ctx.fillStyle = `${accentHex}33`;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = accentHex;
  ctx.stroke();
  ctx.clip();

  // Stylized presenter silhouette
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.arc(180, 134, 38, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(180, 245, 74, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Live Voice indicator pill
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.roundRect(114, 266, 132, 32, 16);
  ctx.fill();
  ctx.fillStyle = '#090d16';
  ctx.font = 'bold 18px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AI PRESENTER', 180, 282);

  // Presenter label
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px "Khmer OS Siemreap", "Segoe UI", sans-serif';
  ctx.fillText(presetName, 180, 330, 290);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '18px "Khmer OS Siemreap", "Segoe UI", sans-serif';
  ctx.fillText(subtitle || 'Khmer Voice Studio', 180, 366, 290);

  return canvas.toDataURL('image/png');
}

export function renderAiMediaCardPngDataUrl(
  promptText: string,
  styleId: 'cinematic' | 'neon' | 'khmer_gold' | 'minimal'
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const palettes = {
    cinematic: ['#070b14', '#162447', '#38bdf8'],
    neon: ['#140529', '#3b0764', '#f472b6'],
    khmer_gold: ['#1b1104', '#451a03', '#fbbf24'],
    minimal: ['#0f172a', '#1e293b', '#34d399'],
  } as const;
  const [c1, c2, accent] = palettes[styleId];

  const bg = ctx.createLinearGradient(0, 0, 1280, 720);
  bg.addColorStop(0, c1);
  bg.addColorStop(1, c2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1280, 720);

  // Ambient glow orbs
  const orb = ctx.createRadialGradient(640, 340, 20, 640, 340, 440);
  orb.addColorStop(0, `${accent}44`);
  orb.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, 1280, 720);

  // Border frame
  ctx.strokeStyle = `${accent}88`;
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, 1208, 648);

  // Text
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.font = 'bold 28px "Segoe UI", sans-serif';
  ctx.fillText('BUNYIM AI GENERATED MEDIA', 640, 230);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 58px "Khmer OS Siemreap", "Segoe UI", sans-serif';
  const clean = (promptText || 'BUNYIM STUDIO PRO').trim();
  const lines = clean.length > 34 ? [clean.slice(0, 34), clean.slice(34, 68)] : [clean];
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, 640, 360 + idx * 78, 1080);
  });

  return canvas.toDataURL('image/png');
}
