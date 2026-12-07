import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  AuthedRequest,
  createSession,
  requireAuth,
  requireRole,
  verifyCredentials,
} from './src/server/auth.js';
import {
  db,
  getLatestPublishedRuleBundle,
  getRuleBundleByVersion,
  initDatabase,
  recordAudit,
} from './src/server/db.js';
import { parseSpreadsheet, parseUploadedDocument } from './src/server/documentParser.js';
import {
  buildSalesOrderSnapshot,
  generateExcelBuffer,
  generateInternalMemoryPdfBuffer,
  generateProposalPdfBuffer,
  generateSalesOrderPdfBuffer,
  ProposalSnapshot,
  SalesOrderSnapshot,
  toPublicProposalPayload,
  toPublicSalesOrderPayload,
} from './src/server/exportGenerator.js';
import { runAllAcceptanceTests } from './src/server/testSuite.js';
import { APP_CONFIG } from './src/shared/config.js';
import { DEFAULT_RULE_BUNDLE, DEFAULT_RULE_VERSION } from './src/shared/defaultRules.js';
import {
  INITIAL_LEGAL_DRAFTS,
  LEGAL_TEXTS_VERSION,
  NOTICES,
  OFFICIAL_REFERENCES,
  TERMS_VERSION,
} from './src/shared/legalTexts.js';
import { calculateSimulation } from './src/shared/taxEngine.js';
import {
  ProviderConfig,
  SimulationInput,
  SimulationItemInput,
  TaxRuleVersionBundle,
} from './src/shared/types.js';

dotenv.config();
initDatabase();

const app = express();
app.use(express.json({ limit: '20mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: APP_CONFIG.maxUploadBytes },
});

function getProviderConfig(): ProviderConfig {
  const row = db.prepare('SELECT config_json FROM provider_config WHERE id = ?').get('default') as
    | { config_json: string }
    | undefined;
  if (!row) {
    return {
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
  }
  return JSON.parse(row.config_json) as ProviderConfig;
}

function countMissingProviderFields(cfg: ProviderConfig): string[] {
  const missing: string[] = [];
  if (!cfg.legalName.trim()) missing.push('Razão social do prestador');
  if (!cfg.cnpj.trim()) missing.push('CNPJ do prestador');
  if (!cfg.address.trim()) missing.push('Endereço do prestador');
  if (!cfg.supportEmail.trim()) missing.push('E-mail de suporte real');
  if (!cfg.supportChannel.trim()) missing.push('Canal de suporte real');
  if (!cfg.lgpdDpoContact.trim()) missing.push('Encarregado/contato de privacidade (LGPD)');
  if (!cfg.retentionPolicyText.trim()) missing.push('Política real de retenção e exclusão');
  if (!cfg.infrastructureProviders.trim()) missing.push('Lista de fornecedores de infraestrutura');
  if (!cfg.legalReviewDone) missing.push('Revisão jurídica dos Termos, Privacidade e avisos');
  if (!cfg.fiscalReviewDone) missing.push('Revisão fiscal da tabela de regras inicial');
  if (!cfg.productionRulesReviewedAt.trim()) missing.push('Data da conferência das regras de produção');
  return missing;
}

function getLatestLegalTexts() {
  const row = db
    .prepare('SELECT version, texts_json, drafts_json FROM legal_texts_versions ORDER BY created_at DESC LIMIT 1')
    .get() as { version: string; texts_json: string; drafts_json: string } | undefined;
  if (!row) {
    return {
      version: LEGAL_TEXTS_VERSION,
      notices: NOTICES,
      drafts: INITIAL_LEGAL_DRAFTS,
    };
  }
  return {
    version: row.version,
    notices: JSON.parse(row.texts_json),
    drafts: JSON.parse(row.drafts_json),
  };
}

// === HEALTH ===
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: APP_CONFIG.appName });
});

// === AUTHENTICATION ===
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Informe e-mail e senha.' });
    return;
  }
  const user = verifyCredentials(email, password);
  if (!user) {
    res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    return;
  }
  const token = createSession(user.id, user.companyId);
  res.json({ token, user });
});

app.post('/api/auth/register', (req, res) => {
  const { companyName, companyCnpj, companyUf, defaultRegime, name, email, password } = req.body || {};
  if (!companyName || !name || !email || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Preencha empresa, nome, e-mail e senha (mínimo 6 caracteres).' });
    return;
  }
  const existing = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(String(email).trim());
  if (existing) {
    res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
    return;
  }

  const now = new Date().toISOString();
  const companyId = `comp-${crypto.randomUUID().slice(0, 12)}`;
  const userId = `user-${crypto.randomUUID().slice(0, 12)}`;
  const hash = bcrypt.hashSync(String(password), 10);

  db.prepare(
    'INSERT INTO companies (id, name, cnpj, uf, default_regime, validity_days, delivery_days, payment_terms, commercial_notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    companyId,
    String(companyName).trim(),
    String(companyCnpj || '').trim(),
    String(companyUf || 'SP').toUpperCase().slice(0, 2),
    defaultRegime === 'Lucro Real' ? 'Lucro Real' : 'Lucro Presumido',
    APP_CONFIG.defaultCommercialConditions.validityDays,
    APP_CONFIG.defaultCommercialConditions.deliveryDays,
    APP_CONFIG.defaultCommercialConditions.paymentTerms,
    '',
    now
  );

  db.prepare(
    'INSERT INTO users (id, company_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, companyId, String(name).trim(), String(email).trim().toLowerCase(), hash, 'company_admin', now);

  const token = createSession(userId, companyId);
  const user = verifyCredentials(String(email), String(password));
  res.status(201).json({ token, user });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.authToken) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.companyId) as any;
  const legal = getLatestLegalTexts();
  const acceptance = db
    .prepare(
      'SELECT * FROM terms_acceptances WHERE user_id = ? AND terms_version = ? AND legal_texts_version = ? ORDER BY accepted_at DESC LIMIT 1'
    )
    .get(user.id, TERMS_VERSION, legal.version) as any;
  const latestRuleBundle = getLatestPublishedRuleBundle();
  const banners = db.prepare('SELECT * FROM admin_banners ORDER BY published_at DESC LIMIT 5').all();
  const providerCfg = getProviderConfig();
  const missingProviderFields = countMissingProviderFields(providerCfg);

  res.json({
    user,
    company: company
      ? {
          id: company.id,
          name: company.name,
          cnpj: company.cnpj,
          uf: company.uf,
          defaultRegime: company.default_regime,
          validityDays: company.validity_days,
          deliveryDays: company.delivery_days,
          paymentTerms: company.payment_terms,
          commercialNotes: company.commercial_notes,
          show2026Comparison: Boolean(company.show_2026_comparison),
          retentionDays: company.retention_days,
          logoDataUrl: company.logo_data_url || '',
        }
      : null,
    termsAccepted: Boolean(acceptance),
    termsAcceptanceRecord: acceptance || null,
    termsVersion: TERMS_VERSION,
    legalTextsVersion: legal.version,
    latestRuleVersion: latestRuleBundle.version,
    rulesSuspended: Boolean(latestRuleBundle.isSuspended),
    banners,
    missingProviderFieldsCount: missingProviderFields.length,
    missingProviderFields: user.role === 'platform_fiscal_admin' ? missingProviderFields : [],
  });
});

app.post('/api/auth/accept-terms', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const legal = getLatestLegalTexts();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const ip = req.headers['x-forwarded-for']?.toString() || req.socket.remoteAddress || 'unknown';
  const ua = req.headers['user-agent'] || 'unknown';

  db.prepare(
    'INSERT INTO terms_acceptances (id, user_id, company_id, terms_version, legal_texts_version, accepted_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, user.id, user.companyId, TERMS_VERSION, legal.version, now, ip, ua);

  res.json({
    accepted: true,
    termsVersion: TERMS_VERSION,
    legalTextsVersion: legal.version,
    acceptedAt: now,
  });
});

