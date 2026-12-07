import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { APP_CONFIG } from '../shared/config.js';
import { DEFAULT_RULE_BUNDLE, DEFAULT_RULE_VERSION } from '../shared/defaultRules.js';
import {
  INITIAL_LEGAL_DRAFTS,
  LEGAL_TEXTS_VERSION,
  NOTICES,
} from '../shared/legalTexts.js';
import { calculateSimulation } from '../shared/taxEngine.js';
import { ProviderConfig, SimulationInput, TaxRuleVersionBundle } from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'virada2027.sqlite');
export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cnpj TEXT NOT NULL,
      uf TEXT NOT NULL,
      default_regime TEXT NOT NULL,
      validity_days INTEGER NOT NULL DEFAULT 2,
      delivery_days INTEGER NOT NULL DEFAULT 60,
      payment_terms TEXT NOT NULL,
      commercial_notes TEXT NOT NULL DEFAULT '',
      show_2026_comparison INTEGER NOT NULL DEFAULT 0,
      retention_days INTEGER NOT NULL DEFAULT 365,
      logo_data_url TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('company_admin', 'seller', 'platform_fiscal_admin')),
      created_at TEXT NOT NULL,
      FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS terms_acceptances (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      terms_version TEXT NOT NULL,
      legal_texts_version TEXT NOT NULL,
      accepted_at TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS imported_documents (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      raw_content_base64 TEXT NOT NULL,
      source_type TEXT NOT NULL,
      parsed_summary_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS simulations (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      document_id TEXT,
      title TEXT NOT NULL,
      input_json TEXT NOT NULL,
      result_json TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      created_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      simulation_id TEXT NOT NULL,
      parent_proposal_id TEXT,
      code TEXT NOT NULL,
      version INTEGER NOT NULL,
      status TEXT NOT NULL,
      buyer_name TEXT NOT NULL,
      buyer_uf TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      legal_texts_version TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      delivery_days INTEGER NOT NULL,
      payment_terms TEXT NOT NULL,
      commercial_notes TEXT NOT NULL,
      public_token TEXT NOT NULL UNIQUE,
      snapshot_json TEXT NOT NULL,
      snapshot_hash TEXT NOT NULL,
      affected_by_newer_rule INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sales_orders (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      proposal_id TEXT NOT NULL,
      code TEXT NOT NULL,
      buyer_name TEXT NOT NULL,
      total_2027 REAL NOT NULL,
      status TEXT NOT NULL,
      buyer_order_ref TEXT DEFAULT '',
      delivery_days INTEGER DEFAULT 60,
      payment_terms TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      public_token TEXT,
      snapshot_json TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE CASCADE,
      FOREIGN KEY(proposal_id) REFERENCES proposals(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      field_name TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tax_rule_versions (
      version TEXT PRIMARY KEY,
      bundle_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Rascunho', 'Publicada', 'Suspensa')),
      published_by TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS legal_texts_versions (
      version TEXT PRIMARY KEY,
      texts_json TEXT NOT NULL,
      drafts_json TEXT NOT NULL,
      updated_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accountant_links (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      company_id TEXT NOT NULL,
      simulation_id TEXT NOT NULL,
      pending_fields_json TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      completed_by_name TEXT,
      completed_at TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      company_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      simulation_id TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_config (
      id TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS post_error_cases (
      id TEXT PRIMARY KEY,
      protocol TEXT NOT NULL,
      affected_version TEXT NOT NULL,
      cause_type TEXT NOT NULL,
      description TEXT NOT NULL,
      corrective_action TEXT NOT NULL,
      client_guidance TEXT NOT NULL,
      affected_proposal_ids_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS test_runs (
      id TEXT PRIMARY KEY,
      executed_by TEXT NOT NULL,
      total_passed INTEGER NOT NULL,
      total_failed INTEGER NOT NULL,
      report_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_banners (
      id TEXT PRIMARY KEY,
      rule_name TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      published_at TEXT NOT NULL,
      affected_count INTEGER NOT NULL
    );
  `);

  // Safe migration for pre-existing sales_orders tables
  const orderCols = db.prepare('PRAGMA table_info(sales_orders)').all() as Array<{ name: string }>;
  const existingOrderColNames = new Set(orderCols.map((c) => c.name));
  const orderMigrations: Array<[string, string]> = [
    ['buyer_order_ref', "TEXT DEFAULT ''"],
    ['delivery_days', 'INTEGER DEFAULT 60'],
    ['payment_terms', "TEXT DEFAULT ''"],
    ['notes', "TEXT DEFAULT ''"],
    ['public_token', 'TEXT'],
    ['snapshot_json', 'TEXT'],
  ];
  for (const [col, def] of orderMigrations) {
    if (!existingOrderColNames.has(col)) {
      db.exec(`ALTER TABLE sales_orders ADD COLUMN ${col} ${def};`);
    }
  }

  // Safe migration for pre-existing companies tables (logo_data_url)
  const companyCols = db.prepare('PRAGMA table_info(companies)').all() as Array<{ name: string }>;
  if (!companyCols.some((c) => c.name === 'logo_data_url')) {
    db.exec("ALTER TABLE companies ADD COLUMN logo_data_url TEXT DEFAULT '';");
  }

  seedInitialData();

  // One-time migration: default show_2026_comparison to 0 (omit 2026 comparison by default)
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const mig = db
    .prepare('SELECT name FROM schema_migrations WHERE name = ?')
    .get('default_omit_2026_v1');
  if (!mig) {
    db.prepare('UPDATE companies SET show_2026_comparison = 0').run();
    db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
      'default_omit_2026_v1',
      new Date().toISOString()
    );
  }
}

function seedInitialData() {
  const now = new Date().toISOString();

  // 1. Tax rules version
  const existingRule = db.prepare('SELECT version FROM tax_rule_versions WHERE version = ?').get(DEFAULT_RULE_VERSION);
  if (!existingRule) {
    db.prepare(
      'INSERT INTO tax_rule_versions (version, bundle_json, status, published_by, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      DEFAULT_RULE_VERSION,
      JSON.stringify(DEFAULT_RULE_BUNDLE),
      'Publicada',
      'Sistema (Carga inicial provisória)',
      now,
      now
    );
  }

  // 2. Legal texts version
  const existingLegal = db.prepare('SELECT version FROM legal_texts_versions WHERE version = ?').get(LEGAL_TEXTS_VERSION);
  if (!existingLegal) {
    db.prepare(
      'INSERT INTO legal_texts_versions (version, texts_json, drafts_json, updated_by, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(
      LEGAL_TEXTS_VERSION,
      JSON.stringify(NOTICES),
      JSON.stringify(INITIAL_LEGAL_DRAFTS),
      'Sistema (Minuta inicial)',
      now
    );
  }

  // 3. Provider config (Section 22: empty mandatory fields, never fabricate values!)
  const existingProvider = db.prepare('SELECT id FROM provider_config WHERE id = ?').get('default');
  if (!existingProvider) {
    const emptyConfig: ProviderConfig = {
      legalName: '',
      cnpj: '',
      address: '',
      supportEmail: '',
      supportChannel: '',
      lgpdDpoContact: '',
      retentionPolicyText: '',
      infrastructureProviders: '',
      legalReviewDone: false,
      fiscalReviewDone: false,
      productionRulesReviewedAt: '',
    };
    db.prepare('INSERT INTO provider_config (id, config_json, updated_at) VALUES (?, ?, ?)').run(
      'default',
      JSON.stringify(emptyConfig),
      now
    );
  }

  // 4. Demo companies and users (Empresa A = T01 demo, Empresa B = isolated tenant, Platform Fiscal Admin)
  const compA = db.prepare('SELECT id FROM companies WHERE id = ?').get('comp-demo-a');
  if (!compA) {
    db.prepare(
      'INSERT INTO companies (id, name, cnpj, uf, default_regime, validity_days, delivery_days, payment_terms, commercial_notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'comp-demo-a',
      'Indústria Demonstração T01 Ltda',
      '12.345.678/0001-90',
      'SC',
      'Lucro Presumido',
      APP_CONFIG.defaultCommercialConditions.validityDays,
      APP_CONFIG.defaultCommercialConditions.deliveryDays,
      APP_CONFIG.defaultCommercialConditions.paymentTerms,
      'Preços sujeitos à confirmação cadastral do comprador.',
      now
    );

    db.prepare(
      'INSERT INTO companies (id, name, cnpj, uf, default_regime, validity_days, delivery_days, payment_terms, commercial_notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'comp-demo-b',
      'Comercial Sul Isolada S.A.',
      '98.765.432/0001-10',
      'PR',
      'Lucro Real',
      APP_CONFIG.defaultCommercialConditions.validityDays,
      APP_CONFIG.defaultCommercialConditions.deliveryDays,
      APP_CONFIG.defaultCommercialConditions.paymentTerms,
      '',
      now
    );

    db.prepare(
      'INSERT INTO companies (id, name, cnpj, uf, default_regime, validity_days, delivery_days, payment_terms, commercial_notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'comp-platform',
      'Administração Fiscal da Plataforma',
      '00.000.000/0000-00',
      'SP',
      'Lucro Real',
      2,
      60,
      APP_CONFIG.defaultCommercialConditions.paymentTerms,
      '',
      now
    );

    const demoPassHash = bcrypt.hashSync('Virada2027!', 10);
    const adminPassHash = bcrypt.hashSync('Fiscal2027!', 10);

    db.prepare(
      'INSERT INTO users (id, company_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'user-demo-a',
      'comp-demo-a',
      'Ana Silva (Vendas T01)',
      'vendedor@empresat01.com.br',
      demoPassHash,
      'company_admin',
      now
    );

    db.prepare(
      'INSERT INTO users (id, company_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'user-seller-a',
      'comp-demo-a',
      'Carlos Souza (Colaborador)',
      'colaborador@empresat01.com.br',
      demoPassHash,
      'seller',
      now
    );

    db.prepare(
      'INSERT INTO users (id, company_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'user-demo-b',
      'comp-demo-b',
      'Marcos Oliveira (Empresa B)',
      'gestor@empresab.com.br',
      demoPassHash,
      'company_admin',
      now
    );

    db.prepare(
      'INSERT INTO users (id, company_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'user-fiscal-admin',
      'comp-platform',
      'Responsável Fiscal da Plataforma',
      'fiscal@plataforma.local',
      adminPassHash,
      'platform_fiscal_admin',
      now
    );

    // Seed T01 demonstration simulation for Empresa A
    const t01Input: SimulationInput = {
      id: 'sim-demo-t01',
      title: 'Exemplo T01 — Mercadoria Padrão (NF-e 2026)',
      sellerRegime: 'Lucro Presumido',
      sellerCnpj: '12.345.678/0001-90',
      sellerUf: 'SC',
      buyerName: 'Distribuidora Paulista Exemplo Ltda',
      buyerCnpj: '11.222.333/0001-44',
      buyerUf: 'SP',
      buyerMunicipio: 'São Paulo',
      buyerRegime: 'Lucro Real',
      purchasePurpose: 'Revenda',
      isInterstate: true,
      isFinalConsumer: false,
      isIcmsContributor: true,
      documentNumber: '000421',
      documentSeries: '1',
      documentDate: '2026-11-15',
      sourceType: 'XML',
      ruleVersion: DEFAULT_RULE_VERSION,
      show2026ComparisonInPdf: true,
      items: [
        {
          id: 'item-t01-1',
          code: 'SKU-T01',
          description: 'Componente Industrial T01 (Exemplo de Regressão)',
          ncm: '84818099',
          cfop: '6102',
          cst: '00',
          unit: 'UN',
          quantity: 1,
          unitPrice2026: 100.0,
          priceDecimals: 2,
          icmsEffectiveRate: 12.0,
          pisRate: 0.65,
          cofinsRate: 3.0,
          ipi2026Rate: 9.75,
          ipi2027Mode: 'manter',
          difalResponsible: 'nao_aplica',
          cbsRate: 11.2,
          ibsRate: 0.1,
          cbsIbsInIcmsBase: true,
          origins: {
            unitPrice2026: 'Confirmado no XML',
            icmsEffectiveRate: 'Confirmado no XML',
            pisRate: 'Confirmado no XML',
            cofinsRate: 'Confirmado no XML',
            ipi2026Rate: 'Confirmado no XML',
          },
        },
      ],
    };
    const t01Result = calculateSimulation(t01Input, DEFAULT_RULE_BUNDLE);
    db.prepare(
      'INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'sim-demo-t01',
      'comp-demo-a',
      null,
      t01Input.title,
      JSON.stringify(t01Input),
      JSON.stringify(t01Result),
      DEFAULT_RULE_VERSION,
      'user-demo-a',
      now,
      now
    );

    // Seed an isolated simulation in Empresa B for T09 testing
    const bInput: SimulationInput = {
      ...t01Input,
      id: 'sim-demo-b1',
      title: 'Simulação Confidencial Empresa B',
      sellerCnpj: '98.765.432/0001-10',
      sellerUf: 'PR',
      buyerName: 'Cliente Exclusivo Empresa B',
      items: [
        {
          ...t01Input.items[0],
          id: 'item-b1-1',
          code: 'B-999',
          description: 'Produto Privado Empresa B',
          unitPrice2026: 250.0,
        },
      ],
    };
    const bResult = calculateSimulation(bInput, DEFAULT_RULE_BUNDLE);
    db.prepare(
      'INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'sim-demo-b1',
      'comp-demo-b',
      null,
      bInput.title,
      JSON.stringify(bInput),
      JSON.stringify(bResult),
      DEFAULT_RULE_VERSION,
      'user-demo-b',
      now,
      now
    );
  }
}

export function getLatestPublishedRuleBundle(): TaxRuleVersionBundle {
  const row = db
    .prepare(
      "SELECT bundle_json, status FROM tax_rule_versions WHERE status IN ('Publicada', 'Suspensa') ORDER BY created_at DESC LIMIT 1"
    )
    .get() as { bundle_json: string; status: string } | undefined;
  if (!row) return DEFAULT_RULE_BUNDLE;
  const parsed = JSON.parse(row.bundle_json) as TaxRuleVersionBundle;
  if (row.status === 'Suspensa') {
    parsed.isSuspended = true;
  }
  return parsed;
}

export function getRuleBundleByVersion(version: string): TaxRuleVersionBundle | null {
  const row = db
    .prepare('SELECT bundle_json, status FROM tax_rule_versions WHERE version = ?')
    .get(version) as { bundle_json: string; status: string } | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.bundle_json) as TaxRuleVersionBundle;
  if (row.status === 'Suspensa') {
    parsed.isSuspended = true;
  }
  return parsed;
}

export function recordAudit(params: {
  companyId: string;
  entityType: string;
  entityId: string;
  fieldName: string;
  oldValue: unknown;
  newValue: unknown;
  userId: string;
  userName: string;
  reason?: string;
}) {
  db.prepare(
    'INSERT INTO audit_logs (id, company_id, entity_type, entity_id, field_name, old_value, new_value, user_id, user_name, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(),
    params.companyId,
    params.entityType,
    params.entityId,
    params.fieldName,
    params.oldValue !== undefined ? JSON.stringify(params.oldValue) : null,
    params.newValue !== undefined ? JSON.stringify(params.newValue) : null,
    params.userId,
    params.userName,
    params.reason || null,
    new Date().toISOString()
  );
}
