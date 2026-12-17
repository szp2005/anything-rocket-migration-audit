#!/usr/bin/env node

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let targetDir = null;
let outPath = null;
let isJson = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--json') {
    isJson = true;
  } else if (arg === '--out') {
    if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
      outPath = args[i + 1];
      i++;
    } else {
      outPath = 'MIGRATION-AUDIT.md';
    }
  } else if (arg.startsWith('--out=')) {
    outPath = arg.substring(6);
  } else if (!targetDir && !arg.startsWith('--')) {
    targetDir = arg;
  }
}

if (!targetDir) {
  console.error("Usage: node rescue-audit.mjs <target-dir> [--out MIGRATION-AUDIT.md] [--json]");
  process.exit(1);
}

const IGNORE_DIRS = new Set(['node_modules', '.next', 'dist', 'build', '.git']);
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

async function walk(dir, fileList = []) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    return fileList;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) {
        await walk(path.join(dir, entry.name), fileList);
      }
    } else {
      fileList.push(path.join(dir, entry.name));
    }
  }
  return fileList;
}

function isPlaceholder(val) {
  if (!val) return true;
  val = val.trim();
  if (val === '') return true;
  if (/YOUR_/i.test(val)) return true;
  if (/REPLACE_/i.test(val)) return true;
  if (/PLACEHOLDER/i.test(val)) return true;
  if (/<.*>/i.test(val)) return true;
  return false;
}

const CLIENT_EXPOSED_PREFIX_RE = /^(?:NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)/i;
const SENSITIVE_KEY_RE = /(?:SECRET|SERVICE_ROLE|PRIVATE|PASSWORD|PASSWD|WEBHOOK|DATABASE_URL|POSTGRES_URL|ADMIN_KEY|STRIPE_SK|ACCESS_TOKEN)/i;
const SENSITIVE_VAL_PREFIX_RE = /^(?:sk_live_|sk_test_|whsec_|rk_live_|ghp_|github_pat_|AIza)/;

function isExposedClientSecret(key, val) {
  if (!CLIENT_EXPOSED_PREFIX_RE.test(key)) return false;
  if (SENSITIVE_KEY_RE.test(key)) return true;
  if (val && SENSITIVE_VAL_PREFIX_RE.test(val.trim())) return true;
  return false;
}