// === COMPANY SETTINGS & DATA DELETION ===
app.patch('/api/company/settings', requireAuth, requireRole('company_admin'), (req: AuthedRequest, res) => {
  const user = req.auth!;
  const {
    name,
    cnpj,
    uf,
    defaultRegime,
    validityDays,
    deliveryDays,
    paymentTerms,
    commercialNotes,
    show2026Comparison,
    retentionDays,
    logoDataUrl,
  } = req.body || {};

  let sanitizedLogo: string | null = null;
  if (typeof logoDataUrl === 'string') {
    const trimmedLogo = logoDataUrl.trim();
    if (trimmedLogo === '') {
      sanitizedLogo = '';
    } else if (
      /^data:image\/(?:png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(trimmedLogo) &&
      trimmedLogo.length <= 500_000
    ) {
      sanitizedLogo = trimmedLogo;
    } else {
      res.status(400).json({ error: 'Logotipo inválido. Envie uma imagem PNG ou JPG de até 350 KB.' });
      return;
    }
  }

  db.prepare(
    `UPDATE companies SET
      name = COALESCE(?, name),
      cnpj = COALESCE(?, cnpj),
      uf = COALESCE(?, uf),
      default_regime = COALESCE(?, default_regime),
      validity_days = COALESCE(?, validity_days),
      delivery_days = COALESCE(?, delivery_days),
      payment_terms = COALESCE(?, payment_terms),
      commercial_notes = COALESCE(?, commercial_notes),
      show_2026_comparison = COALESCE(?, show_2026_comparison),
      retention_days = COALESCE(?, retention_days),
      logo_data_url = COALESCE(?, logo_data_url)
     WHERE id = ?`
  ).run(
    name ?? null,
    cnpj ?? null,
    uf ?? null,
    defaultRegime ?? null,
    typeof validityDays === 'number' ? validityDays : null,
    typeof deliveryDays === 'number' ? deliveryDays : null,
    paymentTerms ?? null,
    commercialNotes ?? null,
    typeof show2026Comparison === 'boolean' ? (show2026Comparison ? 1 : 0) : null,
    typeof retentionDays === 'number' ? retentionDays : null,
    sanitizedLogo,
    user.companyId
  );

  recordAudit({
    companyId: user.companyId,
    entityType: 'company',
    entityId: user.companyId,
    fieldName: 'settings',
    oldValue: null,
    newValue: req.body,
    userId: user.id,
    userName: user.name,
  });

  res.json({ ok: true });
});

app.get('/api/company/users', requireAuth, requireRole('company_admin'), (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT id, name, email, role, created_at FROM users WHERE company_id = ? ORDER BY created_at DESC')
    .all(req.auth!.companyId);
  res.json({ users: rows });
});

app.post('/api/company/users', requireAuth, requireRole('company_admin'), (req: AuthedRequest, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name || !email || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Informe nome, e-mail e senha (mínimo 6 caracteres).' });
    return;
  }
  const safeRole = role === 'company_admin' ? 'company_admin' : 'seller';
  const existing = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(String(email).trim());
  if (existing) {
    res.status(409).json({ error: 'E-mail já cadastrado.' });
    return;
  }
  const id = `user-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO users (id, company_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, req.auth!.companyId, String(name).trim(), String(email).trim().toLowerCase(), bcrypt.hashSync(String(password), 10), safeRole, now);
  res.status(201).json({ id, name, email, role: safeRole });
});

app.delete('/api/company/account', requireAuth, requireRole('company_admin'), (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (companyId === 'comp-platform') {
    res.status(400).json({ error: 'Conta administrativa da plataforma não pode ser excluída por aqui.' });
    return;
  }
  db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);
  res.json({
    deleted: true,
    retainedInfo:
      'Documentos, simulações, propostas e usuários da empresa foram removidos. Registros de aceite de termos podem permanecer retidos para comprovação legal.',
  });
});

// === DOCUMENT UPLOAD & PARSING ===
const pendingChunkUploads = new Map<
  string,
  {
    companyId: string;
    userId: string;
    chunks: string[];
    totalChunks: number;
    createdAt: number;
  }
>();

function cleanupExpiredChunkUploads() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, entry] of pendingChunkUploads.entries()) {
    if (entry.createdAt < cutoff) {
      pendingChunkUploads.delete(id);
    }
  }
}

async function processUploadedDocumentForUser(params: {
  user: NonNullable<AuthedRequest['auth']>;
  originalFilename: string;
  mimeType: string;
  fileBuffer: Buffer;
}) {
  const { user, originalFilename, mimeType, fileBuffer } = params;
  const parsed = await parseUploadedDocument({
    filename: originalFilename,
    mimeType,
    buffer: fileBuffer,
    companyCnpj: user.companyCnpj,
  });

  if (!parsed.success || !parsed.simulationInput) {
    return {
      ok: false as const,
      status: 422,
      body: {
        error: parsed.errorMessage || 'Não foi possível interpretar o documento.',
        warnings: parsed.warnings,
        summaryMessage: parsed.summaryMessage,
      },
    };
  }

  const docId = `doc-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO imported_documents (id, company_id, original_filename, mime_type, size_bytes, raw_content_base64, source_type, parsed_summary_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    docId,
    user.companyId,
    originalFilename,
    mimeType,
    fileBuffer.length,
    fileBuffer.toString('base64'),
    parsed.sourceType,
    JSON.stringify({
      summaryMessage: parsed.summaryMessage,
      confidentCount: parsed.confidentCount,
      reviewCount: parsed.reviewCount,
      warnings: parsed.warnings,
    }),
    user.id,
    now
  );

  const ruleBundle = getLatestPublishedRuleBundle();
  const simId = `sim-${crypto.randomUUID().slice(0, 12)}`;
  const company = db
    .prepare('SELECT cnpj, uf, default_regime, show_2026_comparison FROM companies WHERE id = ?')
    .get(user.companyId) as any;

  const resolvedSellerRegime =
    company?.default_regime &&
    (parsed.simulationInput.sellerRegime === 'Não identificado' ||
      parsed.simulationInput.sellerRegime === 'Lucro Real' ||
      parsed.simulationInput.sellerRegime === 'Lucro Presumido')
      ? company.default_regime
      : parsed.simulationInput.sellerRegime;
  const resolvedSellerUf = parsed.simulationInput.sellerUf || company?.uf || 'SP';
  const resolvedSellerCnpj = parsed.simulationInput.sellerCnpj || company?.cnpj || '';

  const simInput: SimulationInput = {
    ...parsed.simulationInput,
    id: simId,
    ruleVersion: ruleBundle.version,
    show2026ComparisonInPdf: company ? Boolean(company.show_2026_comparison) : false,
    sellerRegime: resolvedSellerRegime,
    sellerUf: resolvedSellerUf,
    sellerCnpj: resolvedSellerCnpj,
    isInterstate: Boolean(
      resolvedSellerUf &&
        parsed.simulationInput.buyerUf &&
        resolvedSellerUf !== parsed.simulationInput.buyerUf
    ),
  };

  const simResult = calculateSimulation(simInput, ruleBundle);

  db.prepare(
    `INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    simId,
    user.companyId,
    docId,
    simInput.title,
    JSON.stringify(simInput),
    JSON.stringify(simResult),
    ruleBundle.version,
    user.id,
    now,
    now
  );

  return {
    ok: true as const,
    status: 201,
    body: {
      documentId: docId,
      simulationId: simId,
      sourceType: parsed.sourceType,
      summaryMessage: parsed.summaryMessage,
      confidentCount: parsed.confidentCount,
      reviewCount: parsed.reviewCount,
      warnings: parsed.warnings,
      ocrUsed: parsed.ocrUsed,
      input: simInput,
      result: simResult,
    },
  };
}

function optionalMultipartUpload(req: AuthedRequest, res: express.Response, next: express.NextFunction) {
  if (req.is('application/json')) {
    next();
    return;
  }
  upload.single('file')(req, res, next);
}

app.post('/api/documents/upload', requireAuth, optionalMultipartUpload, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.auth!;
    let originalFilename = '';
    let mimeType = 'application/octet-stream';
    let fileBuffer: Buffer;

    if (req.file) {
      originalFilename = req.file.originalname;
      try {
        const utf8Name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        if (utf8Name !== req.file.originalname && !utf8Name.includes('\uFFFD')) {
          originalFilename = utf8Name;
        }
      } catch {
        // keep raw originalname
      }
      mimeType = req.file.mimetype || mimeType;
      fileBuffer = req.file.buffer;
    } else if (req.body && typeof req.body.contentBase64 === 'string' && req.body.filename) {
      originalFilename = String(req.body.filename);
      mimeType = String(req.body.mimeType || mimeType);
      fileBuffer = Buffer.from(req.body.contentBase64, 'base64');
      if (fileBuffer.length > APP_CONFIG.maxUploadBytes) {
        res.status(413).json({
          error: `O arquivo excede o limite máximo permitido de ${(APP_CONFIG.maxUploadBytes / (1024 * 1024)).toFixed(0)} MB.`,
        });
        return;
      }
    } else {
      res.status(400).json({ error: 'Nenhum arquivo enviado.' });
      return;
    }

    const out = await processUploadedDocumentForUser({
      user,
      originalFilename,
      mimeType,
      fileBuffer,
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    next(err);
  }
});

app.post('/api/documents/upload-chunk', requireAuth, (req: AuthedRequest, res) => {
  cleanupExpiredChunkUploads();
  const user = req.auth!;
  const { uploadId, index, totalChunks, dataBase64 } = req.body || {};
  if (
    typeof uploadId !== 'string' ||
    !uploadId ||
    typeof index !== 'number' ||
    typeof totalChunks !== 'number' ||
    totalChunks < 1 ||
    totalChunks > 64 ||
    index < 0 ||
    index >= totalChunks ||
    typeof dataBase64 !== 'string'
  ) {
    res.status(400).json({ error: 'Parte do arquivo inválida.' });
    return;
  }

  let entry = pendingChunkUploads.get(uploadId);
  if (!entry) {
    entry = {
      companyId: user.companyId,
      userId: user.id,
      chunks: new Array(totalChunks).fill(''),
      totalChunks,
      createdAt: Date.now(),
    };
    pendingChunkUploads.set(uploadId, entry);
  }
  if (entry.companyId !== user.companyId || entry.totalChunks !== totalChunks) {
    res.status(403).json({ error: 'Envio de partes inválido.' });
    return;
  }
  entry.chunks[index] = dataBase64;
  res.json({ ok: true, index });
});

app.post('/api/documents/upload-commit', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.auth!;
    const { uploadId, filename, mimeType } = req.body || {};
    const entry = typeof uploadId === 'string' ? pendingChunkUploads.get(uploadId) : undefined;
    if (!entry || entry.companyId !== user.companyId) {
      res.status(400).json({ error: 'Envio expirado ou não localizado. Tente enviar novamente.' });
      return;
    }
    if (entry.chunks.some((c) => !c)) {
      res.status(400).json({ error: 'Arquivo incompleto. Tente enviar novamente.' });
      return;
    }
    pendingChunkUploads.delete(uploadId);

    const buffers = entry.chunks.map((c) => Buffer.from(c, 'base64'));
    const fileBuffer = Buffer.concat(buffers);
    if (fileBuffer.length > APP_CONFIG.maxUploadBytes) {
      res.status(413).json({
        error: `O arquivo excede o limite máximo permitido de ${(APP_CONFIG.maxUploadBytes / (1024 * 1024)).toFixed(0)} MB.`,
      });
      return;
    }

    const out = await processUploadedDocumentForUser({
      user,
      originalFilename: String(filename || 'documento'),
      mimeType: String(mimeType || 'application/octet-stream'),
      fileBuffer,
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    next(err);
  }
});

// === SIMULATIONS ===
app.get('/api/simulations', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      'SELECT id, document_id, title, rule_version, input_json, result_json, updated_at, created_at FROM simulations WHERE company_id = ? ORDER BY updated_at DESC'
    )
    .all(req.auth!.companyId) as any[];

  const list = rows.map((r) => {
    const inp = JSON.parse(r.input_json) as SimulationInput;
    const resObj = JSON.parse(r.result_json);
    return {
      id: r.id,
      documentId: r.document_id,
      title: r.title,
      buyerName: inp.buyerName || 'Cliente não informado',
      buyerUf: inp.buyerUf || '—',
      sourceType: inp.sourceType,
      ruleVersion: r.rule_version,
      overallStatus: resObj.overallStatus,
      confidence: resObj.confidence,
      subtotalLabel: resObj.subtotalLabel,
      total2026: resObj.totals.total2026,
      total2027: resObj.totals.total2027,
      updatedAt: r.updated_at,
      createdAt: r.created_at,
    };
  });

  res.json({ simulations: list });
});

app.get('/api/simulations/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;

  if (!row) {
    res.status(404).json({ error: 'Simulação não encontrada nesta empresa.' });
    return;
  }

  const input = JSON.parse(row.input_json) as SimulationInput;
  const result = JSON.parse(row.result_json);
  res.json({
    id: row.id,
    documentId: row.document_id,
    title: row.title,
    ruleVersion: row.rule_version,
    input,
    result,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  });
});

app.post('/api/simulations', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const body = req.body as { id?: string; input: SimulationInput; auditReason?: string };
  if (!body || !body.input || !Array.isArray(body.input.items)) {
    res.status(400).json({ error: 'Dados da simulação inválidos.' });
    return;
  }

  const now = new Date().toISOString();
  const simId = body.id || body.input.id || `sim-${crypto.randomUUID().slice(0, 12)}`;
  const existing = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(simId, user.companyId) as any;

  // Check if simulation ID exists in ANOTHER company (prevent cross-tenant overwrite)
  const existsOther = db.prepare('SELECT id FROM simulations WHERE id = ? AND company_id != ?').get(simId, user.companyId);
  if (existsOther) {
    res.status(403).json({ error: 'Acesso negado a esta simulação.' });
    return;
  }

  const ruleBundle = getRuleBundleByVersion(body.input.ruleVersion) || getLatestPublishedRuleBundle();
  const inputToSave: SimulationInput = {
    ...body.input,
    id: simId,
    ruleVersion: ruleBundle.version,
  };
  const result = calculateSimulation(inputToSave, ruleBundle);

  if (existing) {
    const oldInput = JSON.parse(existing.input_json) as SimulationInput;
    if (oldInput.buyerUf !== inputToSave.buyerUf || oldInput.buyerName !== inputToSave.buyerName) {
      recordAudit({
        companyId: user.companyId,
        entityType: 'simulation',
        entityId: simId,
        fieldName: 'cliente_destino',
        oldValue: { buyerName: oldInput.buyerName, buyerUf: oldInput.buyerUf },
        newValue: { buyerName: inputToSave.buyerName, buyerUf: inputToSave.buyerUf },
        userId: user.id,
        userName: user.name,
        reason: body.auditReason || 'Alteração de cliente/destino',
      });
    } else {
      recordAudit({
        companyId: user.companyId,
        entityType: 'simulation',
        entityId: simId,
        fieldName: 'simulacao_atualizada',
        oldValue: { total2027: JSON.parse(existing.result_json)?.totals?.total2027 },
        newValue: { total2027: result.totals.total2027 },
        userId: user.id,
        userName: user.name,
        reason: body.auditReason || 'Edição de preços ou premissas',
      });
    }

    db.prepare(
      'UPDATE simulations SET title = ?, input_json = ?, result_json = ?, rule_version = ?, updated_at = ? WHERE id = ? AND company_id = ?'
    ).run(inputToSave.title, JSON.stringify(inputToSave), JSON.stringify(result), ruleBundle.version, now, simId, user.companyId);
  } else {
    db.prepare(
      'INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      simId,
      user.companyId,
      null,
      inputToSave.title,
      JSON.stringify(inputToSave),
      JSON.stringify(result),
      ruleBundle.version,
      user.id,
      now,
      now
    );
  }

  res.json({ id: simId, input: inputToSave, result, saved: true, updatedAt: now });
});

app.post('/api/simulations/:id/combine-catalog', requireAuth, upload.single('file'), (req: AuthedRequest, res) => {
  const user = req.auth!;
  const row = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(req.params.id, user.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Simulação não encontrada.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Envie uma planilha (.xlsx ou .csv) com os preços atuais.' });
    return;
  }

  const parsedSheet = parseSpreadsheet(req.file.buffer, req.file.originalname);
  if (!parsedSheet.success || !parsedSheet.simulationInput) {
    res.status(422).json({ error: parsedSheet.errorMessage || 'Planilha inválida.' });
    return;
  }

  const simInput = JSON.parse(row.input_json) as SimulationInput;
  const sheetItems = parsedSheet.simulationInput.items;

  const exactMatches: Array<{ itemId: string; code: string; unit: string; oldPrice: number; newPrice: number }> = [];
  const suggestedMatches: Array<{ itemId: string; simDesc: string; sheetCode: string; sheetDesc: string; newPrice: number }> = [];

  for (const simItem of simInput.items) {
    const exact = sheetItems.find(
      (s) =>
        s.code.trim().toLowerCase() === simItem.code.trim().toLowerCase() &&
        s.unit.trim().toLowerCase() === simItem.unit.trim().toLowerCase() &&
        s.unitPrice2026 > 0
    );
    if (exact) {
      exactMatches.push({
        itemId: simItem.id,
        code: simItem.code,
        unit: simItem.unit,
        oldPrice: simItem.unitPrice2026,
        newPrice: exact.unitPrice2026,
      });
    } else {
      // Partial code match (different unit or similar description) -> SUGGESTED only, never applied silently!
      const partial = sheetItems.find(
        (s) =>
          (s.code.trim().toLowerCase() === simItem.code.trim().toLowerCase() ||
            s.description.toLowerCase().includes(simItem.description.toLowerCase().slice(0, 10))) &&
          s.unitPrice2026 > 0
      );
      if (partial) {
        suggestedMatches.push({
          itemId: simItem.id,
          simDesc: `${simItem.code} (${simItem.unit}) - ${simItem.description}`,
          sheetCode: `${partial.code} (${partial.unit})`,
          sheetDesc: partial.description,
          newPrice: partial.unitPrice2026,
        });
      }
    }
  }

  res.json({ exactMatches, suggestedMatches });
});

app.get('/api/simulations/:id/excel', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Simulação não encontrada.' });
    return;
  }
  const input = JSON.parse(row.input_json) as SimulationInput;
  const result = JSON.parse(row.result_json);
  const buf = generateExcelBuffer(input, result);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="tabela-virada-2027-${row.id}.xlsx"`);
  res.send(buf);
});

