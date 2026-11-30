import { prisma } from "@/lib/prisma";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { autoReconcile } from "@/lib/finance";
import type { ProviderDef, SyncResult } from "./types";
import { syncQonto } from "./qonto";
import { syncStripe } from "./stripe";
import { syncPennylane } from "./pennylane";
import { syncShineMcp, shineMcpFresh, SHINE_MCP_URL, type ShineMcpCreds } from "./shine-mcp";
import { syncEnableBanking, type BankCreds } from "./enablebanking";
import { checkWhatsApp, whatsappVerifyToken, type WhatsAppCreds } from "./whatsapp";
import { googleClient } from "./google";
import { checkGitHub } from "./github";
import { syncAutoCerfa, AUTOCERFA_DEFAULT_URL, type AutoCerfaCreds } from "./autocerfa";
import { syncGtaPro, GTAPRO_DEFAULT_URL, type GtaProCreds } from "./gtapro";

export const PROVIDERS: ProviderDef[] = [
  {
    id: "BANQUE",
    name: "Banque (Shine, BNP, Crédit Agricole, SG, LCL, CIC, Qonto...)",
    kind: "Banque",
    description:
      "Soldes et toutes les opérations bancaires, par la connexion officielle des banques (DSP2) via Enable Banking. Vous vous identifiez sur le site de votre banque ; lecture seule. Accord à renouveler au plus tard tous les 180 jours.",
    fields: [],
    docs: "Choisir la banque puis « Connecter la banque » pour chaque société",
    available: true,
    oauth: true,
  },
  {
    id: "SHINE",
    name: "Shine Facture (factures et comptabilité)",
    kind: "Banque",
    description:
      "Factures clients, factures fournisseurs et grand livre de Shine Facture (le logiciel de facturation-comptabilité de Shine, distinct du compte pro). Connexion avec votre identifiant Shine, en lecture seule. Nécessite un abonnement Shine Facture actif (Start ou Plus) ; à renouveler tous les 30 jours. Pour les opérations bancaires Shine, utilisez la carte « Banque ».",
    fields: [],
    docs: "Bouton « Se connecter avec Shine » pour chaque société",
    available: true,
    oauth: true,
  },
  {
    id: "QONTO",
    name: "Qonto",
    kind: "Banque",
    description: "Comptes pro Qonto : soldes et toutes les opérations, synchronisés automatiquement.",
    fields: [
      { name: "login", label: "Identifiant (login)", placeholder: "ma-societe-1234" },
      { name: "secretKey", label: "Clé secrète", secret: true },
    ],
    docs: "Qonto → Paramètres → Intégrations & partenariats → Clé API",
    available: true,
  },
  {
    id: "STRIPE",
    name: "Stripe",
    kind: "Paiements",
    description: "Paiements clients encaissés en ligne, frais et virements vers la banque.",
    fields: [{ name: "secretKey", label: "Clé restreinte (lecture seule)", secret: true, placeholder: "rk_live_..." }],
    docs: "Stripe → Développeurs → Clés API → Créer une clé restreinte (lecture : Balance)",
    available: true,
  },
  {
    id: "PENNYLANE",
    name: "Pennylane",
    kind: "Facturation",
    description: "Factures clients et fournisseurs, montants restant dus et échéances.",
    fields: [{ name: "token", label: "Jeton d'API", secret: true }],
    docs: "Pennylane → Paramètres → Connectivité → Développeurs → Générer un jeton (lecture)",
    available: true,
  },
  {
    id: "AUTOCERFA",
    name: "Auto Cerfa (stock et ventes de véhicules)",
    kind: "Gestion",
    description:
      "Auto Cerfa n'a pas d'API : vous vous connectez vous-même une fois dans une fenêtre en direct (code SMS compris), la session est gardée chiffrée, et un robot se reconnecte chaque jour, télécharge l'export Excel du stock et des ventes et les importe (véhicules, frais, marges, vendeurs, commissions). Lecture seule : il ne clique jamais sur un bouton qui modifie quelque chose. Conseil : créez dans Auto Cerfa un utilisateur dédié, sans double vérification par SMS.",
    fields: [
      { name: "login", label: "Identifiant Auto Cerfa (facultatif)", optional: true, help: "Laissez vide pour vous connecter vous-même dans la fenêtre en direct." },
      { name: "password", label: "Mot de passe Auto Cerfa (facultatif)", secret: true, optional: true },
      { name: "url", label: "Adresse de la page de connexion (facultatif)", placeholder: AUTOCERFA_DEFAULT_URL, optional: true },
    ],
    docs: "À choisir pour La Fabrique Automobile. Première connexion : 2 à 5 minutes, le robot apprend le chemin vers les exports.",
    available: true,
  },
  {
    id: "IMAP",
    name: "Boîte mail (Gmail, Orange, Free, OVH, Ionos...) — identifiant + mot de passe",
    kind: "Gestion",
    description:
      "Le plus simple : l'adresse et le mot de passe de la boîte, rien d'autre à créer. Gmail : utilisez un « mot de passe d'application » (myaccount.google.com/apppasswords, 16 lettres, la validation en deux étapes doit être activée). Le Secrétariat (ou le Courrier atelier) la trie chaque matin, range, signale l'urgent et enregistre les factures reçues. Ni envoi, ni suppression.",
    fields: [
      { name: "email", label: "Adresse e-mail", placeholder: "contact@..." },
      { name: "password", label: "Mot de passe (Gmail : mot de passe d'application)", secret: true },
      { name: "host", label: "Serveur IMAP (facultatif, trouvé tout seul)", optional: true, placeholder: "imap.gmail.com" },
    ],
    docs: "Une boîte = une connexion, sur la société à qui elle appartient (plusieurs boîtes par société possibles).",
    available: true,
  },
  {
    id: "OUTLOOK",
    name: "Outlook / Hotmail / Microsoft 365",
    kind: "Gestion",
    description:
      "Boîte Outlook (par exemple votre adresse personnelle qui reçoit pour toutes les sociétés : connectez-la sur Start Invest). Chaque matin, le Secrétariat la trie par société et par type (dossiers), signale l'urgent et enregistre les factures reçues dans la bonne société. Il ne peut ni envoyer, ni supprimer.",
    fields: [],
    docs: "Bouton « Se connecter avec Outlook »",
    available: true,
    oauth: true,
  },
  {
    id: "GOOGLE",
    name: "Google : Gmail + Drive",
    kind: "Gestion",
    description:
      "Boîte mail et Drive de la société. Chaque matin, l'agent Secrétariat trie les e-mails (libellés : Factures, Clients, Banque, Administration...), archive ce qui est traité, signale l'urgent, et range le Drive (dossiers par année et par type). Il ne peut ni envoyer, ni supprimer.",
    fields: [],
    docs: "Bouton « Se connecter avec Google » pour chaque société",
    available: true,
    oauth: true,
  },
  {
    id: "WHATSAPP",
    name: "WhatsApp Business (un numéro par société)",
    kind: "Gestion",
    description:
      "Les salariés envoient une photo ou un message (ticket de frais, pièce à commander, intervention faite) au numéro WhatsApp de leur société : l'IA lit, classe (frais / besoin / intervention), archive la photo chiffrée, répond « bien reçu » et tout apparaît dans « Terrain » pour les agents.",
    fields: [
      { name: "phoneNumberId", label: "Identifiant du numéro (Phone number ID)", placeholder: "123456789012345" },
      { name: "accessToken", label: "Jeton d'accès permanent (utilisateur système)", secret: true },
      { name: "appSecret", label: "Clé secrète de l'application Meta (App secret)", secret: true },
    ],
    docs: "Meta for Developers → votre application → WhatsApp → Configuration de l'API",
    available: true,
  },
  {
    id: "GITHUB",
    name: "GitHub (projets)",
    kind: "Gestion",
    description:
      "Lecture seule des dépôts de vos projets (CLEAN, Vente Auto Sécurité...) pour que chaque chef de projet voie l'état réel : README, derniers changements, tâches ouvertes, builds. Choisissez la société Start Invest.",
    fields: [{ name: "token", label: "Jeton GitHub (fine-grained, lecture seule)", secret: true, placeholder: "github_pat_..." }],
    docs: "GitHub → Settings → Developer settings → Fine-grained tokens → Generate : dépôts de vos projets, permissions Contents, Issues, Pull requests, Actions et Metadata en « Read-only »",
    available: true,
  },
  {
    id: "GTAPRO",
    name: "GTA Pro (atelier Auto Rac'Ives)",
    kind: "Facturation",
    description:
      "Logiciel d'atelier sans API : vous vous connectez une fois dans une fenêtre en direct (ou vous enregistrez vos identifiants, chiffrés). Le robot lit ensuite plusieurs fois par jour les factures (réglées / reste dû) pour le contrôle des paiements, le rapprochement bancaire et les relances, et la liste des devis et OR. Il saisit les devis et ordres de réparation préparés par l'agent de l'atelier APRÈS votre validation. Il ne peut jamais facturer, encaisser, supprimer ni envoyer.",
    fields: [
      { name: "login", label: "Identifiant GTA Pro (facultatif)", optional: true },
      { name: "password", label: "Mot de passe GTA Pro (facultatif)", secret: true, optional: true },
      { name: "url", label: "Adresse du portail (facultatif)", placeholder: GTAPRO_DEFAULT_URL, optional: true },
    ],
    docs: "À choisir pour Auto Rac Ives. Laissez identifiant et mot de passe vides pour vous connecter vous-même.",
    available: true,
  },
  {
    id: "PORTAIL",
    name: "Portail pro : fournisseurs de pièces, cotes...",
    kind: "Gestion",
    description:
      "Tout site professionnel avec identifiant (catalogues des fournisseurs de pièces et de pneus, cote des véhicules...). Ajoutez-en un par site et connectez-vous une fois dans la fenêtre en direct : les agents y CHERCHENT les informations (temps barème, préconisation d'huile, prix, disponibilité) au lieu de les deviner. Consultation seulement : jamais de panier ni de commande.",
    fields: [
      { name: "name", label: "Nom du portail", placeholder: "Autodistribution, Oscaro Pro..." },
      { name: "url", label: "Adresse de connexion", placeholder: "https://..." },
      { name: "purpose", label: "À quoi il sert (pour les agents)", placeholder: "temps de main-d'œuvre et valeurs constructeur", optional: true },
      { name: "login", label: "Identifiant (facultatif)", optional: true },
      { name: "password", label: "Mot de passe (facultatif)", secret: true, optional: true },
    ],
    docs: "Laissez identifiant et mot de passe vides pour vous connecter vous-même. Un portail par site, pour la société qui l'utilise.",
    available: true,
  },

  {
    id: "AUTRES",
    name: "Sellsy, Axonaut, QuickBooks, Tiime, Indy...",
    kind: "Comptabilité",
    description: "Autres logiciels de facturation : connecteur à ajouter sur le même modèle que Pennylane.",
    fields: [],
    docs: "Sur demande",
    available: false,
  },
];

