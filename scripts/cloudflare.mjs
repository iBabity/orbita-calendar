// Publicação própria do Órbita na Cloudflare (Workers + D1).
//   npm run cf:setup    entra na Cloudflare e cria o banco D1 (uma vez)
//   npm run cf:deploy   compila, aplica as migrações no D1 e publica
//   npm run cf:secrets  grava as credenciais (Google, convidados, chaves)
// O arquivo cloudflare.deploy.json guarda só nomes e o id do banco; não vai para o git.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const configFile = join(root, "cloudflare.deploy.json");
const wranglerBin = join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const builtConfig = join(root, "dist", "server", "wrangler.json");

function run(bin, args, { capture = false, env = {} } = {}) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    stdio: capture ? ["inherit", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`\nFalhou: ${args.slice(0, 3).join(" ")}`);
    process.exit(result.status ?? 1);
  }
  return result.stdout ?? "";
}
const wrangler = (args, options) => run(wranglerBin, args, options);
const readConfig = () => {
  if (!existsSync(configFile)) {
    console.error("Rode primeiro: npm run cf:setup");
    process.exit(1);
  }
  return JSON.parse(readFileSync(configFile, "utf8"));
};
const saveConfig = (value) => writeFileSync(configFile, JSON.stringify(value, null, 2) + "\n");

async function setup() {
  const current = existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : {};
  const workerName = current.workerName || "orbita";
  const databaseName = current.databaseName || "orbita-db";
  const who = spawnSync(process.execPath, [wranglerBin, "whoami"], { cwd: root, encoding: "utf8" });
  if (who.status !== 0 || /not authenticated/i.test(who.stdout + who.stderr)) wrangler(["login"]);
  const list = () => JSON.parse(wrangler(["d1", "list", "--json"], { capture: true }));
  let db = list().find((item) => item.name === databaseName);
  if (!db) {
    wrangler(["d1", "create", databaseName]);
    db = list().find((item) => item.name === databaseName);
  }
  if (!db?.uuid) throw new Error("Não encontrei o banco D1 criado.");
  saveConfig({ ...current, workerName, databaseName, databaseId: db.uuid });
  console.log(`\nPronto. Banco ${databaseName} (${db.uuid}) salvo em cloudflare.deploy.json.`);
  console.log("Próximo passo: npm run cf:deploy");
}

function build(config) {
  run(join(root, "scripts", "run-framework.mjs"), ["build"], {
    env: {
      ORBITA_WORKER_NAME: config.workerName,
      ORBITA_D1_DATABASE_NAME: config.databaseName,
      ORBITA_D1_DATABASE_ID: config.databaseId,
    },
  });
}

function deploy() {
  const config = readConfig();
  build(config);
  wrangler(["d1", "migrations", "apply", "DB", "--remote", "--config", builtConfig]);
  wrangler(["deploy", "--config", builtConfig]);
  console.log("\nPublicado. Se ainda não gravou as credenciais, rode: npm run cf:secrets");
}

async function secrets() {
  const config = readConfig();
  if (!existsSync(builtConfig)) build(config);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (question, fallback = "") => {
    const answer = (await rl.question(fallback ? `${question} [${fallback}]: ` : `${question}: `)).trim();
    return answer || fallback;
  };
  const siteUrl = new URL(await ask("Endereço do site (ex.: https://orbita.SEU-SUBDOMINIO.workers.dev)", config.siteUrl)).origin;
  if (!siteUrl.startsWith("https://")) throw new Error("O endereço precisa começar com https://");
  const values = {
    GOOGLE_REDIRECT_URI: `${siteUrl}/api/google-auth/callback`,
    GOOGLE_CLIENT_ID: await ask("Google Client ID"),
    GOOGLE_CLIENT_SECRET: await ask("Google Client Secret"),
    ORBITA_ALLOWED_EMAILS: await ask("E-mails com acesso (separados por vírgula)"),
  };
  // As chaves só são criadas na primeira vez: trocar a chave de criptografia
  // desconecta o Google de todos, e trocar a de sessão desloga todo mundo.
  const rotate = process.argv.includes("--rotate-keys");
  if (!config.keysCreated || rotate) {
    values.GOOGLE_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    values.ORBITA_SESSION_SECRET = randomBytes(48).toString("base64url");
  }
  rl.close();
  for (const [key, value] of Object.entries(values)) {
    if (!value) throw new Error(`${key} ficou vazio.`);
  }
  const dir = mkdtempSync(join(tmpdir(), "orbita-"));
  const file = join(dir, "secrets.json");
  try {
    writeFileSync(file, JSON.stringify(values), { mode: 0o600 });
    wrangler(["secret", "bulk", file, "--config", builtConfig]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  saveConfig({ ...config, siteUrl, keysCreated: true });
  console.log(`\nCredenciais gravadas. Cadastre no Google estes dois endereços de retorno:`);
  console.log(`  ${siteUrl}/callback`);
  console.log(`  ${siteUrl}/api/google-auth/callback`);
}

const commands = { setup, deploy, secrets };
const command = commands[process.argv[2]];
if (!command) {
  console.error("Use: node scripts/cloudflare.mjs setup|deploy|secrets");
  process.exit(1);
}
await command();