app.get('/api/simulations/:id/audit', requireAuth, (req: AuthedRequest, res) => {
  const logs = db
    .prepare(
      'SELECT * FROM audit_logs WHERE entity_id = ? AND company_id = ? ORDER BY created_at DESC LIMIT 100'
    )
    .all(req.params.id, req.auth!.companyId);
  res.json({ logs });
});

app.delete('/api/simulations/:id', requireAuth, (req: AuthedRequest, res) => {
  const existing = db
    .prepare('SELECT id, document_id FROM simulations WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as { id: string; document_id: string | null } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Simulação não encontrada.' });
    return;
  }

  db.prepare('DELETE FROM accountant_links WHERE simulation_id = ? AND company_id = ?').run(
    existing.id,
    req.auth!.companyId
  );
  db.prepare('DELETE FROM simulations WHERE id = ? AND company_id = ?').run(
    existing.id,
    req.auth!.companyId
  );

  if (existing.document_id) {
    const otherRef = db
      .prepare('SELECT id FROM simulations WHERE document_id = ? AND company_id = ? LIMIT 1')
      .get(existing.document_id, req.auth!.companyId);
    if (!otherRef) {
      db.prepare('DELETE FROM imported_documents WHERE id = ? AND company_id = ?').run(
        existing.document_id,
        req.auth!.companyId
      );
    }
  }

  res.json({ deleted: true });
});