export async function syncIntegration(integrationId: string, opts: { force?: boolean } = {}): Promise<SyncResult> {
  const integ = await prisma.integration.findUniqueOrThrow({ where: { id: integrationId } });
  const creds = decryptJson<Record<string, string>>(integ.credentials);
  try {
    let result: SyncResult;
    if (integ.provider === "BANQUE") {
      // DSP2 : la banque n'autorise que 4 accès automatiques par jour et par compte (au-delà elle répond « timeout »).
      // Synchro automatique toutes les 6 h ; bouton manuel au plus une fois par heure. Un échec compte comme un essai.
      const key = `bank-attempt:${integ.id}`;
      const last = Math.max(integ.lastSyncAt?.getTime() ?? 0, Number((await prisma.appSetting.findUnique({ where: { key } }))?.value) || 0);
      const wait = opts.force ? 3600 * 1000 : 6 * 3600 * 1000;
      if (last && Date.now() - last < wait) {
        if (opts.force) throw Object.assign(new Error(`Synchro bancaire faite il y a moins d'une heure : la banque limite les accès automatiques (4 par jour). Réessayez après ${new Date(last + wait).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}.`), { soft: true });
        return { accounts: 0, transactions: 0, invoices: 0 };
      }
      await prisma.appSetting.upsert({ where: { key }, update: { value: String(Date.now()) }, create: { key, value: String(Date.now()) } });
      result = await syncEnableBanking(integ, creds as unknown as BankCreds);
    } else if (integ.provider === "SHINE") {
      // Shine Facture sans abonnement : un seul essai par jour au lieu de toutes les heures.
      // Shine en échec (pas d'abonnement, plusieurs sociétés à choisir...) : un seul essai par jour, pas toutes les heures.
      if (!opts.force && integ.status === "ERROR") {
        const key = `shine-attempt:${integ.id}`;
        const last = Number((await prisma.appSetting.findUnique({ where: { key } }))?.value) || 0;
        if (Date.now() - last < 24 * 3600 * 1000) return { accounts: 0, transactions: 0, invoices: 0 };
        await prisma.appSetting.upsert({ where: { key }, update: { value: String(Date.now()) }, create: { key, value: String(Date.now()) } });
      }
      const fresh = await shineMcpFresh(creds as unknown as ShineMcpCreds);
      if (fresh.refreshed) {
        await prisma.integration.update({ where: { id: integ.id }, data: { credentials: encryptJson(fresh.creds) } });
      }
      result = await syncShineMcp(integ, fresh.creds);
    } else if (integ.provider === "QONTO") result = await syncQonto(integ, creds as { login: string; secretKey: string });
    else if (integ.provider === "STRIPE") result = await syncStripe(integ, creds as { secretKey: string });
    else if (integ.provider === "PENNYLANE") result = await syncPennylane(integ, creds as { token: string });
    else if (integ.provider === "WHATSAPP") {
      const r = await checkWhatsApp(creds as unknown as WhatsAppCreds);
      await prisma.integration.update({ where: { id: integ.id }, data: { label: r.display_phone_number ?? integ.label, meta: JSON.stringify(r) } });
      result = { accounts: 0, transactions: 0, invoices: 0 };
    } else if (integ.provider === "GITHUB") {
      await checkGitHub();
      result = { accounts: 0, transactions: 0, invoices: 0 };
    } else if (integ.provider === "GOOGLE") {
      await googleClient(integ.id).then((g) => g.call("https://www.googleapis.com/oauth2/v3/userinfo"));
      result = { accounts: 0, transactions: 0, invoices: 0 };
    } else if (integ.provider === "IMAP") {
      const { checkImap } = await import("./imap");
      await checkImap(creds as unknown as import("./imap").ImapCreds);
      result = { accounts: 0, transactions: 0, invoices: 0 };
    } else if (integ.provider === "PORTAIL") {
      // Consulté à la demande par les agents (consulter_portail) : rien à synchroniser.
      return { accounts: 0, transactions: 0, invoices: 0 };
    } else if (integ.provider === "OUTLOOK") {
      const { msClient } = await import("./microsoft");
      await (await msClient(integ.id)).call("/me?$select=id");
      result = { accounts: 0, transactions: 0, invoices: 0 };
    } else if (["GTAPRO", "AUTOCERFA"].includes(integ.provider) && !opts.force && (await import("@/lib/ai-cost").then((m) => m.creditRecentlyExhausted(60)))) {
      // Robots guidés par l'IA : en pause tant que le crédit IA est épuisé (aucune tentative inutile).
      return { accounts: 0, transactions: 0, invoices: 0 };
    } else if (integ.provider === "GTAPRO") {
      const r = await syncGtaPro(integ, creds as unknown as GtaProCreds, opts.force);
      if (r.skipped) return r;
      result = r;
    } else if (integ.provider === "AUTOCERFA") {
      const r = await syncAutoCerfa(integ, creds as unknown as AutoCerfaCreds, opts.force);
      if (r.skipped) return r; // déjà passé aujourd'hui
      result = r;
    }
    else throw new Error(`Connecteur inconnu : ${integ.provider}`);
    await prisma.integration.update({
      where: { id: integ.id },
      data: { status: "OK", lastSyncAt: new Date(), lastError: null },
    });
    await autoReconcile(integ.companyId);
    console.log(`[synchro] ${integ.provider} ${integ.companyId} OK : ${result.accounts} compte(s), ${result.transactions} ligne(s), ${result.invoices} facture(s)`);
    return result;
  } catch (e) {
    if ((e as { soft?: boolean }).soft) throw e; // simple « trop tôt » : l'état de la connexion ne change pas
    console.log(`[synchro] ${integ.provider} ${integ.companyId} ÉCHEC : ${(e as Error).message.slice(0, 300)}`);
    await import("@/lib/ai-cost").then((m) => m.noteCreditError((e as Error).message)).catch(() => false);
    await prisma.integration.update({
      where: { id: integ.id },
      data: { status: "ERROR", lastError: (e as Error).message.slice(0, 500) },
    });
    throw e;
  }
}

