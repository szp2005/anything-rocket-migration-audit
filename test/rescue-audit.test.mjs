import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';

const CLI_PATH = path.resolve('./rescue-audit.mjs');

describe('rescue-audit CLI', () => {
  let tmpDir;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rescue-audit-test-'));
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('Anything full-stack export', async () => {
    const projDir = path.join(tmpDir, 'anything-fullstack');
    await fs.mkdir(projDir, { recursive: true });
    
    // Create sql dump with schema-qualified IF NOT EXISTS auth table
    await fs.writeFile(path.join(projDir, 'db.sql'), `CREATE TABLE IF NOT EXISTS public."auth_users" (id int);`);
    
    // Create code file with .created.app and webhooks
    await fs.writeFile(path.join(projDir, 'index.js'), `
      const url = "https://my-app.created.app";
      app.post('/webhook', (req, res) => {});
      app.get('/api/auth/callback/google', () => {});
    `);
    
    // Create package.json
    await fs.writeFile(path.join(projDir, 'package.json'), JSON.stringify({
      dependencies: { "express": "4.18" }
    }));
    
    // Create .env with secret
    const rawSecret = "sk_live_1234567890abcdef";
    await fs.writeFile(path.join(projDir, '.env'), `STRIPE_KEY=${rawSecret}\n`);

    const outMd = path.join(projDir, 'MIGRATION-AUDIT.md');
    
    const out = execSync(`node ${CLI_PATH} ${projDir} --out ${outMd}`, { encoding: 'utf8' });
    
    // verify output does NOT contain raw secret
    assert.ok(!out.includes(rawSecret), "Raw secret leaked in stdout!");
    assert.ok(out.includes('REDACTED'), "Did not redact secret in stdout!");
    assert.ok(out.includes('$499'), "Should be $499 tier");
    
    const mdContent = await fs.readFile(outMd, 'utf8');
    assert.ok(!mdContent.includes(rawSecret), "Raw secret leaked in markdown!");
    assert.ok(mdContent.includes('REDACTED'), "Did not redact secret in markdown!");
    assert.ok(mdContent.includes('$499'), "Should be $499 tier in MD");
  });

  test('Rocket.new Next.js export with placeholder env.json and git branch', async () => {
    const projDir = path.join(tmpDir, 'rocket-nextjs');
    await fs.mkdir(projDir, { recursive: true });
    
    // Create .git/HEAD
    await fs.mkdir(path.join(projDir, '.git'), { recursive: true });
    await fs.writeFile(path.join(projDir, '.git', 'HEAD'), `ref: refs/heads/rocket-update\n`);
    
    // Create env.json
    await fs.writeFile(path.join(projDir, 'env.json'), JSON.stringify({
      "DATABASE_URL": "YOUR_DATABASE_URL",
      "NEXT_PUBLIC_API": "PLACEHOLDER_API"
    }));
    
    // Create package.json
    await fs.writeFile(path.join(projDir, 'package.json'), JSON.stringify({
      dependencies: { "next": "14" }
    }));
    
    const out = execSync(`node ${CLI_PATH} ${projDir} --json`, { encoding: 'utf8' });
    const data = JSON.parse(out);
    
    assert.ok(data.platforms.includes('Rocket.new (DhiWise)'), "Did not detect Rocket.new");
    assert.ok(data.frameworks.includes('Next.js'), "Did not detect Next.js");
    assert.ok(data.tier === '$199 Frontend Rescue', "Expected $199 for frontend with no DB");
    
    // Assert hazards
    const hazards = data.hazards.join(' ');
    assert.ok(hazards.includes('rocket-update'), "Did not detect rocket-update branch");
    assert.ok(hazards.includes('Placeholder secret') && hazards.includes('DATABASE_URL'), "Did not flag DATABASE_URL as placeholder hazard");
    assert.ok(hazards.includes('Placeholder secret') && hazards.includes('NEXT_PUBLIC_API'), "Did not flag NEXT_PUBLIC_API as placeholder hazard");
  });

  test('Rocket.new Flutter export', async () => {
    const projDir = path.join(tmpDir, 'rocket-flutter');
    await fs.mkdir(projDir, { recursive: true });
    
    await fs.writeFile(path.join(projDir, 'pubspec.yaml'), `name: flutter_app`);
    
    const out = execSync(`node ${CLI_PATH} ${projDir} --json`, { encoding: 'utf8' });
    const data = JSON.parse(out);
    
    assert.ok(data.tier === '$999 Complex / Multi-App / Flutter', "Should be $999 tier");
    assert.ok(data.frameworks.includes('Flutter'), "Did not detect Flutter");
  });

  test('Clean static frontend export', async () => {
    const projDir = path.join(tmpDir, 'clean-static');
    await fs.mkdir(projDir, { recursive: true });
    
    await fs.writeFile(path.join(projDir, 'index.html'), `<html><body>Hello</body></html>`);
    await fs.writeFile(path.join(projDir, 'package.json'), JSON.stringify({
      dependencies: { "vite": "5" }
    }));
    
    const out = execSync(`node ${CLI_PATH} ${projDir} --json`, { encoding: 'utf8' });
    const data = JSON.parse(out);
    
    assert.ok(data.tier === '$199 Frontend Rescue', "Should be $199 tier");
    assert.ok(data.frameworks.includes('Vite/React'), "Did not detect Vite/React");
  });

  test('Static Anything frontend export stays $199 and avoids absolute host paths', async () => {
    const projDir = path.join(tmpDir, 'anything-static-only');
    await fs.mkdir(projDir, { recursive: true });
    await fs.writeFile(path.join(projDir, 'index.html'), `<a href="https://demo.created.app">Demo</a>`);
    await fs.writeFile(path.join(projDir, 'package.json'), JSON.stringify({
      scripts: { build: 'vite build' },
      engines: { node: '>=20' },
      dependencies: { vite: '5' }
    }));

    const out = execSync(`node ${CLI_PATH} ${projDir} --json`, { encoding: 'utf8' });
    const data = JSON.parse(out);

    assert.ok(data.platforms.includes('Anything (Create.xyz)'), "Did not detect Anything platform");
    assert.strictEqual(data.tier, '$199 Frontend Rescue', "Static Anything frontend should stay $199");
    assert.ok(data.hardcodedUrls[0].startsWith('[index.html:1]'), "Should use relative paths, not leak host absolute paths");
  });

  test('Flags NEXT_PUBLIC_ client-exposed secrets without leaking raw values', async () => {
    const projDir = path.join(tmpDir, 'client-secret-leak');
    await fs.mkdir(projDir, { recursive: true });
    const rawServiceRole = 'sk_live_supersecret987654321';
    await fs.writeFile(path.join(projDir, '.env.local'), [
      `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=${rawServiceRole}`,
      `NEXT_PUBLIC_SITE_URL=https://example.com`,
      `VITE_STRIPE_SECRET=whsec_abcdef1234567890`
    ].join('\n'));
    await fs.writeFile(path.join(projDir, 'package.json'), JSON.stringify({
      scripts: { build: 'next build' },
      engines: { node: '>=20' },
      dependencies: { next: '15' }
    }));

    const out = execSync(`node ${CLI_PATH} ${projDir} --json`, { encoding: 'utf8' });
    assert.ok(!out.includes(rawServiceRole), "Raw secret leaked in JSON output!");
    assert.ok(!out.includes('whsec_abcdef1234567890'), "Raw webhook secret leaked in JSON output!");
    const data = JSON.parse(out);
    const hazardText = data.hazards.join('\n');
    assert.ok(hazardText.includes('NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY'), "Did not flag NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY");
    assert.ok(hazardText.includes('VITE_STRIPE_SECRET'), "Did not flag VITE_STRIPE_SECRET");
    assert.ok(!hazardText.includes('NEXT_PUBLIC_SITE_URL'), "False positive on safe NEXT_PUBLIC_SITE_URL");
  });
});