// === ACCOUNTANT RESTRICTED LINKS (Section 6.2 & T15) ===
app.post('/api/simulations/:id/accountant-link', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const row = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(req.params.id, user.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Simulação não encontrada.' });
    return;
  }

  const result = JSON.parse(row.result_json);
  const pendingSummary = result.items
    .filter((it: any) => it.status === 'Pendente' || it.premisesUsed.some((p: any) => p.status !== 'Confirmado'))
    .map((it: any) => ({
      itemId: it.id,
      code: it.code,
      description: it.description,
      ncm: it.ncm,
      cfop: it.cfop,
      pendingFields: it.pendingFields,
      icmsEffectiveRate: it.icmsEffectiveRate,
      pisRate: it.pisRate,
      cofinsRate: it.cofinsRate,
      ipi2027Rate: it.ipi2027Rate,
      cbsIbsInIcmsBase: it.cbsIbsInIcmsBase,
    }));

  const id = `lnk-${crypto.randomUUID().slice(0, 12)}`;
  const token = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const hours = Number(req.body?.expiresInHours) || 72;
  const expiresAt = new Date(now.getTime() + hours * 3600_000).toISOString();

  db.prepare(
    'INSERT INTO accountant_links (id, token, company_id, simulation_id, pending_fields_json, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, token, user.companyId, row.id, JSON.stringify(pendingSummary), expiresAt, user.id, now.toISOString());

  res.status(201).json({ id, token, expiresAt, urlPath: `/contador/${token}` });
});

app.get('/api/simulations/:id/accountant-links', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      'SELECT id, token, expires_at, revoked_at, completed_by_name, completed_at, created_at FROM accountant_links WHERE simulation_id = ? AND company_id = ? ORDER BY created_at DESC'
    )
    .all(req.params.id, req.auth!.companyId);
  res.json({ links: rows });
});

app.post('/api/accountant-links/:id/revoke', requireAuth, (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  const info = db
    .prepare('UPDATE accountant_links SET revoked_at = ? WHERE id = ? AND company_id = ?')
    .run(now, req.params.id, req.auth!.companyId);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Link não encontrado.' });
    return;
  }
  res.json({ revoked: true, revokedAt: now });
});

app.get('/api/public/accountant/:token', (req, res) => {
  const link = db.prepare('SELECT * FROM accountant_links WHERE token = ?').get(req.params.token) as any;
  if (!link) {
    res.status(404).json({ error: 'Link privado não encontrado.' });
    return;
  }
  if (link.revoked_at) {
    res.status(410).json({ error: 'Este link foi revogado pela empresa.' });
    return;
  }
  if (new Date(link.expires_at).getTime() < Date.now()) {
    res.status(410).json({ error: 'Este link expirou.' });
    return;
  }

  const sim = db
    .prepare('SELECT id, title, input_json FROM simulations WHERE id = ? AND company_id = ?')
    .get(link.simulation_id, link.company_id) as any;
  if (!sim) {
    res.status(404).json({ error: 'Operação não localizada.' });
    return;
  }
  const simInput = JSON.parse(sim.input_json) as SimulationInput;

  // Restricted scope ONLY: no whole history, no seller net values
  res.json({
    simulationTitle: sim.title,
    sellerUf: simInput.sellerUf || '',
    buyerUf: simInput.buyerUf || '',
    sellerRegime: simInput.sellerRegime,
    expiresAt: link.expires_at,
    completedAt: link.completed_at,
    completedByName: link.completed_by_name,
    items: simInput.items.map((it) => ({
      id: it.id,
      code: it.code,
      description: it.description,
      ncm: it.ncm,
      cfop: it.cfop,
      icmsEffectiveRate: it.icmsEffectiveRate,
      pisRate: it.pisRate,
      cofinsRate: it.cofinsRate,
      ipi2027Mode: it.ipi2027Mode,
      ipi2027ManualRate: it.ipi2027ManualRate,
      cbsIbsInIcmsBase: it.cbsIbsInIcmsBase,
    })),
  });
});

app.post('/api/public/accountant/:token', (req, res) => {
  const link = db.prepare('SELECT * FROM accountant_links WHERE token = ?').get(req.params.token) as any;
  if (!link || link.revoked_at || new Date(link.expires_at).getTime() < Date.now()) {
    res.status(410).json({ error: 'Link inválido, expirado ou revogado.' });
    return;
  }

  const { accountantName, sellerRegime, updates } = req.body || {};
  if (!accountantName || !Array.isArray(updates)) {
    res.status(400).json({ error: 'Informe seu nome e os campos atualizados.' });
    return;
  }

  const sim = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(link.simulation_id, link.company_id) as any;
  if (!sim) {
    res.status(404).json({ error: 'Simulação não encontrada.' });
    return;
  }

  const now = new Date().toISOString();
  const simInput = JSON.parse(sim.input_json) as SimulationInput;
  if (sellerRegime) {
    simInput.sellerRegime = sellerRegime;
  }

  for (const upd of updates) {
    const target = simInput.items.find((it) => it.id === upd.id);
    if (!target) continue;
    if (typeof upd.icmsEffectiveRate === 'number') {
      target.icmsEffectiveRate = upd.icmsEffectiveRate;
      target.origins.icmsEffectiveRate = 'Informado por você';
      target.confirmedFields = { ...(target.confirmedFields || {}), icms: { by: accountantName, at: now } };
    }
    if (typeof upd.pisRate === 'number') {
      target.pisRate = upd.pisRate;
      target.origins.pisRate = 'Informado por você';
    }
    if (typeof upd.cofinsRate === 'number') {
      target.cofinsRate = upd.cofinsRate;
      target.origins.cofinsRate = 'Informado por você';
    }
    if (typeof upd.pisRate === 'number' && typeof upd.cofinsRate === 'number') {
      target.confirmedFields = { ...(target.confirmedFields || {}), pisCofins: { by: accountantName, at: now } };
    }
    if (typeof upd.cbsIbsInIcmsBase === 'boolean') {
      target.cbsIbsInIcmsBase = upd.cbsIbsInIcmsBase;
      target.confirmedFields = { ...(target.confirmedFields || {}), cbsIbsInIcmsBase: { by: accountantName, at: now } };
    }
    if (upd.ipi2027Mode) {
      target.ipi2027Mode = upd.ipi2027Mode;
      target.ipi2027ManualRate = upd.ipi2027ManualRate ?? null;
      target.confirmedFields = { ...(target.confirmedFields || {}), ipi2027: { by: accountantName, at: now } };
    }
  }

  const ruleBundle = getRuleBundleByVersion(simInput.ruleVersion) || getLatestPublishedRuleBundle();
  const newResult = calculateSimulation(simInput, ruleBundle);

  db.prepare('UPDATE simulations SET input_json = ?, result_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(simInput),
    JSON.stringify(newResult),
    now,
    sim.id
  );

  db.prepare('UPDATE accountant_links SET completed_by_name = ?, completed_at = ? WHERE id = ?').run(
    String(accountantName).trim(),
    now,
    link.id
  );

  recordAudit({
    companyId: link.company_id,
    entityType: 'simulation',
    entityId: sim.id,
    fieldName: 'accountant_completion',
    oldValue: null,
    newValue: { completedBy: accountantName, itemsUpdated: updates.length },
    userId: `accountant:${link.id}`,
    userName: `${accountantName} (Contador convidado)`,
    reason: 'Conferência via link privado',
  });

  res.json({ ok: true, completedAt: now });
});