export async function syncAll() {
  const all = await prisma.integration.findMany();
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const i of all) {
    try {
      await syncIntegration(i.id);
      results.push({ id: i.id, ok: true });
    } catch (e) {
      results.push({ id: i.id, ok: false, error: (e as Error).message });
    }
  }
  return results;
}

/**
 * Serveurs Shine (MCP) à donner aux agents pour interroger Shine en direct, une entrée par société
 * connectée. Les jetons sont renouvelés si besoin. Une société dont la connexion a expiré est ignorée.
 */
export async function shineMcpServersFor(companyIds: string[]) {
  const integs = await prisma.integration.findMany({
    where: { provider: "SHINE", status: "OK", companyId: { in: companyIds } },
    include: { company: { select: { name: true } } },
  });
  const servers: { name: string; company: string; url: string; token: string }[] = [];
  for (const i of integs) {
    try {
      const fresh = await shineMcpFresh(decryptJson<ShineMcpCreds>(i.credentials));
      if (fresh.refreshed) await prisma.integration.update({ where: { id: i.id }, data: { credentials: encryptJson(fresh.creds) } });
      const slug = i.company.name.normalize("NFD").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase();
      servers.push({ name: `shine_${slug}`.slice(0, 60), company: i.company.name, url: SHINE_MCP_URL, token: fresh.creds.accessToken });
    } catch (e) {
      await prisma.integration.update({ where: { id: i.id }, data: { status: "ERROR", lastError: (e as Error).message.slice(0, 500) } });
    }
  }
  return servers;
}

// Outils Shine en LECTURE uniquement (aucune création ni modification de brouillon par les agents).
export const SHINE_READ_TOOLS = [
  "invoicing_search_invoices", "invoicing_get_invoice", "invoicing_get_invoice_summary",
  "invoicing_search_quotes", "invoicing_get_quote", "invoicing_get_quote_summary",
  "invoicing_search_credit_notes", "invoicing_get_credit_note",
  "customer_list_contacts", "customer_find_contact", "invoicing_list_products",
  "expenses_list_bills", "expenses_get_bill", "expenses_get_bill_summary",
  "invoicing_list_unhandled_attachments", "invoicing_get_attachment", "invoicing_get_attachment_summary",
  "bank_list_bank_lines", "bank_get_bank_lines_summary", "bank_list_bank_line_matches",
  "accounting_list_transactions", "accounting_get_transaction", "accounting_list_postings",
  "accounting_list_daybooks", "accounting_list_daybook_transactions", "accounting_get_daybook_transaction",
  "invoicing_list_vat_rate_rules", "setting_list_accounts", "setting_list_account_groups", "setting_list_currencies",
];

export { whatsappVerifyToken };
