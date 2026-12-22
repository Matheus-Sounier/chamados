/**
 * Demo data for presenting the prototype. Never run against production.
 * Creates the "demo" admin (password printed once) and sample tickets in every status.
 */
import { randomBytes } from "node:crypto";
import { openDbFromEnv } from "../db/db.js";
import { migrate } from "../db/migrate.js";
import { createAdmin } from "../admin/admins.js";
import * as tickets from "../tickets/service.js";

if (process.env.DATABASE_URL && process.env.ALLOW_SEED !== "true") {
  console.error("Refusing to seed with DATABASE_URL set. Use ALLOW_SEED=true only for a disposable database.");
  process.exit(1);
}

const db = await openDbFromEnv();
await migrate(db);

const existing = await db.query<{ n: number }>("select count(*)::int as n from tickets");
if ((existing.rows[0]?.n ?? 0) > 0) {
  console.log("Tickets already exist; nothing was changed.");
  await db.close();
  process.exit(0);
}

const password = randomBytes(9).toString("base64url");
const demo = await createAdmin(db, { name: "Equipe TI (demo)", username: "demo", password });
const colega = await createAdmin(db, {
  name: "Ana Ribeiro",
  username: "ana",
  password: randomBytes(12).toString("base64url"),
});

const min = 60_000;
const ago = (m: number) => new Date(Date.now() - m * min);
const me = { kind: "admin" as const, id: demo.id };
const ana = { kind: "admin" as const, id: colega.id };

const samples = [
  { requesterName: "Carlos Mendes", sector: "Financeiro", unit: "Matriz", subject: "Computador não liga depois da queda de energia", description: "Desde a manhã o computador da mesa 4 não liga. A luz da fonte acende, mas a tela fica preta.", category: "Computadores", channel: "google_chat", receivedAt: ago(4) },
  { requesterName: "Juliana Prado", sector: "Recursos Humanos", unit: "Matriz", subject: "Acesso ao sistema de ponto bloqueado", description: "Errei a senha três vezes e o sistema bloqueou meu usuário.", category: "Acesso e contas", channel: "gmail", receivedAt: ago(35), requesterContact: "juliana.prado@empresa.com.br" },
  { requesterName: "Roberto Lima", sector: "Logística", unit: "Centro de distribuição", subject: "Impressora de etiquetas imprimindo em branco", description: "A Zebra do galpão 2 puxa a etiqueta mas não imprime nada.", category: "Impressoras", channel: "google_chat", receivedAt: ago(70) },
  { requesterName: "Fernanda Costa", sector: "Comercial", unit: "Filial Centro", subject: "Wi-Fi caindo na sala de reunião", description: "A conexão cai a cada poucos minutos durante as chamadas de vídeo.", category: "Rede", channel: "gmail", receivedAt: ago(180), requesterContact: "fernanda.costa@empresa.com.br" },
  { requesterName: "Paulo Henrique", sector: "Compras", unit: "Matriz", subject: "Instalar leitor de PDF atualizado", description: "Preciso assinar documentos e o leitor atual não abre o arquivo do fornecedor.", category: "Sistemas e aplicativos", channel: "google_chat", receivedAt: ago(300) },
  { requesterName: "Marina Alves", sector: "Jurídico", unit: "Matriz", subject: "Quero acesso ao WhatsApp pessoal no computador", description: "Gostaria de usar o WhatsApp pessoal no computador da empresa.", category: null, channel: "gmail", receivedAt: ago(420), requesterContact: "marina.alves@empresa.com.br" },
  { requesterName: "Diego Rocha", sector: "Produção", unit: "Fábrica", subject: "Mouse com defeito", description: "O botão esquerdo do mouse falha várias vezes.", category: "Computadores", channel: "google_chat", receivedAt: ago(1500) },
] as const;

const created = [];
for (const s of samples) created.push(await tickets.createTicket(db, { ...s }, me));
const [, , zebra, wifi, pdf, whatsapp, mouse] = created;

await tickets.acceptTicket(db, zebra!.id, ana);
await tickets.addComment(db, zebra!.id, "Cabeça de impressão suja. Vou levar o kit de limpeza à tarde.", ana);
await tickets.acceptTicket(db, wifi!.id, me);
await tickets.acceptTicket(db, pdf!.id, me);
await tickets.concludeTicket(db, pdf!.id, "Instalado o leitor de PDF atualizado e testada a abertura do arquivo do fornecedor.", me);
await tickets.rejectTicket(db, whatsapp!.id, "Contas pessoais de mensagem não são liberadas nos computadores da empresa, pela política de segurança.", me);
await tickets.acceptTicket(db, mouse!.id, ana);
await tickets.concludeTicket(db, mouse!.id, "Mouse substituído por um novo do estoque.", ana);

await db.close();
console.log("Demo data created.");
console.log(`  Username: demo`);
console.log(`  Password: ${password}`);