// === PROPOSALS & SALES ORDERS ===
app.get('/api/proposals', requireAuth, (req: AuthedRequest, res) => {
  const nowIso = new Date().toISOString();
  // Auto-mark expired proposals (Section 12.5)
  db.prepare(
    "UPDATE proposals SET status = 'Vencida' WHERE company_id = ? AND status = 'Vigente' AND valid_until < ?"
  ).run(req.auth!.companyId, nowIso);

  const rows = db
    .prepare(
      `SELECT p.*, o.id as linked_order_id, o.code as linked_order_code, o.status as linked_order_status, o.public_token as linked_order_public_token
       FROM proposals p
       LEFT JOIN sales_orders o ON o.proposal_id = p.id
       WHERE p.company_id = ?
       ORDER BY p.created_at DESC`
    )
    .all(req.auth!.companyId) as any[];

  const proposals = rows.map((p) => {
    const snap = JSON.parse(p.snapshot_json) as ProposalSnapshot;
    return {
      id: p.id,
      code: p.code,
      version: p.version,
      simulationId: p.simulation_id,
      parentProposalId: p.parent_proposal_id,
      buyerName: p.buyer_name,
      buyerUf: p.buyer_uf,
      status: p.status,
      ruleVersion: p.rule_version,
      legalTextsVersion: p.legal_texts_version,
      issuedAt: p.issued_at,
      validUntil: p.valid_until,
      deliveryDays: p.delivery_days,
      paymentTerms: p.payment_terms,
      commercialNotes: p.commercial_notes,
      publicToken: p.public_token,
      total2027: snap.result.totals.total2027,
      hasProvisionalPremises: snap.result.hasProvisionalPremises,
      affectedByNewerRule: Boolean(p.affected_by_newer_rule),
      linkedOrderId: p.linked_order_id || null,
      linkedOrderCode: p.linked_order_code || null,
      linkedOrderStatus: p.linked_order_status || null,
      linkedOrderPublicToken: p.linked_order_public_token || null,
    };
  });

  res.json({ proposals });
});

app.post('/api/proposals', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const {
    simulationId,
    parentProposalId,
    validityDays,
    deliveryDays,
    paymentTerms,
    commercialNotes,
    allowPartialExcludingPending,
    acknowledgedProvisionalPremises,
  } = req.body || {};

  const simRow = db
    .prepare('SELECT * FROM simulations WHERE id = ? AND company_id = ?')
    .get(simulationId, user.companyId) as any;
  if (!simRow) {
    res.status(404).json({ error: 'Simulação não encontrada.' });
    return;
  }

  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.companyId) as any;
  const input = JSON.parse(simRow.input_json) as SimulationInput;
  const ruleBundle = getRuleBundleByVersion(simRow.rule_version) || getLatestPublishedRuleBundle();

  if (ruleBundle.isSuspended) {
    res.status(409).json({
      error: 'A geração de propostas está bloqueada porque a versão de regra tributária utilizada está suspensa em revisão.',
    });
    return;
  }

  const result = calculateSimulation(input, ruleBundle);
  const pendingItems = result.items.filter((i) => i.status === 'Pendente');
  const validItems = result.items.filter(
    (i) => i.status === 'Calculado com parâmetros confirmados' || i.status === 'Simulação com premissas'
  );

  if (validItems.length === 0) {
    res.status(422).json({
      error: 'Não há itens calculados para gerar a proposta. Complete as pendências primeiro.',
    });
    return;
  }

  if (pendingItems.length > 0 && !allowPartialExcludingPending) {
    res.status(422).json({
      error: `Existem ${pendingItems.length} itens com status Pendente. Complete os dados ou confirme explicitamente gerar somente com os itens válidos.`,
    });
    return;
  }

  if (result.hasProvisionalPremises && !acknowledgedProvisionalPremises) {
    res.status(422).json({
      error: 'Confirme as premissas provisórias na tela de resumo antes de gerar a proposta.',
    });
    return;
  }

  const legal = getLatestLegalTexts();
  const now = new Date();
  const vDays = Number(validityDays) || company.validity_days || 2;
  const dDays = Number(deliveryDays) || company.delivery_days || 60;
  const pTerms = String(paymentTerms || company.payment_terms || APP_CONFIG.defaultCommercialConditions.paymentTerms);
  const cNotes = String(commercialNotes ?? company.commercial_notes ?? '');

  const validUntil = new Date(now.getTime() + vDays * 24 * 3600_000).toISOString();

  let code = `PROP-${now.getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  let version = 1;
  if (parentProposalId) {
    const parent = db
      .prepare('SELECT id, code, version FROM proposals WHERE id = ? AND company_id = ?')
      .get(parentProposalId, user.companyId) as any;
    if (parent) {
      code = parent.code;
      const maxVer = db
        .prepare('SELECT MAX(version) as mv FROM proposals WHERE code = ? AND company_id = ?')
        .get(code, user.companyId) as any;
      version = (maxVer?.mv || parent.version) + 1;
      db.prepare("UPDATE proposals SET status = 'Substituída' WHERE id = ? AND company_id = ?").run(
        parent.id,
        user.companyId
      );
    }
  }

  const proposalId = `prop-${crypto.randomUUID().slice(0, 12)}`;
  const publicToken = crypto.randomBytes(20).toString('hex');

  const snapshot: ProposalSnapshot = {
    proposalId,
    code,
    version,
    issuedAt: now.toISOString(),
    validUntil,
    seller: {
      name: company.name,
      cnpj: company.cnpj,
      uf: company.uf,
      logoDataUrl: company.logo_data_url || '',
    },
    buyer: {
      name: input.buyerName || 'Cliente não informado',
      cnpj: input.buyerCnpj || '',
      uf: input.buyerUf || '',
      municipio: input.buyerMunicipio || '',
    },
    commercialConditions: {
      validityDays: vDays,
      deliveryDays: dDays,
      paymentTerms: pTerms,
      commercialNotes: cNotes,
    },
    show2026ComparisonInPdf: input.show2026ComparisonInPdf ?? false,
    ruleVersion: ruleBundle.version,
    formulaVersion: APP_CONFIG.formulaVersion,
    legalTextsVersion: legal.version,
    confirmedPremisesBy: user.name,
    confirmedPremisesAt: now.toISOString(),
    input,
    result,
  };

  const snapshotStr = JSON.stringify(snapshot);
  const snapshotHash = crypto.createHash('sha256').update(snapshotStr).digest('hex');

  db.prepare(
    `INSERT INTO proposals (id, company_id, simulation_id, parent_proposal_id, code, version, status, buyer_name, buyer_uf, rule_version, legal_texts_version, issued_at, valid_until, delivery_days, payment_terms, commercial_notes, public_token, snapshot_json, snapshot_hash, affected_by_newer_rule, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    proposalId,
    user.companyId,
    simRow.id,
    parentProposalId || null,
    code,
    version,
    'Vigente',
    snapshot.buyer.name,
    snapshot.buyer.uf,
    ruleBundle.version,
    legal.version,
    snapshot.issuedAt,
    snapshot.validUntil,
    dDays,
    pTerms,
    cNotes,
    publicToken,
    snapshotStr,
    snapshotHash,
    0,
    user.id,
    now.toISOString()
  );

  res.status(201).json({
    id: proposalId,
    code,
    version,
    publicToken,
    snapshotHash,
    publicPayload: toPublicProposalPayload(snapshot),
  });
});

app.get('/api/proposals/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada nesta empresa.' });
    return;
  }
  const snapshot = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  const company = db.prepare('SELECT logo_data_url FROM companies WHERE id = ?').get(row.company_id) as any;
  if (!snapshot.seller.logoDataUrl && company?.logo_data_url) {
    snapshot.seller.logoDataUrl = company.logo_data_url;
  }
  res.json({
    id: row.id,
    status: row.status,
    affectedByNewerRule: Boolean(row.affected_by_newer_rule),
    snapshotHash: row.snapshot_hash,
    publicToken: row.public_token,
    snapshot,
  });
});

