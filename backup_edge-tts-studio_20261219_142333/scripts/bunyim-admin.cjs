const crypto = require('node:crypto');
const path = require('node:path');
const readline = require('node:readline');

const LICENSE_HMAC_SECRET = 'BYP-98c4a12f-BUNYIM-STUDIO-PRO-2026-KHM-SECRET';

function hashDeviceScope(deviceId) {
  return crypto
    .createHash('sha256')
    .update(deviceId.trim().toUpperCase())
    .digest('hex')
    .toUpperCase()
    .slice(0, 8);
}

function generateKey(plan, targetDeviceId) {
  const scope =
    targetDeviceId && targetDeviceId.trim()
      ? hashDeviceScope(targetDeviceId)
      : 'ALL';
  const nonce = crypto.randomBytes(3).toString('hex').toUpperCase();
  const core = `${plan}-${scope}-${nonce}`;
  const sig = crypto
    .createHmac('sha256', LICENSE_HMAC_SECRET)
    .update(core)
    .digest('hex')
    .toUpperCase()
    .slice(0, 12);
  return `BYP-${core}-${sig}`;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--key') {
    const plan = (args[1] || '1M').toUpperCase();
    const device = args[2] || '';
    console.log(generateKey(plan, device));
    return;
  }

  if (args[0] === '--release') {
    const { buildCustomerReleaseBundle } = require(path.join(
      __dirname,
      '..',
      'dist-electron',
      'releaseBuilder.js'
    ));
    const version = args[1] || '1.0.0';
    const notes = args[2] || '- Improve Speed\n- Fix Error';
    const downloadUrl = args[3] || '';
    const res = await buildCustomerReleaseBundle({ version, notes, downloadUrl });
    console.log('PORTABLE_DIR:', res.portableDir);
    console.log('PORTABLE_ZIP:', res.zipPath);
    console.log('UPDATE_MANIFEST:', res.manifestPath);
    return;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const ask = (q) => new Promise((r) => rl.question(q, r));

  console.log('=== BUNYIM STUDIO PRO - OWNER KEYGEN & RELEASE MANAGER ===');
  console.log('1) Generate 1 Month Key (1M)');
  console.log('2) Generate 3 Months Key (3M)');
  console.log('3) Generate 1 Year Key (1Y)');
  console.log('4) Generate Lifetime Key (LIFE)');
  console.log('5) Build Customer Portable Release (.zip + update.json)');

  const choice = (await ask('Select option [1-5]: ')).trim();
  if (['1', '2', '3', '4'].includes(choice)) {
    const planMap = { 1: '1M', 2: '3M', 3: '1Y', 4: 'LIFE' };
    const dev = (
      await ask('Customer Device ID (leave blank for Any PC): ')
    ).trim();
    const key = generateKey(planMap[choice], dev);
    console.log('\nGenerated License Key:\n  ' + key + '\n');
  } else if (choice === '5') {
    const ver = (await ask('Version (e.g. 1.0.1): ')).trim() || '1.0.1';
    const url = (await ask('Remote update .zip URL (optional): ')).trim();
    const notes =
      (await ask('Update notes (e.g. - Improve Speed): ')).trim() ||
      '- Improve Speed\n- Fix Error';
    const { buildCustomerReleaseBundle } = require(path.join(
      __dirname,
      '..',
      'dist-electron',
      'releaseBuilder.js'
    ));
    console.log('Building portable package...');
    const res = await buildCustomerReleaseBundle({
      version: ver,
      notes,
      downloadUrl: url,
    });
    console.log('\nDone!');
    console.log('Customer ZIP:', res.zipPath);
    console.log('Update Manifest:', res.manifestPath);
  }
  rl.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