async function run() {
  const files = await walk(targetDir);

  let isAnything = false;
  let isRocket = false;
  let hasNextJs = false;
  let hasVite = false;
  let hasFlutter = false;
  let hasNodeBackend = false;
  let hasPrismaDrizzle = false;
  let hasDb = false;
  
  const hazards = [];
  const hardcodedUrls = [];
  const webhookFiles = new Set();
  const secretsReport = [];
  let packageJsonCount = 0;

  const gitHeadPath = path.join(targetDir, '.git', 'HEAD');
  if (existsSync(gitHeadPath)) {
    try {
      const headContent = await fs.readFile(gitHeadPath, 'utf8');
      if (headContent.includes('rocket-update')) {
        isRocket = true;
        hazards.push("Unmerged git branch named 'rocket-update' detected (.git/HEAD)");
      } else {
        const gitRefsRocket = path.join(targetDir, '.git', 'refs', 'heads', 'rocket-update');
        if (existsSync(gitRefsRocket)) {
          isRocket = true;
          hazards.push("Unmerged git branch named 'rocket-update' detected (.git/refs)");
        }
      }
    } catch (e) {}
  }

  const textExts = new Set(['.js', '.ts', '.jsx', '.tsx', '.json', '.md', '.html', '.yaml', '.yml', '.env', '.sql']);

  for (const file of files) {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat || stat.size > MAX_FILE_SIZE) continue;

    const relFile = path.relative(targetDir, file) || path.basename(file);
    const fileName = path.basename(file);
    const ext = path.extname(file).toLowerCase();
    
    if (fileName === 'package.json') {
      packageJsonCount++;
      try {
        const content = await fs.readFile(file, 'utf8');
        const pkg = JSON.parse(content);
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        
        if (deps['next']) hasNextJs = true;
        if (deps['vite']) hasVite = true;
        if (deps['prisma'] || deps['drizzle-orm']) hasPrismaDrizzle = true;
        if (deps['express'] || deps['fastify'] || deps['koa']) hasNodeBackend = true;
        
        if (!pkg.scripts || (!pkg.scripts.build && !pkg.scripts.start)) {
          hazards.push(`Missing build/start scripts in ${relFile}`);
        }
        if (!pkg.engines || !pkg.engines.node) {
          hazards.push(`Missing Node engine pin in ${relFile}`);
        }
      } catch (e) {}
    }
    
    if (fileName === 'pubspec.yaml') {
      hasFlutter = true;
      isRocket = true;
    }
    
    if (fileName === 'env.json') {
      isRocket = true;
      try {
        const content = await fs.readFile(file, 'utf8');
        const parsed = JSON.parse(content);
        for (const [key, val] of Object.entries(parsed)) {
          if (typeof val === 'string') {
            if (isExposedClientSecret(key, val)) {
              hazards.push(`CRITICAL CLIENT EXPOSURE: ${key} in ${relFile} uses a browser-exposed prefix (NEXT_PUBLIC_/VITE_/PUBLIC_) for a sensitive secret. Strip the prefix and rotate the key.`);
            }
            if (isPlaceholder(val)) {
              hazards.push(`Placeholder secret found in ${relFile} for key: ${key}`);
            } else {
              secretsReport.push(`[${relFile}] ${key}=***REDACTED(len=${val.length})***`);
            }
          }
        }
      } catch (e) {}
    }
    
    if (fileName.startsWith('.env') && !fileName.endsWith('.json')) {
      try {
        const content = await fs.readFile(file, 'utf8');
        const lines = content.split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const match = trimmed.match(/^([^=]+)=(.*)$/);
          if (match) {
            const key = match[1].trim();
            let val = match[2].trim();
            if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
            else if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
            
            if (isExposedClientSecret(key, val)) {
              hazards.push(`CRITICAL CLIENT EXPOSURE: ${key} in ${relFile} uses a browser-exposed prefix (NEXT_PUBLIC_/VITE_/PUBLIC_) for a sensitive secret. Strip the prefix and rotate the key.`);
            }
            if (isPlaceholder(val)) {
              hazards.push(`Placeholder secret found in ${relFile} for key: ${key}`);
            } else {
              secretsReport.push(`[${relFile}] ${key}=***REDACTED(len=${val.length})***`);
            }
          }
        }
      } catch (e) {}
    }

    if (ext === '.sql') {
      hasDb = true;
      try {
        const content = await fs.readFile(file, 'utf8');
        const authSqlRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?\w+"?\.)?"?auth_|password_hash|\bsessions\b/i;
        if (authSqlRegex.test(content)) {
          isAnything = true;
          hazards.push(`Exported .sql dump file with auth tables found: ${relFile}`);
        }
      } catch (e) {}
    }
    
    if (textExts.has(ext) || fileName.startsWith('.env') || ext === '') {
      try {
        const content = await fs.readFile(file, 'utf8');
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.includes('.created.app')) {
            isAnything = true;
            hardcodedUrls.push(`[${relFile}:${i+1}] Found .created.app reference`);
          }
          if (line.includes('anything.com')) {
            isAnything = true;
            hardcodedUrls.push(`[${relFile}:${i+1}] Found anything.com reference`);
          }
          if (line.includes('rocket.new') || /dhiwise/i.test(line)) {
            isRocket = true;
            hardcodedUrls.push(`[${relFile}:${i+1}] Found rocket.new/dhiwise reference`);
          }
        }
        
        const endpointRegex = /(stripe|revenuecat|webhook|\/api\/auth\/callback\/)/i;
        if (endpointRegex.test(content) && !file.includes('package.json') && !file.includes('package-lock.json')) {
          webhookFiles.add(relFile);
        }
      } catch (e) {}
    }
  }

  const hasMultipleApps = packageJsonCount > 1;

  let tier = "$199 Frontend Rescue";
  let explanation = "Static/frontend-only app detected.";

  if (hasFlutter || hasMultipleApps) {
    tier = "$999 Complex / Multi-App / Flutter";
    const reasons = [];
    if (hasFlutter) reasons.push("Flutter app (pubspec.yaml) requires advanced recovery.");
    if (hasMultipleApps) reasons.push("Multi-app architecture (multiple package.json files) detected.");
    explanation = reasons.join(" ");
  } else if (hasDb || hasNodeBackend || hasPrismaDrizzle || webhookFiles.size > 0) {
    tier = "$499 Full-Stack + DB Rescue";
    const reasons = [];
    if (hasDb) reasons.push("Database/SQL files detected.");
    if (hasNodeBackend) reasons.push("Node.js backend detected.");
    if (hasPrismaDrizzle) reasons.push("Prisma/Drizzle ORM detected.");
    if (webhookFiles.size > 0) reasons.push("Webhooks/OAuth/Payments detected.");
    explanation = reasons.join(" ");
  }

  const platforms = [];
  if (isAnything) platforms.push("Anything (Create.xyz)");
  if (isRocket) platforms.push("Rocket.new (DhiWise)");
  
  const frameworks = [];
  if (hasNextJs) frameworks.push("Next.js");
  if (hasVite) frameworks.push("Vite/React");
  if (hasFlutter) frameworks.push("Flutter");
  if (hasNodeBackend) frameworks.push("Node.js Backend");
  if (hasPrismaDrizzle) frameworks.push("Prisma/Drizzle");

  const report = {
    platforms,
    frameworks,
    tier,
    explanation,
    hazards,
    hardcodedUrls,
    webhooks: Array.from(webhookFiles),
    secrets: secretsReport,
  };

  if (isJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("========================================");
    console.log("       RESCUE MIGRATE AUDIT REPORT      ");
    console.log("========================================");
    console.log(`\nPlatform(s) Detected: ${platforms.length ? platforms.join(', ') : 'None'}`);
    console.log(`Framework(s) Detected: ${frameworks.length ? frameworks.join(', ') : 'None'}`);
    console.log(`\nComplexity Tier: ${tier}`);
    console.log(`Reasoning: ${explanation}`);
    
    if (hazards.length) {
      console.log(`\n⚠️  CRITICAL HAZARDS (${hazards.length}):`);
      hazards.forEach(h => console.log(`  - ${h}`));
    }
    
    if (hardcodedUrls.length) {
      console.log(`\n🔗 HARDCODED URLs (${hardcodedUrls.length}):`);
      hardcodedUrls.forEach(u => console.log(`  - ${u}`));
    }

    if (webhookFiles.size) {
      console.log(`\n🪝  WEBHOOKS & OAUTH CALLBACKS (${webhookFiles.size} files):`);
      report.webhooks.forEach(w => console.log(`  - ${w}`));
    }

    if (secretsReport.length) {
      console.log(`\n🔐 SECRETS FOUND (${secretsReport.length}):`);
      secretsReport.forEach(s => console.log(`  - ${s}`));
      console.log("  ℹ️  Reminder: rotate exported production keys after cutover (old platform/build logs may retain them).");
    }
    
    console.log("\n========================================");
  }

  if (outPath) {
    const md = [
      "# Rescue Migrate Audit Report",
      "",
      `**Platform(s) Detected:** ${platforms.length ? platforms.join(', ') : 'None'}`,
      `**Framework(s) Detected:** ${frameworks.length ? frameworks.join(', ') : 'None'}`,
      "",
      `## Complexity Tier: ${tier}`,
      `*Reasoning: ${explanation}*`,
      "",
      "## Critical Hazards",
      hazards.length ? hazards.map(h => `- ${h}`).join('\n') : "None detected.",
      "",
      "## Hardcoded URLs",
      hardcodedUrls.length ? hardcodedUrls.map(u => `- ${u}`).join('\n') : "None detected.",
      "",
      "## Webhooks & OAuth Callbacks",
      report.webhooks.length ? report.webhooks.map(w => `- ${w}`).join('\n') : "None detected.",
      "",
      "## Secrets Found (Redacted)",
      secretsReport.length ? secretsReport.map(s => `- ${s}`).join('\n') : "None detected.",
      ""
    ].join('\n');
    
    await fs.writeFile(outPath, md, 'utf8');
    if (!isJson) console.log(`\nReport written to ${outPath}`);
  }
}

run().catch(err => {
  console.error("Audit failed:", err);
  process.exit(1);
});