app.post('/api/proposals/:id/approve', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada.' });
    return;
  }
  if (row.status === 'Vencida' || new Date(row.valid_until).getTime() < Date.now()) {
    db.prepare("UPDATE proposals SET status = 'Vencida' WHERE id = ?").run(row.id);
    res.status(409).json({ error: 'Proposta vencida pela validade. Crie uma nova versão antes de aprovar.' });
    return;
  }
  db.prepare("UPDATE proposals SET status = 'Aprovada' WHERE id = ?").run(row.id);
  recordAudit({
    companyId: req.auth!.companyId,
    entityType: 'proposal',
    entityId: row.id,
    fieldName: 'status',
    oldValue: row.status,
    newValue: 'Aprovada',
    userId: req.auth!.id,
    userName: req.auth!.name,
  });
  res.json({ ok: true, status: 'Aprovada' });
});

app.post('/api/proposals/:id/duplicate', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, user.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada.' });
    return;
  }
  const snap = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  const newSimId = `sim-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const ruleBundle = getLatestPublishedRuleBundle();
  const newInput: SimulationInput = {
    ...snap.input,
    id: newSimId,
    title: `Cópia de ${snap.code} v${snap.version} — ${snap.buyer.name}`,
    ruleVersion: ruleBundle.version,
  };
  const newResult = calculateSimulation(newInput, ruleBundle);

  db.prepare(
    'INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(newSimId, user.companyId, null, newInput.title, JSON.stringify(newInput), JSON.stringify(newResult), ruleBundle.version, user.id, now, now);

  res.status(201).json({ simulationId: newSimId });
});

app.post('/api/proposals/:id/recalculate-new-rule', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, user.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada.' });
    return;
  }
  const snap = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  const latestBundle = getLatestPublishedRuleBundle();
  const newSimId = `sim-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  const updatedInput: SimulationInput = {
    ...snap.input,
    id: newSimId,
    title: `Recálculo ${snap.code} (Regras ${latestBundle.version})`,
    ruleVersion: latestBundle.version,
  };
  const newResult = calculateSimulation(updatedInput, latestBundle);

  db.prepare(
    'INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    newSimId,
    user.companyId,
    null,
    updatedInput.title,
    JSON.stringify(updatedInput),
    JSON.stringify(newResult),
    latestBundle.version,
    user.id,
    now,
    now
  );

  res.status(201).json({
    simulationId: newSimId,
    parentProposalId: row.id,
    comparison: {
      oldRuleVersion: snap.ruleVersion,
      newRuleVersion: latestBundle.version,
      oldTotal2027: snap.result.totals.total2027,
      newTotal2027: newResult.totals.total2027,
    },
  });
});

function getCompanyLogo(companyId: string): string {
  const row = db.prepare('SELECT logo_data_url FROM companies WHERE id = ?').get(companyId) as any;
  return row?.logo_data_url || '';
}

function resolveOrderSnapshot(orderRow: any): SalesOrderSnapshot | null {
  const currentLogo = getCompanyLogo(orderRow.company_id);
  if (orderRow.snapshot_json) {
    try {
      const parsed = JSON.parse(orderRow.snapshot_json) as SalesOrderSnapshot;
      // Older saved orders omitted validity. Recover it from their original proposal,
      // preserving all saved order prices, payment terms and other conditions.
      if (parsed.commercialConditions.validityDays == null) {
        const source = db.prepare('SELECT snapshot_json FROM proposals WHERE id = ? AND company_id = ?')
          .get(orderRow.proposal_id, orderRow.company_id) as any;
        if (source?.snapshot_json) {
          const proposal = JSON.parse(source.snapshot_json) as ProposalSnapshot;
          parsed.commercialConditions.validityDays = proposal.commercialConditions.validityDays;
        }
      }
      if (orderRow.status) parsed.status = orderRow.status;
      if (!parsed.seller.logoDataUrl && currentLogo) {
        parsed.seller.logoDataUrl = currentLogo;
      }
      return parsed;
    } catch {
      // fall through
    }
  }
  const propRow = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(orderRow.proposal_id, orderRow.company_id) as any;
  if (!propRow?.snapshot_json) return null;
  const propSnap = JSON.parse(propRow.snapshot_json) as ProposalSnapshot;
  if (!propSnap.seller.logoDataUrl && currentLogo) {
    propSnap.seller.logoDataUrl = currentLogo;
  }
  return buildSalesOrderSnapshot({
    orderId: orderRow.id,
    code: orderRow.code,
    status: orderRow.status || 'Aguardando',
    issuedAt: orderRow.created_at,
    buyerOrderRef: orderRow.buyer_order_ref || '',
    deliveryDays: orderRow.delivery_days || propSnap.commercialConditions.deliveryDays,
    paymentTerms: orderRow.payment_terms || propSnap.commercialConditions.paymentTerms,
    notes: orderRow.notes ?? propSnap.commercialConditions.commercialNotes ?? '',
    proposalSnapshot: propSnap,
  });
}

app.post('/api/proposals/:id/create-order', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, user.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada.' });
    return;
  }
  if (row.status === 'Vencida' || new Date(row.valid_until).getTime() < Date.now()) {
    db.prepare("UPDATE proposals SET status = 'Vencida' WHERE id = ?").run(row.id);
    res.status(409).json({ error: 'Proposta vencida não pode gerar PV sem nova versão.' });
    return;
  }

  const existing = db
    .prepare('SELECT * FROM sales_orders WHERE proposal_id = ? AND company_id = ?')
    .get(row.id, user.companyId) as any;
  if (existing) {
    const snap = resolveOrderSnapshot(existing);
    res.status(200).json({
      id: existing.id,
      code: existing.code,
      status: existing.status,
      proposalId: row.id,
      proposalCode: row.code,
      publicToken: existing.public_token,
      snapshot: snap,
      alreadyExisted: true,
    });
    return;
  }

  const propSnap = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  if (!propSnap.seller.logoDataUrl) {
    propSnap.seller.logoDataUrl = getCompanyLogo(user.companyId);
  }
  const orderId = `ord-${crypto.randomUUID().slice(0, 12)}`;
  const orderCode = `PV-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const now = new Date().toISOString();
  const publicToken = crypto.randomBytes(20).toString('hex');

  const body = req.body || {};
  const buyerOrderRef = typeof body.buyerOrderRef === 'string' ? body.buyerOrderRef.trim().slice(0, 80) : '';
  const deliveryDays = Number(body.deliveryDays) > 0 ? Number(body.deliveryDays) : propSnap.commercialConditions.deliveryDays;
  const paymentTerms =
    typeof body.paymentTerms === 'string' && body.paymentTerms.trim()
      ? body.paymentTerms.trim().slice(0, 200)
      : propSnap.commercialConditions.paymentTerms;
  const notes =
    typeof body.notes === 'string'
      ? body.notes.trim().slice(0, 1000)
      : propSnap.commercialConditions.commercialNotes || '';

  const initialPvStatus = 'Aguardando';
  const orderSnapshot = buildSalesOrderSnapshot({
    orderId,
    code: orderCode,
    status: initialPvStatus,
    issuedAt: now,
    buyerOrderRef,
    deliveryDays,
    paymentTerms,
    notes,
    proposalSnapshot: propSnap,
  });

  db.prepare("UPDATE proposals SET status = 'Aprovada' WHERE id = ? AND status = 'Vigente'").run(row.id);
  db.prepare(
    `INSERT INTO sales_orders (id, company_id, proposal_id, code, buyer_name, total_2027, status, buyer_order_ref, delivery_days, payment_terms, notes, public_token, snapshot_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    orderId,
    user.companyId,
    row.id,
    orderCode,
    row.buyer_name,
    orderSnapshot.total2027,
    initialPvStatus,
    buyerOrderRef,
    deliveryDays,
    paymentTerms,
    notes,
    publicToken,
    JSON.stringify(orderSnapshot),
    user.id,
    now
  );

  recordAudit({
    companyId: user.companyId,
    entityType: 'sales_order',
    entityId: orderId,
    fieldName: 'created_from_proposal',
    oldValue: null,
    newValue: { code: orderCode, status: initialPvStatus, proposalCode: row.code, proposalVersion: row.version },
    userId: user.id,
    userName: user.name,
  });

  res.status(201).json({
    id: orderId,
    code: orderCode,
    status: initialPvStatus,
    proposalId: row.id,
    proposalCode: row.code,
    publicToken,
    snapshot: orderSnapshot,
  });
});

app.get('/api/orders', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT o.id, o.company_id, o.proposal_id, o.code, o.buyer_name, o.total_2027, o.status,
              o.buyer_order_ref, o.delivery_days, o.payment_terms, o.notes, o.public_token, o.created_at,
              p.code as proposal_code, p.version as proposal_version, p.buyer_uf as buyer_uf,
              p.rule_version as rule_version, p.public_token as proposal_public_token
       FROM sales_orders o
       JOIN proposals p ON p.id = o.proposal_id
       WHERE o.company_id = ?
       ORDER BY o.created_at DESC`
    )
    .all(req.auth!.companyId);
  res.json({ orders: rows });
});

app.get('/api/orders/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM sales_orders WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Pedido de venda (PV) não encontrado.' });
    return;
  }
  const snapshot = resolveOrderSnapshot(row);
  if (!snapshot) {
    res.status(404).json({ error: 'Documento do pedido de venda indisponível.' });
    return;
  }
  res.json({
    id: row.id,
    code: row.code,
    status: row.status,
    publicToken: row.public_token,
    snapshot,
  });
});

app.patch('/api/orders/:id/status', requireAuth, (req: AuthedRequest, res) => {
  const user = req.auth!;
  const nextStatus = String(req.body?.status || '').trim();
  const allowedStatuses = ['Aguardando', 'Aprovado', 'Reprovado'];
  if (!allowedStatuses.includes(nextStatus)) {
    res.status(400).json({ error: 'Status de PV inválido. Use Aguardando, Aprovado ou Reprovado.' });
    return;
  }

  const row = db
    .prepare('SELECT * FROM sales_orders WHERE id = ? AND company_id = ?')
    .get(req.params.id, user.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Pedido de venda (PV) não encontrado.' });
    return;
  }

  const snap = resolveOrderSnapshot(row);
  if (snap) {
    snap.status = nextStatus;
  }

  db.prepare('UPDATE sales_orders SET status = ?, snapshot_json = ? WHERE id = ? AND company_id = ?').run(
    nextStatus,
    snap ? JSON.stringify(snap) : row.snapshot_json,
    row.id,
    user.companyId
  );

  recordAudit({
    companyId: user.companyId,
    entityType: 'sales_order',
    entityId: row.id,
    fieldName: 'status',
    oldValue: row.status,
    newValue: nextStatus,
    userId: user.id,
    userName: user.name,
  });

  res.json({
    id: row.id,
    code: row.code,
    status: nextStatus,
    publicToken: row.public_token,
    snapshot: snap,
  });
});

app.get('/api/orders/:id/pdf', requireAuth, async (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM sales_orders WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Pedido de venda (PV) não encontrado.' });
    return;
  }
  const snapshot = resolveOrderSnapshot(row);
  if (!snapshot) {
    res.status(404).json({ error: 'Documento do pedido de venda indisponível.' });
    return;
  }
  const pdfBuf = await generateSalesOrderPdfBuffer(snapshot);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${row.code}.pdf"`);
  res.send(pdfBuf);
});

app.get('/api/proposals/:id/pdf', requireAuth, async (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada.' });
    return;
  }
  const snap = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  if (!snap.seller.logoDataUrl) {
    const logo = getCompanyLogo(row.company_id);
    if (logo) snap.seller.logoDataUrl = logo;
  }
  const pdfBuf = await generateProposalPdfBuffer(snap);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${row.code}-v${row.version}.pdf"`);
  res.send(pdfBuf);
});

app.get('/api/proposals/:id/memory-pdf', requireAuth, async (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM proposals WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.auth!.companyId) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta não encontrada.' });
    return;
  }
  const snap = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  const pdfBuf = await generateInternalMemoryPdfBuffer(snap);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="memoria-calculo-${row.code}-v${row.version}.pdf"`);
  res.send(pdfBuf);
});

// Public proposal view API (Strict allowlist, NO seller net/margin/confidential items!)
app.get('/api/public/proposals/:token', (req, res) => {
  const row = db.prepare('SELECT * FROM proposals WHERE public_token = ?').get(req.params.token) as any;
  if (!row) {
    res.status(404).json({ error: 'Proposta pública não localizada.' });
    return;
  }
  const snap = JSON.parse(row.snapshot_json) as ProposalSnapshot;
  if (!snap.seller.logoDataUrl) {
    const logo = getCompanyLogo(row.company_id);
    if (logo) snap.seller.logoDataUrl = logo;
  }
  res.json({
    status: row.status,
    proposal: toPublicProposalPayload(snap),
  });
});

// Public PV (Sales Order) view API (Strict allowlist, NO seller net/margin/confidential items!)
app.get('/api/public/orders/:token', (req, res) => {
  const row = db.prepare('SELECT * FROM sales_orders WHERE public_token = ?').get(req.params.token) as any;
  if (!row) {
    res.status(404).json({ error: 'Pedido de venda público não localizado.' });
    return;
  }
  const snap = resolveOrderSnapshot(row);
  if (!snap) {
    res.status(404).json({ error: 'Pedido de venda indisponível.' });
    return;
  }
  res.json({
    status: row.status,
    order: toPublicSalesOrderPayload(snap),
  });
});

// === LEGAL PAGES & SUPPORT ===
app.get('/api/legal/public', (_req, res) => {
  const legal = getLatestLegalTexts();
  const providerConfig = getProviderConfig();
  const missingFields = countMissingProviderFields(providerConfig);

  res.json({
    appName: APP_CONFIG.appName,
    formulaVersion: APP_CONFIG.formulaVersion,
    termsVersion: TERMS_VERSION,
    legalTextsVersion: legal.version,
    notices: legal.notices,
    drafts: legal.drafts,
    officialReferences: OFFICIAL_REFERENCES,
    providerConfigReady: missingFields.length === 0,
    providerConfig: missingFields.length === 0 ? providerConfig : {
      legalName: providerConfig.legalName || null,
      cnpj: providerConfig.cnpj || null,
      address: providerConfig.address || null,
      supportEmail: providerConfig.supportEmail || null,
      supportChannel: providerConfig.supportChannel || null,
      lgpdDpoContact: providerConfig.lgpdDpoContact || null,
      retentionPolicyText: providerConfig.retentionPolicyText || null,
      infrastructureProviders: providerConfig.infrastructureProviders || null,
    },
    missingFieldsCount: missingFields.length,
    supportedOperations: [
      'Venda de mercadorias por empresas do Regime Normal (Lucro Real e Lucro Presumido)',
      'Tributação padrão ICMS (nominal, efetivo e diferimento), PIS, Cofins e IPI (2026 vs 2027)',
      'DIFAL e FCP em operações interestaduais para consumidor final (responsável vendedor ou destinatário)',
      'Estimativa comercial de créditos do comprador (Lucro Real, Lucro Presumido e Consumidor Final)',
    ],
    unsupportedOperations: [
      'Empresas do Simples Nacional (CSOSN)',
      'Prestação de serviços e ISSQN',
      'Substituição Tributária (ICMS-ST)',
      'Regime monofásico de PIS/Cofins',
      'Benefícios fiscais e reduções de base não parametrizados',
      'Operações de exportação',
    ],
    unconfiguredExternalServices: [
      {
        service: 'OCR de imagens e PDFs digitalizados',
        status: process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
          ? 'Configurado via Gemini API no servidor (requer conferência manual com destaque amarelo)'
          : 'Não configurado (GEMINI_API_KEY ausente neste ambiente)',
      },
      {
        service: 'Envio automático de e-mail / WhatsApp',
        status: 'Não configurado (links de contador e resumos devem ser copiados e enviados manualmente pelo usuário)',
      },
      {
        service: 'Armazenamento em nuvem externo (S3/GCS)',
        status: 'Armazenamento local em banco SQLite no servidor da instância',
      },
    ],
  });
});

app.get('/api/support/tickets', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM support_tickets WHERE company_id = ? ORDER BY created_at DESC')
    .all(req.auth!.companyId);
  res.json({ tickets: rows });
});

app.post('/api/support/tickets', requireAuth, (req: AuthedRequest, res) => {
  const { subject, description, simulationId } = req.body || {};
  if (!subject || !description) {
    res.status(400).json({ error: 'Informe assunto e descrição do chamado.' });
    return;
  }
  const id = `tkt-${crypto.randomUUID().slice(0, 12)}`;
  const code = `CHM-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO support_tickets (id, code, company_id, user_id, subject, description, simulation_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, code, req.auth!.companyId, req.auth!.id, String(subject).trim(), String(description).trim(), simulationId || null, 'Aberto', now);

  res.status(201).json({ id, code, status: 'Aberto', createdAt: now });
});

// === PLATFORM FISCAL ADMIN ROUTES ===
app.get('/api/admin/rules', requireAuth, requireRole('platform_fiscal_admin'), (_req, res) => {
  const versions = db.prepare('SELECT * FROM tax_rule_versions ORDER BY created_at DESC').all() as any[];
  res.json({
    versions: versions.map((v) => ({
      version: v.version,
      status: v.status,
      publishedBy: v.published_by,
      publishedAt: v.published_at,
      createdAt: v.created_at,
      bundle: JSON.parse(v.bundle_json),
    })),
  });
});

app.post('/api/admin/rules/draft', requireAuth, requireRole('platform_fiscal_admin'), (req: AuthedRequest, res) => {
  const { version, bundle } = req.body as { version: string; bundle: TaxRuleVersionBundle };
  if (!version || !bundle || !Array.isArray(bundle.rules)) {
    res.status(400).json({ error: 'Dados da versão de regra inválidos.' });
    return;
  }
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT status FROM tax_rule_versions WHERE version = ?').get(version) as any;
  if (existing && existing.status === 'Publicada') {
    res.status(409).json({ error: 'Versão já publicada é imutável. Crie uma nova versão em rascunho.' });
    return;
  }

  const bundleToSave: TaxRuleVersionBundle = {
    ...bundle,
    version,
    rules: bundle.rules.map((r) => ({ ...r, version })),
  };

  if (existing) {
    db.prepare('UPDATE tax_rule_versions SET bundle_json = ? WHERE version = ?').run(JSON.stringify(bundleToSave), version);
  } else {
    db.prepare(
      'INSERT INTO tax_rule_versions (version, bundle_json, status, published_by, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(version, JSON.stringify(bundleToSave), 'Rascunho', null, null, now);
  }

  res.json({ ok: true, version });
});

app.post('/api/admin/rules/publish', requireAuth, requireRole('platform_fiscal_admin'), async (req: AuthedRequest, res) => {
  const { version, ruleNameChanged } = req.body || {};
  const draftRow = db.prepare('SELECT * FROM tax_rule_versions WHERE version = ?').get(version) as any;
  if (!draftRow) {
    res.status(404).json({ error: 'Versão em rascunho não encontrada.' });
    return;
  }

  // Mandatory regression test run before publishing (Section 9.2 & 15.6)
  const testReport = await runAllAcceptanceTests(req.auth!.name);
  if (testReport.totalFailed > 0) {
    res.status(409).json({
      error: `Publicação bloqueada: ${testReport.totalFailed} teste(s) falharam na suíte de regressão.`,
      testReport,
    });
    return;
  }

  const now = new Date().toISOString();
  const bundle = JSON.parse(draftRow.bundle_json) as TaxRuleVersionBundle;
  bundle.publishedAt = now;
  bundle.isSuspended = false;

  db.prepare(
    "UPDATE tax_rule_versions SET status = 'Publicada', bundle_json = ?, published_by = ?, published_at = ? WHERE version = ?"
  ).run(JSON.stringify(bundle), req.auth!.name, now, version);

  // Mark existing active proposals as potentially affected (Section 15.4 & T08)
  const affectedProposals = db
    .prepare("SELECT id FROM proposals WHERE rule_version != ? AND status IN ('Vigente', 'Aprovada')")
    .all(version) as any[];
  db.prepare("UPDATE proposals SET affected_by_newer_rule = 1 WHERE rule_version != ? AND status IN ('Vigente', 'Aprovada')").run(
    version
  );

  db.prepare(
    'INSERT INTO admin_banners (id, rule_name, rule_version, published_at, affected_count) VALUES (?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(),
    String(ruleNameChanged || `Tabela de regras ${version}`),
    version,
    now,
    affectedProposals.length
  );

  res.json({
    published: true,
    version,
    affectedCount: affectedProposals.length,
    testReportSummary: { passed: testReport.totalPassed, failed: testReport.totalFailed },
  });
});

app.post('/api/admin/rules/:version/suspend', requireAuth, requireRole('platform_fiscal_admin'), (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM tax_rule_versions WHERE version = ?').get(req.params.version) as any;
  if (!row) {
    res.status(404).json({ error: 'Versão não encontrada.' });
    return;
  }
  const bundle = JSON.parse(row.bundle_json) as TaxRuleVersionBundle;
  const suspend = req.body?.suspend !== false;
  bundle.isSuspended = suspend;
  bundle.rules = bundle.rules.map((r) => ({
    ...r,
    status: suspend ? 'Suspensa — em revisão' : 'Provisório',
  }));

  db.prepare('UPDATE tax_rule_versions SET status = ?, bundle_json = ? WHERE version = ?').run(
    suspend ? 'Suspensa' : 'Publicada',
    JSON.stringify(bundle),
    req.params.version
  );

  res.json({ ok: true, version: req.params.version, isSuspended: suspend });
});

app.get('/api/admin/provider-config', requireAuth, requireRole('platform_fiscal_admin'), (_req, res) => {
  const cfg = getProviderConfig();
  res.json({ config: cfg, missingFields: countMissingProviderFields(cfg) });
});

app.put('/api/admin/provider-config', requireAuth, requireRole('platform_fiscal_admin'), (req, res) => {
  const cfg = req.body as ProviderConfig;
  const now = new Date().toISOString();
  db.prepare('UPDATE provider_config SET config_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(cfg),
    now,
    'default'
  );
  res.json({ ok: true, config: cfg, missingFields: countMissingProviderFields(cfg) });
});

app.get('/api/admin/legal-texts', requireAuth, requireRole('platform_fiscal_admin'), (_req, res) => {
  res.json(getLatestLegalTexts());
});

app.put('/api/admin/legal-texts', requireAuth, requireRole('platform_fiscal_admin'), (req: AuthedRequest, res) => {
  const { notices, drafts } = req.body || {};
  const newVersion = `2026-${new Date().toISOString().slice(5, 19).replace(/[:T]/g, '-')}`;
  db.prepare(
    'INSERT INTO legal_texts_versions (version, texts_json, drafts_json, updated_by, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(newVersion, JSON.stringify(notices || NOTICES), JSON.stringify(drafts || INITIAL_LEGAL_DRAFTS), req.auth!.name, new Date().toISOString());
  res.json({ ok: true, version: newVersion });
});

app.get('/api/admin/post-error', requireAuth, requireRole('platform_fiscal_admin'), (_req, res) => {
  const cases = db.prepare('SELECT * FROM post_error_cases ORDER BY created_at DESC').all();
  res.json({ cases });
});

app.post('/api/admin/post-error', requireAuth, requireRole('platform_fiscal_admin'), (req: AuthedRequest, res) => {
  const { protocol, affectedVersion, causeType, description, correctiveAction, clientGuidance } = req.body || {};
  if (!protocol || !affectedVersion || !causeType || !description) {
    res.status(400).json({ error: 'Preencha protocolo, versão afetada, classificação da causa e descrição.' });
    return;
  }
  const affectedProps = db
    .prepare('SELECT id, code, buyer_name FROM proposals WHERE rule_version = ?')
    .all(affectedVersion) as any[];
  const id = `err-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO post_error_cases (id, protocol, affected_version, cause_type, description, corrective_action, client_guidance, affected_proposal_ids_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    String(protocol),
    String(affectedVersion),
    String(causeType),
    String(description),
    String(correctiveAction || ''),
    String(clientGuidance || ''),
    JSON.stringify(affectedProps.map((p) => p.id)),
    req.auth!.name,
    now
  );

  res.status(201).json({ id, affectedProposals: affectedProps });
});

app.post('/api/admin/tests/run', requireAuth, requireRole('platform_fiscal_admin'), async (req: AuthedRequest, res) => {
  const report = await runAllAcceptanceTests(req.auth!.name);
  res.json(report);
});

app.get('/api/admin/tests/history', requireAuth, requireRole('platform_fiscal_admin'), (_req, res) => {
  const runs = db.prepare('SELECT * FROM test_runs ORDER BY created_at DESC LIMIT 20').all() as any[];
  res.json({
    runs: runs.map((r) => ({
      id: r.id,
      executedBy: r.executed_by,
      totalPassed: r.total_passed,
      totalFailed: r.total_failed,
      results: JSON.parse(r.report_json),
      createdAt: r.created_at,
    })),
  });
});

// Garante que rotas /api/* desconhecidas e erros (ex.: Multer > 10MB) respondam sempre em JSON, nunca HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Rota da API não encontrada.' });
});

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        error: `O arquivo excede o limite máximo permitido de ${(APP_CONFIG.maxUploadBytes / (1024 * 1024)).toFixed(0)} MB.`,
      });
      return;
    }
    res.status(400).json({ error: `Erro no envio do arquivo: ${err.message}` });
    return;
  }
  console.error('Erro na API:', err);
  res.status(500).json({
    error: err?.message ? `Erro interno ao processar o documento: ${err.message}` : 'Erro interno ao processar a solicitação.',
  });
});

// === VITE / STATIC SERVING ===
async function startServer() {
  const port = 3000;
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Preço de Virada 2027 rodando na porta ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor:', err);
  process.exit(1);
});
